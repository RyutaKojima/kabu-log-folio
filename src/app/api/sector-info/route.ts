import { NextResponse, type NextRequest } from "next/server";
import { extractJpStockNameFromYahooHtml } from "@/lib/jp-stock-name";
import type {
  Market,
  SectorLookupItem,
  SectorLookupResponse,
} from "@/lib/types";

interface YahooSearchResponse {
  quotes?: Array<{
    symbol?: string;
    shortname?: string;
    longname?: string;
    quoteType?: string;
    sector?: string;
    sectorDisp?: string;
    industry?: string;
    industryDisp?: string;
  }>;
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

function classifyFundOrEtfSector(
  name: string,
  symbol: string,
  market: Market,
): string {
  const text = `${symbol} ${name}`.toUpperCase();
  if (
    /全世界|オール・カントリー|オルカン|ALL COUNTRY|ACWI|\bVT\b/.test(text)
  ) {
    return "インデックス（全世界）";
  }
  if (/高配当|増配|配当貴族|DIVIDEND|\b(VYM|HDV|SPYD|SCHD|JEPI|JEPQ)\b/.test(text)) {
    return market === "FUND" ? "高配当ファンド" : "高配当ETF";
  }
  if (
    /S&P\s*500|全米|米国株|NASDAQ|ナスダック|NYダウ|FANG|\b(VOO|VTI|IVV|SPY|QQQ)\b/.test(
      text,
    )
  ) {
    return "インデックス（米国）";
  }
  if (/TOPIX|日経|国内株|日本株|\b(1306|1321)\b/.test(text)) {
    return "インデックス（国内）";
  }
  if (/インド|新興国|EMERGING|\bVWO\b/.test(text)) {
    return "インデックス（新興国）";
  }
  if (/先進国/.test(text)) {
    return "インデックス（先進国）";
  }
  if (/REIT|リート|不動産/.test(text)) {
    return "不動産・REIT";
  }
  if (/債券|BOND|\b(BND|AGG|TLT)\b/.test(text)) {
    return "債券";
  }
  if (/ゴールド|金|コモディティ|GOLD|\bGLD\b/.test(text)) {
    return "コモディティ";
  }
  if (/バランス|8資産|4資産/.test(text)) {
    return "バランス型";
  }
  if (market === "FUND") {
    return "投資信託";
  }
  return market === "US" ? "米国ETF" : "国内ETF";
}

function translateYahooSector(
  rawSector?: string,
  rawIndustry?: string,
  quoteType?: string,
  displayName?: string,
  symbol?: string,
  market: Market = "JP",
): string | undefined {
  const qt = (quoteType ?? "").toUpperCase();
  if (qt === "ETF" || qt === "MUTUALFUND") {
    return classifyFundOrEtfSector(displayName ?? "", symbol ?? "", market);
  }

  const ind = (rawIndustry ?? "").toLowerCase();
  if (ind.includes("semiconductor")) return "半導体";
  if (ind.includes("auto manufacturer") || ind.includes("auto parts")) {
    return "自動車・輸送機";
  }
  if (ind.includes("reit")) return "不動産・REIT";
  if (ind.includes("telecom")) return "情報・通信";
  if (
    ind.includes("conglomerate") ||
    ind.includes("industrial distribution")
  ) {
    return "商社・卸売";
  }

  switch (rawSector) {
    case "Technology":
      return "テクノロジー";
    case "Communication Services":
      return "情報・通信";
    case "Financial Services":
      return "金融・銀行";
    case "Consumer Cyclical":
      return "一般消費財";
    case "Consumer Defensive":
      return "生活必需品";
    case "Healthcare":
      return "ヘルスケア";
    case "Industrials":
      return "資本財・サービス";
    case "Energy":
      return "エネルギー・資源";
    case "Basic Materials":
      return "素材・化学";
    case "Real Estate":
      return "不動産・REIT";
    case "Utilities":
      return "公益事業";
    default:
      return undefined;
  }
}

async function fetchYahooJpStockName(
  yahooTicker: string,
): Promise<string | null> {
  const url = `https://finance.yahoo.co.jp/quote/${encodeURIComponent(
    yahooTicker,
  )}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "text/html",
        "Accept-Language": "ja,en;q=0.5",
      },
      next: { revalidate: 86400 },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const html = await res.text();
    return extractJpStockNameFromYahooHtml(html);
  } catch {
    return null;
  }
}

async function fetchYahooSearchExact(yahooTicker: string): Promise<{
  ok: boolean;
  exact?: NonNullable<YahooSearchResponse["quotes"]>[number];
}> {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
    yahooTicker,
  )}&quotesCount=5&newsCount=0`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)",
        Accept: "application/json",
      },
      next: { revalidate: 86400 },
    });
    clearTimeout(timer);

    if (!res.ok) return { ok: false };

    const json = (await res.json()) as YahooSearchResponse;
    const quotes = Array.isArray(json.quotes) ? json.quotes : [];
    const exact =
      quotes.find(
        (q) => (q.symbol ?? "").toUpperCase() === yahooTicker.toUpperCase(),
      ) ?? quotes[0];
    return { ok: true, exact };
  } catch {
    return { ok: false };
  }
}

