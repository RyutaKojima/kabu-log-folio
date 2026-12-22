import { NextResponse, type NextRequest } from "next/server";
import type {
  AutoDividendEvent,
  Currency,
  DividendHistoryResponse,
  Market,
} from "@/lib/types";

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

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim().toUpperCase();
  const marketParam = (searchParams.get("market") ?? "JP").toUpperCase();
  const market: Market =
    marketParam === "US" || marketParam === "FUND" ? marketParam : "JP";

  const base = { symbol, market, events: [] as AutoDividendEvent[] };
  const ticker = toYahooTicker(symbol, market);
  if (!ticker) {
    const body: DividendHistoryResponse = {
      ...base,
      status: "unsupported",
      message: "配当履歴の取得対象外の銘柄です。",
    };
    return NextResponse.json(body);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      ticker,
    )}?range=10y&interval=3mo&events=div`;
    const upstream = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      next: { revalidate: 21600 },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      const body: DividendHistoryResponse = {
        ...base,
        status: "error",
        message: `市場データAPIから取得できませんでした (HTTP ${upstream.status})`,
      };
      return NextResponse.json(body, { status: 502 });
    }

    const json = (await upstream.json()) as YahooDividendHistoryJson;
    const result = json.chart?.result?.[0];
    if (!result) {
      const body: DividendHistoryResponse = {
        ...base,
        status: "error",
        message: `銘柄 ${ticker} の情報が見つかりませんでした。`,
      };
      return NextResponse.json(body, { status: 502 });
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
    return NextResponse.json(body, { status: 502 });
  }
}
