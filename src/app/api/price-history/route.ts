import { NextResponse, type NextRequest } from "next/server";
import { isValidJpFundCode } from "@/lib/fund-nav";
import { fetchFundNavHistory } from "@/lib/fund-nav-server";
import type {
  Currency,
  Market,
  PriceHistoryRange,
  PriceHistoryResponse,
  PricePoint,
  StockSplitEvent,
} from "@/lib/types";

const RANGE_MAP: Record<
  Exclude<PriceHistoryRange, "all">,
  { yfRange: string; yfInterval: string }
> = {
  "3m": { yfRange: "3mo", yfInterval: "1d" },
  "6m": { yfRange: "6mo", yfInterval: "1d" },
  "1y": { yfRange: "1y", yfInterval: "1d" },
  "3y": { yfRange: "3y", yfInterval: "1wk" },
};

function parseIsoToUnixSeconds(iso: string | null): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const ts = Date.UTC(y, m - 1, d);
  if (!Number.isFinite(ts)) return null;
  return Math.floor(ts / 1000);
}

function toYahooTicker(symbol: string, market: Market): string | null {
  const clean = symbol.trim().toUpperCase();
  if (!clean || market === "FUND") return null;
  if (market === "JP") {
    if (clean.includes(".")) return clean;
    if (/^[0-9][0-9A-Z]{3}$/.test(clean)) return `${clean}.T`;
    return clean;
  }
  // US tickers: BRK.B -> BRK-B
  return clean.replace(/\./g, "-");
}

function formatUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