async function lookupSingleSector(
  item: {
    key: string;
    symbol: string;
    market: Market;
    name?: string;
  },
  options: { includeJapaneseName?: boolean } = {},
): Promise<SectorLookupItem> {
  if (item.market === "FUND") {
    return {
      key: item.key,
      symbol: item.symbol,
      market: item.market,
      status: "ok",
      sector: classifyFundOrEtfSector(
        item.name ?? item.key,
        item.symbol,
        "FUND",
      ),
      quoteType: "MUTUALFUND",
    };
  }

  const yahooTicker = toYahooTicker(item.symbol, item.market);
  if (!yahooTicker) {
    return {
      key: item.key,
      symbol: item.symbol,
      market: item.market,
      status: "not_found",
    };
  }

  const shouldFetchJpName =
    item.market === "JP" &&
    (Boolean(options.includeJapaneseName) || !item.name?.trim());

  const [searchResult, jpName] = await Promise.all([
    fetchYahooSearchExact(yahooTicker),
    shouldFetchJpName ? fetchYahooJpStockName(yahooTicker) : Promise.resolve(null),
  ]);

  const exact = searchResult.exact;
  if (!exact) {
    if (jpName) {
      return {
        key: item.key,
        symbol: item.symbol,
        market: item.market,
        status: "ok",
        shortName: jpName,
      };
    }
    return {
      key: item.key,
      symbol: item.symbol,
      market: item.market,
      status: searchResult.ok ? "not_found" : "error",
    };
  }

  const resolvedShortName = jpName || exact.longname || exact.shortname;
  const displayName = resolvedShortName || item.name || "";
  const sector = translateYahooSector(
    exact.sector || exact.sectorDisp,
    exact.industry || exact.industryDisp,
    exact.quoteType,
    displayName,
    item.symbol,
    item.market,
  );

  if (!sector && !displayName) {
    return {
      key: item.key,
      symbol: item.symbol,
      market: item.market,
      status: "not_found",
    };
  }

  return {
    key: item.key,
    symbol: item.symbol,
    market: item.market,
    status: sector || jpName ? "ok" : "not_found",
    sector,
    shortName: resolvedShortName,
    quoteType: exact.quoteType,
  };
}

interface RequestBody {
  items?: Array<{
    key?: string;
    symbol?: string;
    market?: string;
    name?: string;
  }>;
  includeJapaneseName?: boolean;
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

  const rawItems = Array.isArray(body.items) ? body.items : [];
  const includeJapaneseName = body.includeJapaneseName === true;
  const deduped: Array<{
    key: string;
    symbol: string;
    market: Market;
    name?: string;
  }> = [];
  const seen = new Set<string>();

  for (const raw of rawItems) {
    const mRaw = (raw.market ?? "JP").toUpperCase();
    const market: Market =
      mRaw === "US" || mRaw === "FUND" ? mRaw : "JP";
    const symbol = (raw.symbol ?? "").trim().toUpperCase();
    const name = (raw.name ?? "").trim();
    const key =
      (raw.key ?? "").trim() ||
      (market === "FUND" ? name.replace(/\s+/g, " ") : symbol);
    if (!key || seen.has(`${market}|${key}`)) continue;
    seen.add(`${market}|${key}`);
    deduped.push({ key, symbol, market, name });
    if (deduped.length >= 60) break;
  }

  const results: SectorLookupItem[] = new Array(deduped.length);
  let cursor = 0;
  const workerCount = Math.min(4, Math.max(1, deduped.length));

  if (deduped.length > 0) {
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < deduped.length) {
          const idx = cursor;
          cursor += 1;
          results[idx] = await lookupSingleSector(deduped[idx], {
            includeJapaneseName,
          });
        }
      }),
    );
  }

  const payload: SectorLookupResponse = {
    results,
    fetchedAt: new Date().toISOString(),
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
