import { NextResponse, type NextRequest } from "next/server";
import {
  asTrimmedString,
  guardApiRequest,
  readResponseJsonWithLimit,
  safeUpstreamFetch,
  toValidatedYahooTicker,
} from "@/lib/api-security";
import type {
  AutoDividendEvent,
  Currency,
  DividendHistoryResponse,
  Market,
} from "@/lib/types";

const MAX_UPSTREAM_JSON_BYTES = 1024 * 1024;

interface YahooDividendHistoryJson {
  chart?: {
    result?: Array<{
      meta?: { currency?: string };
      events?: {
        dividends?: Record<string, { amount?: number; date?: number }>;
      };
    }>;
  };
}

function formatUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export async function GET(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "dividend-history:get",
    maxRequests: 90,
  });
  if (guardResponse) return guardResponse;

  const { searchParams } = new URL(request.url);
  const symbol = asTrimmedString(searchParams.get("symbol"), 32).toUpperCase();
  const marketParam =
    asTrimmedString(searchParams.get("market"), 16).toUpperCase() || "JP";
  const market: Market =
    marketParam === "US" || marketParam === "FUND" ? marketParam : "JP";

  const base = { symbol, market, events: [] as AutoDividendEvent[] };
  const ticker = toValidatedYahooTicker(symbol, market);
  if (!ticker) {
    const body: DividendHistoryResponse = {
      ...base,
      status: "unsupported",
      message: "配当履歴の取得対象外の銘柄です。",
    };
    return NextResponse.json(body, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      ticker,
    )}?range=10y&interval=3mo&events=div`;
    const upstream = await safeUpstreamFetch(url, {
      timeoutMs: 8000,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      revalidate: 21600,
    });

    if (!upstream.ok) {
      const body: DividendHistoryResponse = {
        ...base,
        status: "error",
        message: `市場データAPIから取得できませんでした (HTTP ${upstream.status})`,
      };
      return NextResponse.json(body, {
        status: 502,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    const json = await readResponseJsonWithLimit<YahooDividendHistoryJson>(
      upstream,
      MAX_UPSTREAM_JSON_BYTES,
    );
    const result = json.chart?.result?.[0];
    if (!result) {
      const body: DividendHistoryResponse = {
        ...base,
        status: "error",
        message: `銘柄 ${ticker} の情報が見つかりませんでした。`,
      };
      return NextResponse.json(body, {
        status: 502,
        headers: { "Cache-Control": "private, no-store" },
      });
    }

    const currency: Currency =
      result.meta?.currency?.toUpperCase() === "USD" || market === "US"
        ? "USD"
        : "JPY";

    const byDate = new Map<string, number>();
    for (const entry of Object.values(result.events?.dividends ?? {})) {
      if (
        typeof entry?.amount !== "number" ||
        !Number.isFinite(entry.amount) ||
        entry.amount <= 0 ||
        typeof entry.date !== "number"
      ) {
        continue;
      }
      const date = formatUtcDate(entry.date);
      byDate.set(date, (byDate.get(date) ?? 0) + entry.amount);
    }
    const events: AutoDividendEvent[] = Array.from(byDate.entries())
      .map(([date, amount]) => ({ date, amount }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const body: DividendHistoryResponse = {
      symbol,
      market,
      status: events.length > 0 ? "ok" : "no_dividend",
      currency,
      events,
      message: events.length === 0 ? "配当実績がありません（無配銘柄等）。" : undefined,
    };
    return NextResponse.json(body, {
      headers: {
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=21600",
      },
    });
  } catch (err) {
    const body: DividendHistoryResponse = {
      ...base,
      status: "error",
      message:
        err instanceof Error && err.name === "AbortError"
          ? "市場データAPIへの接続がタイムアウトしました。"
          : "市場データAPIに接続できませんでした。",
    };
    return NextResponse.json(body, {
      status: 502,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
