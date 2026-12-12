import { NextResponse, type NextRequest } from "next/server";
import type {
  Currency,
  Market,
  PriceHistoryRange,
  PriceHistoryResponse,
  PricePoint,
} from "@/lib/types";

const RANGE_MAP: Record<
  PriceHistoryRange,
  { yfRange: string; yfInterval: string }
> = {
  "3m": { yfRange: "3mo", yfInterval: "1d" },
  "6m": { yfRange: "6mo", yfInterval: "1d" },
  "1y": { yfRange: "1y", yfInterval: "1d" },
  "3y": { yfRange: "3y", yfInterval: "1wk" },
  all: { yfRange: "5y", yfInterval: "1wk" },
};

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

  if (!symbol || market === "FUND") {
    return NextResponse.json(
      {
        error:
          market === "FUND"
            ? "投資信託の基準価額推移は外部市場APIの対象外です。"
            : "銘柄コードを指定してください。",
      },
      { status: 400 },
    );
  }

  const yahooTicker = toYahooTicker(symbol, market);
  if (!yahooTicker) {
    return NextResponse.json(
      { error: "無効な銘柄コードです。" },
      { status: 400 },
    );
  }

  const { yfRange, yfInterval } = RANGE_MAP[range];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooTicker,
  )}?range=${yfRange}&interval=${yfInterval}&includePrePost=false`;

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
