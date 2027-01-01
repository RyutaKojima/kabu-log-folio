import { NextResponse, type NextRequest } from "next/server";
import {
  asTrimmedString,
  guardApiRequest,
  isPlainObject,
  parseJsonObjectBody,
  readResponseTextWithLimit,
  safeUpstreamFetch,
} from "@/lib/api-security";
import type { YutaiLookupItem, YutaiLookupResponse } from "@/lib/types";
import { parseYahooJpIncentiveHtml } from "@/lib/yutai-parser";

const UA =
  "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)";
const MAX_UPSTREAM_HTML_BYTES = 2 * 1024 * 1024;
const MAX_RAW_ITEMS = 120;

function normalizeJpCode(raw: string): string | null {
  const clean = raw
    .trim()
    .normalize("NFKC")
    .toUpperCase()
    .replace(/\.T$/i, "");
  if (/^[0-9][0-9A-Z]{3}$/.test(clean)) return clean;
  return null;
}

async function fetchSingleYutaiInfo(params: {
  symbolKey: string;
  symbol: string;
}): Promise<YutaiLookupItem> {
  const code = normalizeJpCode(params.symbol);
  if (!code) {
    return {
      symbolKey: params.symbolKey,
      symbol: params.symbol,
      status: "unsupported",
      message: "日本株の4桁銘柄コードのみ優待自動取得に対応しています。",
    };
  }

  const sourceUrl = `https://finance.yahoo.co.jp/quote/${encodeURIComponent(
    `${code}.T`,
  )}/incentive`;

  try {
    const res = await safeUpstreamFetch(sourceUrl, {
      timeoutMs: 5500,
      headers: {
        "User-Agent": UA,
        Accept: "text/html",
        "Accept-Language": "ja,en;q=0.5",
      },
      revalidate: 86400,
    });

    if (!res.ok) {
      return {
        symbolKey: params.symbolKey,
        symbol: code,
        status: "error",
        sourceUrl,
        message: `取得に失敗しました (HTTP ${res.status})`,
      };
    }

    const html = await readResponseTextWithLimit(res, MAX_UPSTREAM_HTML_BYTES);
    const parsed = parseYahooJpIncentiveHtml(html, {
      symbolCode: code,
    });

    if (!parsed.hasBenefit) {
      return {
        symbolKey: params.symbolKey,
        symbol: code,
        status: "no_benefit",
        sourceUrl: parsed.sourceUrl || sourceUrl,
        message: "株主優待情報はありません。",
      };
    }

    return {
      symbolKey: params.symbolKey,
      symbol: code,
      status: "ok",
      annualValueJpy: parsed.estimatedAnnualValueJpy,
      rightsMonths: parsed.rightsMonths,
      description: parsed.description,
      minShares: parsed.minShares,
      longTermCondition: parsed.longTermCondition,
      category: parsed.category,
      sourceUrl: parsed.sourceUrl || sourceUrl,
      tiers: parsed.tiers,
      intro: parsed.intro,
      isAnnualMentioned: parsed.isAnnualMentioned,
    };
  } catch (err) {
    return {
      symbolKey: params.symbolKey,
      symbol: code,
      status: "error",
      sourceUrl,
      message:
        err instanceof Error && err.name === "AbortError"
          ? "タイムアウトしました。"
          : "接続エラーが発生しました。",
    };
  }
}

export async function GET(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "yutai-info:get",
    maxRequests: 90,
  });
  if (guardResponse) return guardResponse;

  const { searchParams } = new URL(request.url);
  const symbol = asTrimmedString(searchParams.get("symbol"), 32);

  if (!symbol) {
    return NextResponse.json(
      {
        symbolKey: "",
        symbol: "",
        status: "unsupported",
        message: "銘柄コードを指定してください。",
      } satisfies YutaiLookupItem,
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const item = await fetchSingleYutaiInfo({
    symbolKey: symbol.toUpperCase().replace(/\.T$/i, ""),
    symbol,
  });

  return NextResponse.json(item, {
    headers: {
      "Cache-Control":
        item.status === "error"
          ? "private, no-store"
          : "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}

export async function POST(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "yutai-info:post",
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
  const deduped: Array<{
    symbolKey: string;
    symbol: string;
  }> = [];
  const seen = new Set<string>();

  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue;
    const symbol = asTrimmedString(raw.symbol, 32).toUpperCase();
    const symbolKey =
      asTrimmedString(raw.symbolKey, 200) || symbol.replace(/\.T$/i, "");
    if (!symbolKey || !symbol || seen.has(symbolKey)) continue;
    seen.add(symbolKey);
    deduped.push({ symbolKey, symbol });
    if (deduped.length >= 40) break;
  }

  const results: YutaiLookupItem[] = new Array(deduped.length);
  let cursor = 0;
  const workerCount = Math.min(3, Math.max(1, deduped.length));

  if (deduped.length > 0) {
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < deduped.length) {
          const idx = cursor;
          cursor += 1;
          results[idx] = await fetchSingleYutaiInfo(deduped[idx]);
        }
      }),
    );
  }

  const payload: YutaiLookupResponse = {
    results,
    fetchedAt: new Date().toISOString(),
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
