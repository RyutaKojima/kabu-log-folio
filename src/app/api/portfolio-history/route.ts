import { NextResponse, type NextRequest } from "next/server";
import { isValidJpFundCode } from "@/lib/fund-nav";
import { fetchFundNavHistory } from "@/lib/fund-nav-server";
import type {
  BenchmarkId,
  Market,
  PortfolioHistoryApiResponse,
  PortfolioHistoryRange,
  SimpleClosePoint,
} from "@/lib/types";

const RANGE_CONFIG: Record<
  PortfolioHistoryRange,
  { yfRange: string; yfInterval: string }
> = {
  "3m": { yfRange: "3mo", yfInterval: "1d" },
  "6m": { yfRange: "6mo", yfInterval: "1d" },
  "1y": { yfRange: "1y", yfInterval: "1d" },
  "3y": { yfRange: "3y", yfInterval: "1wk" },
};

const BENCHMARK_TICKERS: Record<BenchmarkId, string> = {
  SP500: "^GSPC",
  NIKKEI225: "^N225",
  TOPIX: "1306.T",
};

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function toYahooTicker(symbol: string, market: Market): string | null {
  const clean = symbol.trim().toUpperCase();
  if (!clean || market === "FUND") return null;
  if (market === "JP") {
    if (clean.includes(".")) return clean;
    if (/^[0-9][0-9A-Z]{3}$/.test(clean)) return `${clean}.T`;
    return clean;
  }
  return clean.replace(/\./g, "-");
}

function formatUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

async function fetchYahooCloseSeries(
  yahooTicker: string,
  range: PortfolioHistoryRange,
): Promise<SimpleClosePoint[]> {
  const { yfRange, yfInterval } = RANGE_CONFIG[range];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooTicker,
  )}?range=${yfRange}&interval=${yfInterval}&includePrePost=false`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      next: { revalidate: 600 },
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const json = (await res.json()) as YahooChartResponse;
    const result = json.chart?.result?.[0];
    const timestamps = result?.timestamp;
    const closes = result?.indicators?.quote?.[0]?.close;
    if (!timestamps || !closes || timestamps.length === 0) return [];

    const byDate = new Map<string, number>();
    for (let i = 0; i < timestamps.length; i += 1) {
      const c = closes[i];
      if (typeof c === "number" && Number.isFinite(c) && c > 0) {
        byDate.set(formatUtcDate(timestamps[i]), Number(c.toFixed(2)));
      }
    }

    return Array.from(byDate.entries())
      .map(([date, close]) => ({ date, close }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

interface RequestBody {
  range?: string;
  symbols?: Array<{ symbol?: string; market?: string }>;
  benchmarks?: string[];
}

export async function POST(request: NextRequest) {
  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return NextResponse.json(
      { error: "不正なリクエスト形式です。" },
      { status: 400 },
    );
  }

  const rRaw = (body.range ?? "1y").toLowerCase();
  const range: PortfolioHistoryRange =
    rRaw === "3m" || rRaw === "6m" || rRaw === "1y" || rRaw === "3y"
      ? rRaw
      : "1y";

  const requestedBenchmarks: BenchmarkId[] = [];
  for (const b of Array.isArray(body.benchmarks)
    ? body.benchmarks
    : ["SP500", "NIKKEI225", "TOPIX"]) {
    if (b === "SP500" || b === "NIKKEI225" || b === "TOPIX") {
      if (!requestedBenchmarks.includes(b)) requestedBenchmarks.push(b);
    }
  }

  const stockTargets: Array<
    | { kind: "stock"; key: string; yahooTicker: string }
    | { kind: "fund"; key: string; fundCode: string }
  > = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(body.symbols) ? body.symbols : []) {
    const symbol = (item.symbol ?? "").trim().toUpperCase();
    const mRaw = (item.market ?? "JP").toUpperCase();
    const market: Market =
      mRaw === "US" || mRaw === "FUND" ? mRaw : "JP";
    if (!symbol) continue;
    const key = `${market}|${symbol}`;
    if (seen.has(key)) continue;
    if (market === "FUND") {
      if (!isValidJpFundCode(symbol)) continue;
      seen.add(key);
      stockTargets.push({ kind: "fund", key, fundCode: symbol });
    } else {
      const yahooTicker = toYahooTicker(symbol, market);
      if (!yahooTicker) continue;
      seen.add(key);
      stockTargets.push({ kind: "stock", key, yahooTicker });
    }
    if (stockTargets.length >= 40) break;
  }

  type FetchTask =
    | { kind: "stock"; key: string; ticker: string }
    | { kind: "fund"; key: string; fundCode: string }
    | { kind: "fx"; ticker: string }
    | { kind: "benchmark"; id: BenchmarkId; ticker: string };

  const tasks: FetchTask[] = [
    { kind: "fx", ticker: "USDJPY=X" },
    ...requestedBenchmarks.map((id) => ({
      kind: "benchmark" as const,
      id,
      ticker: BENCHMARK_TICKERS[id],
    })),
    ...stockTargets.map((t) =>
      t.kind === "fund"
        ? { kind: "fund" as const, key: t.key, fundCode: t.fundCode }
        : { kind: "stock" as const, key: t.key, ticker: t.yahooTicker },
    ),
  ];

  const stockSeries: Record<string, SimpleClosePoint[]> = {};
  let usdJpySeries: SimpleClosePoint[] = [];
  const benchmarks: Partial<Record<BenchmarkId, SimpleClosePoint[]>> = {};

  let cursor = 0;
  const workerCount = Math.min(5, Math.max(1, tasks.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < tasks.length) {
        const idx = cursor;
        cursor += 1;
        const task = tasks[idx];
        if (task.kind === "fund") {
          const navPoints = await fetchFundNavHistory(task.fundCode, range);
          if (navPoints.length >= 2) {
            stockSeries[task.key] = navPoints.map((p) => ({
              date: p.date,
              close: p.close,
            }));
          }
          continue;
        }
        const points = await fetchYahooCloseSeries(task.ticker, range);
        if (task.kind === "fx") {
          usdJpySeries = points;
        } else if (task.kind === "benchmark") {
          if (points.length >= 2) {
            benchmarks[task.id] = points;
          }
        } else if (points.length >= 2) {
          stockSeries[task.key] = points;
        }
      }
    }),
  );

  const payload: PortfolioHistoryApiResponse = {
    range,
    stockSeries,
    usdJpySeries,
    benchmarks,
    fetchedAt: new Date().toISOString(),
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
    },
  });
}
