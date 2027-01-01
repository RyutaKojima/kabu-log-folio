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
import { isValidJpFundCode } from "@/lib/fund-nav";
import { fetchFundLatestQuote } from "@/lib/fund-nav-server";
import type {
  Currency,
  LiveQuoteItem,
  LiveQuotesResponse,
  Market,
} from "@/lib/types";

interface YahooQuoteChartJson {
  chart?: {
    result?: Array<{
      meta?: {
        currency?: string;
        symbol?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
        chartPreviousClose?: number;
        previousClose?: number;
      };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
  };
}

const MAX_UPSTREAM_JSON_BYTES = 1024 * 1024;
const MAX_RAW_ITEMS = 120;

function extractPriceAndPrevClose(
  result: NonNullable<NonNullable<YahooQuoteChartJson["chart"]>["result"]>[number],
): { price?: number; prevClose?: number; marketTime?: string } {
  const meta = result.meta;
  const closes = (result.indicators?.quote?.[0]?.close ?? []).filter(
    (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
  );

  const regularPrice =
    typeof meta?.regularMarketPrice === "number" &&
    Number.isFinite(meta.regularMarketPrice) &&
    meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : closes.length > 0
        ? closes[closes.length - 1]
        : undefined;

  // Prefer the previous trading session close when >= 2 daily bars exist
  let prevClose: number | undefined;
  if (closes.length >= 2) {
    // If latest bar matches regularMarketPrice (or market is closed), closes[len - 2] is prior day close
    prevClose = closes[closes.length - 2];
  } else if (
    typeof meta?.previousClose === "number" &&
    Number.isFinite(meta.previousClose) &&
    meta.previousClose > 0
  ) {
    prevClose = meta.previousClose;
  } else if (
    typeof meta?.chartPreviousClose === "number" &&
    Number.isFinite(meta.chartPreviousClose) &&
    meta.chartPreviousClose > 0
  ) {
    prevClose = meta.chartPreviousClose;
  }

  const marketTime =
    typeof meta?.regularMarketTime === "number" &&
    Number.isFinite(meta.regularMarketTime)
      ? new Date(meta.regularMarketTime * 1000).toISOString()
      : undefined;

  return { price: regularPrice, prevClose, marketTime };
}

async function fetchYahooQuote(yahooTicker: string): Promise<{
  ok: boolean;
  price?: number;
  prevClose?: number;
  currency?: string;
  marketTime?: string;
  error?: string;
}> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooTicker,
  )}?range=5d&interval=1d&includePrePost=false`;

  try {
    const upstream = await safeUpstreamFetch(url, {
      timeoutMs: 6000,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      revalidate: 60,
    });

    if (!upstream.ok) {
      return {
        ok: false,
        error: `HTTP ${upstream.status}`,
      };
    }

    const json = await readResponseJsonWithLimit<YahooQuoteChartJson>(
      upstream,
      MAX_UPSTREAM_JSON_BYTES,
    );
    const result = json.chart?.result?.[0];
    if (!result) {
      return { ok: false, error: "銘柄情報が見つかりませんでした" };
    }

    const { price, prevClose, marketTime } = extractPriceAndPrevClose(result);
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
      return { ok: false, error: "有効な価格を取得できませんでした" };
    }

    return {
      ok: true,
      price,
      prevClose,
      currency: result.meta?.currency,
      marketTime,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.name === "AbortError"
          ? "タイムアウトしました"
          : "API接続エラー",
    };
  }
}

async function fetchSingleStockQuote(
  symbol: string,
  market: Market,
): Promise<LiveQuoteItem> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (!normalizedSymbol) {
    return {
      symbol: normalizedSymbol,
      market,
      status: "unsupported",
      message: "銘柄コードがありません。",
    };
  }

  if (market === "FUND") {
    if (!isValidJpFundCode(normalizedSymbol)) {
      return {
        symbol: normalizedSymbol,
        market,
        status: "unsupported",
        message: "投資信託の基準価額自動更新には8桁の投信協会コードが必要です。",
      };
    }
    const fundRes = await fetchFundLatestQuote(normalizedSymbol);
    if (!fundRes.ok || typeof fundRes.price !== "number") {
      return {
        symbol: normalizedSymbol,
        market,
        status: "error",
        message: fundRes.error ?? "基準価額の取得に失敗しました。",
      };
    }
    return {
      symbol: normalizedSymbol,
      market,
      status: "ok",
      price: Math.round(fundRes.price),
      prevClose:
        typeof fundRes.prevClose === "number"
          ? Math.round(fundRes.prevClose)
          : undefined,
      currency: "JPY",
      marketTime: fundRes.marketTime,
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

  const res = await fetchYahooQuote(yahooTicker);
  if (!res.ok || typeof res.price !== "number") {
    return {
      symbol: normalizedSymbol,
      market,
      status: "error",
      message: res.error ?? "取得失敗",
    };
  }

  const currency: Currency =
    res.currency?.toUpperCase() === "USD" || market === "US" ? "USD" : "JPY";
  const decimals = currency === "USD" ? 2 : res.price < 1000 ? 1 : 0;

  return {
    symbol: normalizedSymbol,
    market,
    status: "ok",
    price: Number(res.price.toFixed(decimals)),
    prevClose:
      typeof res.prevClose === "number"
        ? Number(res.prevClose.toFixed(decimals))
        : undefined,
    currency,
    marketTime: res.marketTime,
  };
}

export async function POST(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "quotes:post",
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
  const includeUsdJpy = body.includeUsdJpy !== false;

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
    if (market === "FUND") {
      if (!isValidJpFundCode(symbol)) continue;
    } else if (!toValidatedYahooTicker(symbol, market)) {
      continue;
    }
    seen.add(key);
    deduped.push({ symbol, market });
    if (deduped.length >= 60) break;
  }

  const quotes: LiveQuoteItem[] = new Array(deduped.length);
  let cursor = 0;
  const workerCount = Math.min(4, Math.max(1, deduped.length));

  const stockPromise =
    deduped.length > 0
      ? Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (cursor < deduped.length) {
              const idx = cursor;
              cursor += 1;
              const target = deduped[idx];
              quotes[idx] = await fetchSingleStockQuote(
                target.symbol,
                target.market,
              );
            }
          }),
        )
      : Promise.resolve();

  const fxPromise = includeUsdJpy
    ? fetchYahooQuote("USDJPY=X")
    : Promise.resolve(null);

  const [, fxResult] = await Promise.all([stockPromise, fxPromise]);
  const fetchedAt = new Date().toISOString();

  const payload: LiveQuotesResponse = {
    quotes,
    usdJpy:
      fxResult && fxResult.ok && typeof fxResult.price === "number"
        ? {
            rate: Number(fxResult.price.toFixed(2)),
            prevClose:
              typeof fxResult.prevClose === "number"
                ? Number(fxResult.prevClose.toFixed(2))
                : undefined,
            updatedAt: fxResult.marketTime ?? fetchedAt,
          }
        : undefined,
    fetchedAt,
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
