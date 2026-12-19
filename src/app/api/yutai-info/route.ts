import { NextResponse, type NextRequest } from "next/server";
import type { YutaiLookupItem, YutaiLookupResponse } from "@/lib/types";
import { parseYahooJpIncentiveHtml } from "@/lib/yutai-parser";

const UA =
  "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)";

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
  holdingShares?: number;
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(sourceUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": UA,
        Accept: "text/html",
        "Accept-Language": "ja,en;q=0.5",
      },
      next: { revalidate: 86400 },
    });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        symbolKey: params.symbolKey,
        symbol: code,
        status: "error",
        sourceUrl,
        message: `取得に失敗しました (HTTP ${res.status})`,
      };
    }

    const html = await res.text();
    const parsed = parseYahooJpIncentiveHtml(html, {
      symbolCode: code,
      holdingShares: params.holdingShares,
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
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim();
  const sharesRaw = (searchParams.get("shares") ?? "").trim();
  const sharesNum = sharesRaw ? Number(sharesRaw) : undefined;
  const holdingShares =
    typeof sharesNum === "number" && Number.isFinite(sharesNum) && sharesNum > 0
      ? sharesNum
      : undefined;

  if (!symbol) {
    return NextResponse.json(
      {
        symbolKey: "",
        symbol: "",
        status: "unsupported",
        message: "銘柄コードを指定してください。",
      } satisfies YutaiLookupItem,
      { status: 400 },
    );
  }

  const item = await fetchSingleYutaiInfo({
    symbolKey: symbol.toUpperCase().replace(/\.T$/i, ""),
    symbol,
    holdingShares,
  });

  return NextResponse.json(item, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}

interface BatchRequestBody {
  items?: Array<{
    symbolKey?: string;
    symbol?: string;
    shares?: number;
  }>;
}

export async function POST(request: NextRequest) {
  let body: BatchRequestBody;
  try {
    body = (await request.json()) as BatchRequestBody;
  } catch {
    return NextResponse.json(
      { error: "不正なリクエスト形式です。" },
      { status: 400 },
    );
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  const deduped: Array<{
    symbolKey: string;
    symbol: string;
    holdingShares?: number;
  }> = [];
  const seen = new Set<string>();

  for (const raw of rawItems) {
    const symbol = (raw.symbol ?? "").trim().toUpperCase();
    const symbolKey = (raw.symbolKey ?? "").trim() || symbol.replace(/\.T$/i, "");
    if (!symbolKey || !symbol || seen.has(symbolKey)) continue;
    seen.add(symbolKey);
    const holdingShares =
      typeof raw.shares === "number" && Number.isFinite(raw.shares) && raw.shares > 0
        ? raw.shares
        : undefined;
    deduped.push({ symbolKey, symbol, holdingShares });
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
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