interface YahooChartJson {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        symbol?: string;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
      events?: {
        splits?: Record<
          string,
          {
            date?: number;
            numerator?: number;
            denominator?: number;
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

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim();
  const marketParam = (searchParams.get("market") ?? "JP").toUpperCase();
  const rangeParam = (searchParams.get("range") ?? "1y").toLowerCase();
  const earliestParam = (searchParams.get("earliest") ?? "").trim();

  const market: Market =
    marketParam === "US" || marketParam === "FUND" ? marketParam : "JP";
  const range: PriceHistoryRange =
    rangeParam === "3m" ||
    rangeParam === "6m" ||
    rangeParam === "1y" ||
    rangeParam === "3y" ||
    rangeParam === "all"
      ? rangeParam
      : "1y";

  if (!symbol) {
    return NextResponse.json(
      { error: "銘柄コードを指定してください。" },
      { status: 400 },
    );
  }

  if (market === "FUND") {
    const fundCode = symbol.toUpperCase();
    if (!isValidJpFundCode(fundCode)) {
      return NextResponse.json(
        {
          error:
            "投資信託の基準価額推移には8桁の投信協会コードが必要です。",
        },
        { status: 400 },
      );
    }
    const points = await fetchFundNavHistory(
      fundCode,
      range,
      earliestParam || undefined,
    );
    if (points.length < 2) {
      return NextResponse.json(
        {
          error: `投資信託 ${fundCode} の基準価額推移を取得できませんでした。`,
        },
        { status: 404 },
      );
    }
    const payload: PriceHistoryResponse = {
      symbol: fundCode,
      market,
      currency: "JPY",
      range,
      source: "fund_nav",
      sourceLabel: `投信基準価額 (${fundCode})`,
      points,
    };
    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=1800, stale-while-revalidate=3600",
      },
    });
  }

  const yahooTicker = toYahooTicker(symbol, market);
  if (!yahooTicker) {
    return NextResponse.json(
      { error: "無効な銘柄コードです。" },
      { status: 400 },
    );
  }

  let url: string;
  if (range === "all") {
    const earliestSec = parseIsoToUnixSeconds(earliestParam);
    const nowSec = Math.floor(Date.now() / 1000);
    const fiveYearsAgoSec = nowSec - 5 * 365 * 86400;
    if (earliestSec && earliestSec < nowSec - 30 * 86400) {
      // Cover at least 5 years or 60 days prior to the earliest trade (whichever is earlier)
      const period1 = Math.max(0, Math.min(fiveYearsAgoSec, earliestSec - 60 * 86400));
      const spanYears = (nowSec - period1) / (365 * 86400);
      const interval = spanYears > 10 ? "1mo" : "1wk";
      url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooTicker,
      )}?period1=${period1}&period2=${nowSec}&interval=${interval}&includePrePost=false&events=split`;
    } else {
      url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooTicker,
      )}?range=max&interval=1mo&includePrePost=false&events=split`;
    }
  } else {
    const { yfRange, yfInterval } = RANGE_MAP[range];
    url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooTicker,
    )}?range=${yfRange}&interval=${yfInterval}&includePrePost=false&events=split`;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);

    const upstream = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      next: { revalidate: 300 },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `市場データの取得に失敗しました (HTTP ${upstream.status})` },
        { status: 502 },
      );
    }

    const json = (await upstream.json()) as YahooChartJson;
    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const quote = result?.indicators?.quote?.[0];

    if (!result || !timestamps || !quote?.close || timestamps.length === 0) {
      return NextResponse.json(
        { error: `銘柄 ${yahooTicker} の価格推移が見つかりませんでした。` },
        { status: 404 },
      );
    }

    const byDate = new Map<string, PricePoint>();
    for (let i = 0; i < timestamps.length; i += 1) {
      const close = quote.close[i];
      if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) {
        continue;
      }
      const date = formatUtcDate(timestamps[i]);
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const volume = quote.volume?.[i];

      byDate.set(date, {
        date,
        close: Number(close.toFixed(2)),
        open:
          typeof open === "number" && Number.isFinite(open)
            ? Number(open.toFixed(2))
            : undefined,
        high:
          typeof high === "number" && Number.isFinite(high)
            ? Number(high.toFixed(2))
            : undefined,
        low:
          typeof low === "number" && Number.isFinite(low)
            ? Number(low.toFixed(2))
            : undefined,
        volume:
          typeof volume === "number" && Number.isFinite(volume)
            ? Math.round(volume)
            : undefined,
      });
    }

    const points = Array.from(byDate.values()).sort((a, b) =>
      a.date.localeCompare(b.date),
    );

    if (points.length < 2) {
      return NextResponse.json(
        { error: "十分な価格データポイントを取得できませんでした。" },
        { status: 404 },
      );
    }

    const splits: StockSplitEvent[] = [];
    const rawSplits = result.events?.splits;
    if (rawSplits && typeof rawSplits === "object") {
      for (const [key, item] of Object.entries(rawSplits)) {
        const num = item?.numerator;
        const den = item?.denominator;
        const ts = item?.date;
        if (
          typeof num !== "number" ||
          typeof den !== "number" ||
          typeof ts !== "number" ||
          !Number.isFinite(num) ||
          !Number.isFinite(den) ||
          !Number.isFinite(ts) ||
          num <= 0 ||
          den <= 0
        ) {
          continue;
        }
        const ratio = num / den;
        if (!Number.isFinite(ratio) || ratio <= 0 || Math.abs(ratio - 1) <= 0.001) {
          continue;
        }
        const date = formatUtcDate(ts);
        splits.push({
          id: `auto:${date}:${key}`,
          date,
          ratio: Number(ratio.toFixed(6)),
          source: "auto",
        });
      }
      splits.sort((a, b) => a.date.localeCompare(b.date));
    }

    const currency: Currency =
      result.meta?.currency?.toUpperCase() === "USD" || market === "US"
        ? "USD"
        : "JPY";

    const payload: PriceHistoryResponse = {
      symbol,
      market,
      currency,
      range,
      source: "yahoo",
      sourceLabel: `市場データ (${yahooTicker})`,
      points,
      splits: splits.length > 0 ? splits : undefined,
    };

    return NextResponse.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? "市場データの取得がタイムアウトしました。"
        : "市場データAPIに接続できませんでした。";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
