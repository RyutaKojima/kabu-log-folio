import { NextResponse, type NextRequest } from "next/server";
import {
  asTrimmedString,
  guardApiRequest,
  isPlainObject,
  parseJsonObjectBody,
  readResponseJsonWithLimit,
  safeUpstreamFetch,
  toValidatedYahooTicker,
} from "@/lib/api-security";
import type {
  AutoDividendEvent,
  AutoDividendInfoItem,
  Currency,
  Market,
} from "@/lib/types";

const MAX_UPSTREAM_JSON_BYTES = 1024 * 1024;
const MAX_RAW_ITEMS = 120;

interface YahooDividendChartJson {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        symbol?: string;
      };
      events?: {
        dividends?: Record<
          string,
          {
            amount?: number;
            date?: number;
          }
        >;
      };
    }>;
    error?: {
      code?: string;
      description?: string;
    } | null;
  };
}

function formatUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function estimatePaymentMonths(
  exMonths: number[],
  market: Market,
): number[] {
  const shifted = exMonths.map((m) =>
    // Japanese equities typically pay dividends ~2.5-3 months after ex-dividend month (e.g. Mar -> Jun, Sep -> Dec)
    market === "JP" ? ((m - 1 + 3) % 12) + 1 : m,
  );
  return Array.from(new Set(shifted)).sort((a, b) => a - b);
}

