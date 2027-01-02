const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": " ",
};

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:amp|quot|#39|apos|lt|gt|nbsp);/gi,
    (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity,
  );
}

/**
 * Normalizes a Japanese equity / ETF / REIT name scraped from Yahoo! Finance JP.
 */
export function cleanJpStockName(raw: string): string {
  const decoded = decodeHtmlEntities(raw)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();

  const stripped = decoded
    .replace(/^\(株\)\s*|\s*\(株\)$/g, "")
    .trim();

  if (!stripped) return "";
  if (
    stripped.startsWith("Yahoo!ファイナンス") ||
    stripped.includes("ページが見つかりません")
  ) {
    return "";
  }
  return stripped;
}

function extractTitleCandidate(rawTitle: string): string {
  const beforeBracket = rawTitle.split("【")[0] ?? rawTitle;
  return cleanJpStockName(beforeBracket);
}

interface PreloadedNameState {
  mainStocksPriceBoard?: { priceBoard?: { name?: string } };
  mainStocksDetail?: { detail?: { name?: string } };
  mainEtfPriceBoard?: { priceBoard?: { name?: string } };
  mainReitPriceBoard?: { priceBoard?: { name?: string } };
  mainFundPriceBoard?: { fundPrices?: { name?: string } };
}

/**
 * Extracts a Japanese display name from a `finance.yahoo.co.jp/quote/{code}.T` HTML document.
 * Checks `window.__PRELOADED_STATE__` first, then `og:title`, then `<title>`.
 */
export function extractJpStockNameFromYahooHtml(html: string): string | null {
  if (!html) return null;

  const stateMatch = html.match(
    /window\.__PRELOADED_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/,
  );
  if (stateMatch) {
    try {
      const state = JSON.parse(stateMatch[1]) as PreloadedNameState;
      const candidates = [
        state.mainStocksPriceBoard?.priceBoard?.name,
        state.mainStocksDetail?.detail?.name,
        state.mainEtfPriceBoard?.priceBoard?.name,
        state.mainReitPriceBoard?.priceBoard?.name,
        state.mainFundPriceBoard?.fundPrices?.name,
      ];
      for (const candidate of candidates) {
        if (typeof candidate !== "string") continue;
        const cleaned = cleanJpStockName(candidate);
        if (cleaned) return cleaned;
      }
    } catch {
      // Fall through to meta/title extraction
    }
  }

  const ogMatch =
    html.match(
      /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["'][^>]*>/i,
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["'][^>]*>/i,
    );
  if (ogMatch?.[1]) {
    const cleaned = extractTitleCandidate(ogMatch[1]);
    if (cleaned) return cleaned;
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    const cleaned = extractTitleCandidate(titleMatch[1]);
    if (cleaned) return cleaned;
  }

  return null;
}