async function fetchSingleDividendInfo(
  symbol: string,
  market: Market,
): Promise<AutoDividendInfoItem> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (!normalizedSymbol || market === "FUND") {
    return {
      symbol: normalizedSymbol,
      market,
      status: "unsupported",
      message:
        market === "FUND"
          ? "投資信託は外部APIからの自動取得対象外です。"
          : "銘柄コードが指定されていません。",
    };
  }

  const yahooTicker = toValidatedYahooTicker(normalizedSymbol, market);
  if (!yahooTicker) {
    return {
      symbol: normalizedSymbol,
      market,
      status: "unsupported",
      message: "無効な銘柄コードです。",
    };
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooTicker,
  )}?range=2y&interval=1mo&events=div`;

  try {
    const upstream = await safeUpstreamFetch(url, {
      timeoutMs: 6500,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      revalidate: 3600,
    });

    if (!upstream.ok) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "error",
        message: `市場データAPIから取得できませんでした (HTTP ${upstream.status})`,
      };
    }

    const json = await readResponseJsonWithLimit<YahooDividendChartJson>(
      upstream,
      MAX_UPSTREAM_JSON_BYTES,
    );
    const result = json.chart?.result?.[0];
    if (!result) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "error",
        message: `銘柄 ${yahooTicker} の情報が見つかりませんでした。`,
      };
    }

    const currency: Currency =
      result.meta?.currency?.toUpperCase() === "USD" || market === "US"
        ? "USD"
        : "JPY";

    const rawDividends = result.events?.dividends;
    if (!rawDividends || Object.keys(rawDividends).length === 0) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "no_dividend",
        currency,
        annualDividendPerShare: 0,
        paymentMonths: [],
        exDividendMonths: [],
        paymentCount: 0,
        sourceLabel: `Yahoo Finance (${yahooTicker})`,
        message: "直近2年間の配当実績はありません（無配銘柄等）。",
      };
    }

    // Aggregate any same-day dividend entries and sort ascending by timestamp
    const byDate = new Map<string, { ts: number; amount: number }>();
    for (const entry of Object.values(rawDividends)) {
      if (
        typeof entry?.amount !== "number" ||
        !Number.isFinite(entry.amount) ||
        entry.amount <= 0 ||
        typeof entry.date !== "number" ||
        !Number.isFinite(entry.date)
      ) {
        continue;
      }
      const dateStr = formatUtcDate(entry.date);
      const prev = byDate.get(dateStr);
      if (prev) {
        prev.amount += entry.amount;
      } else {
        byDate.set(dateStr, { ts: entry.date, amount: entry.amount });
      }
    }

    const sorted = Array.from(byDate.entries())
      .map(([date, v]) => ({ date, ts: v.ts, amount: v.amount }))
      .sort((a, b) => a.ts - b.ts);

    if (sorted.length === 0) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "no_dividend",
        currency,
        annualDividendPerShare: 0,
        paymentMonths: [],
        exDividendMonths: [],
        paymentCount: 0,
        sourceLabel: `Yahoo Finance (${yahooTicker})`,
        message: "有効な配当実績がありませんでした。",
      };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const latest = sorted[sorted.length - 1];

    // If the most recent dividend was more than ~400 days ago, treat as currently non-dividend-paying
    if (nowSec - latest.ts > 400 * 86400) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "no_dividend",
        currency,
        annualDividendPerShare: 0,
        paymentMonths: [],
        exDividendMonths: [],
        paymentCount: 0,
        latestExDate: latest.date,
        sourceLabel: `Yahoo Finance (${yahooTicker})`,
        message: `直近の配当実績（${latest.date}）から1年以上経過しています。`,
      };
    }

    // Use a 350-day trailing window from the latest ex-dividend date so annual (1x),
    // semi-annual (2x), quarterly (4x), and monthly (12x) payers avoid double-counting
    // the same cycle from the prior year.
    const cutoffSec = latest.ts - 350 * 86400;
    const ttmEvents = sorted.filter((ev) => ev.ts > cutoffSec);
    const totalRaw = ttmEvents.reduce((sum, ev) => sum + ev.amount, 0);
    const decimals = currency === "USD" ? 3 : 2;
    const annualDividendPerShare = Number(totalRaw.toFixed(decimals));

    const exDividendMonths = Array.from(
      new Set(ttmEvents.map((ev) => Number(ev.date.slice(5, 7)))),
    )
      .filter((m) => Number.isInteger(m) && m >= 1 && m <= 12)
      .sort((a, b) => a - b);

    const paymentMonths = estimatePaymentMonths(exDividendMonths, market);
    const monthlyAmountsRaw: Record<number, number> = {};
    for (const ev of ttmEvents) {
      const exMonth = Number(ev.date.slice(5, 7));
      if (!Number.isInteger(exMonth) || exMonth < 1 || exMonth > 12) continue;
      const payMonth =
        market === "JP" ? ((exMonth - 1 + 3) % 12) + 1 : exMonth;
      monthlyAmountsRaw[payMonth] =
        (monthlyAmountsRaw[payMonth] ?? 0) + ev.amount;
    }
    const monthlyAmounts: Record<number, number> = {};
    for (const [mKey, val] of Object.entries(monthlyAmountsRaw)) {
      monthlyAmounts[Number(mKey)] = Number(val.toFixed(decimals));
    }

    const recentEvents: AutoDividendEvent[] = ttmEvents.map((ev) => ({
      date: ev.date,
      amount: Number(ev.amount.toFixed(decimals)),
    }));

    return {
      symbol: normalizedSymbol,
      market,
      status: "ok",
      currency,
      annualDividendPerShare,
      paymentMonths,
      monthlyAmounts,
      exDividendMonths,
      paymentCount: ttmEvents.length,
      latestExDate: latest.date,
      sourceLabel: `Yahoo Finance (${yahooTicker} / 直近1年実績)`,
      recentEvents,
    };
  } catch (err) {
    return {
      symbol: normalizedSymbol,
      market,
      status: "error",
      message:
        err instanceof Error && err.name === "AbortError"
          ? "市場データAPIへの接続がタイムアウトしました。"
          : "市場データAPIに接続できませんでした。",
    };
  }
}

export async function GET(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "dividend-info:get",
    maxRequests: 90,
  });
  if (guardResponse) return guardResponse;

  const { searchParams } = new URL(request.url);
  const symbol = asTrimmedString(searchParams.get("symbol"), 32);
  const marketParam =
    asTrimmedString(searchParams.get("market"), 16).toUpperCase() || "JP";
  const market: Market =
    marketParam === "US" || marketParam === "FUND" ? marketParam : "JP";

  const item = await fetchSingleDividendInfo(symbol, market);
  const statusCode = item.status === "error" ? 502 : 200;

  return NextResponse.json(item, {
    status: statusCode,
    headers: {
      "Cache-Control":
        statusCode === 200
          ? "public, max-age=3600, stale-while-revalidate=7200"
          : "private, no-store",
    },
  });
}

export async function POST(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "dividend-info:post",
    maxRequests: 20,
    requireJsonContentType: true,
  });
  if (guardResponse) return guardResponse;

  const parsedBody = await parseJsonObjectBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;

  const rawItems = Array.isArray(body.items)
    ? body.items.slice(0, MAX_RAW_ITEMS)
    : [];
  if (rawItems.length === 0) {
    return NextResponse.json(
      { results: [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  // Deduplicate and cap batch size to avoid excessive upstream requests
  const deduped: Array<{ symbol: string; market: Market }> = [];
  const seen = new Set<string>();
  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue;
    const symbol = asTrimmedString(raw.symbol, 32).toUpperCase();
    const mRaw = asTrimmedString(raw.market, 16).toUpperCase() || "JP";
    const market: Market =
      mRaw === "US" || mRaw === "FUND" ? mRaw : "JP";
    const key = `${market}|${symbol}`;
    if (!symbol || seen.has(key)) continue;
    seen.add(key);
    deduped.push({ symbol, market });
    if (deduped.length >= 50) break;
  }

  if (deduped.length === 0) {
    return NextResponse.json(
      { results: [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  // Bounded concurrency (3 workers) to stay gentle with upstream API
  const results: AutoDividendInfoItem[] = new Array(deduped.length);
  let cursor = 0;
  const workerCount = Math.min(3, deduped.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < deduped.length) {
        const idx = cursor;
        cursor += 1;
        const target = deduped[idx];
        results[idx] = await fetchSingleDividendInfo(
          target.symbol,
          target.market,
        );
      }
    }),
  );

  return NextResponse.json(
    { results },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}
