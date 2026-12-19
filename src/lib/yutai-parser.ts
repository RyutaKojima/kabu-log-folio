export interface YutaiTier {
  minShares: number;
  text: string;
  valueJpy?: number;
}

export interface ParsedYutaiInfo {
  hasBenefit: boolean;
  rightsMonths: number[];
  description: string;
  estimatedAnnualValueJpy: number;
  minShares?: number;
  longTermCondition?: string;
  category?: string;
  tiers: YutaiTier[];
  sourceUrl: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ");
}

function stripTagsAndNormalize(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|tr|h[1-6]|dt|dd|th|td)>/gi, " ")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(withoutScripts)
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Extracts the first plausible monetary/point value in JPY from Japanese yutai text.
 * Picks the first base match so long-term stepped descriptions (e.g. 1,500 -> 3,000)
 * conservatively estimate the base amount rather than overestimating.
 */
export function extractYenValueFromText(text: string): number | undefined {
  const norm = text.normalize("NFKC").trim();
  if (!norm) return undefined;

  const manMatch = norm.match(/([\d,]+(?:\.\d+)?)\s*万円(?:相当|分)?/);
  const yenMatch = norm.match(
    /([\d,]+)\s*(?:円相当|円分|円|ポイント|(?<![A-Za-z])P)(?![\dA-Za-z])/,
  );

  // Pick whichever valid match appears earliest in the text
  const candidates: Array<{ index: number; value: number }> = [];

  if (manMatch && typeof manMatch.index === "number") {
    const num = Number(manMatch[1].replace(/,/g, ""));
    const val = Math.round(num * 10_000);
    if (Number.isFinite(val) && val > 0 && val <= 1_000_000) {
      candidates.push({ index: manMatch.index, value: val });
    }
  }

  if (yenMatch && typeof yenMatch.index === "number") {
    const val = Math.round(Number(yenMatch[1].replace(/,/g, "")));
    if (Number.isFinite(val) && val > 0 && val <= 1_000_000) {
      candidates.push({ index: yenMatch.index, value: val });
    }
  }

  if (candidates.length === 0) return undefined;
  candidates.sort((a, b) => a.index - b.index);
  return candidates[0].value;
}

function isolateMainIncentiveSection(html: string): {
  sectionHtml: string;
  overviewHtml: string;
  contentHtml: string;
} {
  const cleanHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");

  const overviewIdx = cleanHtml.indexOf("株主優待の概要");
  const contentIdx = cleanHtml.indexOf("株主優待の内容");
  const startIdx =
    overviewIdx >= 0
      ? overviewIdx
      : contentIdx >= 0
        ? contentIdx
        : -1;

  if (startIdx < 0) {
    return { sectionHtml: "", overviewHtml: "", contentHtml: "" };
  }

  const afterStart = cleanHtml.slice(startIdx);
  const endMarkers = [
    "投資金額",
    "企業説明",
    "株主優待積極企業",
    "人気ランキング",
  ];
  let endIdx = afterStart.length;
  for (const marker of endMarkers) {
    const idx = afterStart.indexOf(marker);
    if (idx > 0 && idx < endIdx) {
      endIdx = idx;
    }
  }

  const sectionHtml = afterStart.slice(0, endIdx);
  const relContentIdx = sectionHtml.indexOf("株主優待の内容");

  if (overviewIdx >= 0 && relContentIdx >= 0) {
    return {
      sectionHtml,
      overviewHtml: sectionHtml.slice(0, relContentIdx),
      contentHtml: sectionHtml.slice(relContentIdx),
    };
  }
  if (overviewIdx >= 0) {
    return { sectionHtml, overviewHtml: sectionHtml, contentHtml: "" };
  }
  return { sectionHtml, overviewHtml: "", contentHtml: sectionHtml };
}

function parseRightsMonths(text: string): number[] {
  const months = new Set<number>();

  for (const m of text.matchAll(/\d{4}年\s*(\d{1,2})月\s*\d{1,2}日/g)) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 12) months.add(num);
  }
  for (const m of text.matchAll(/(\d{1,2})月末日/g)) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 12) months.add(num);
  }
  if (months.size === 0) {
    for (const m of text.matchAll(/権利(?:確定|付き)[^。\n]*?(\d{1,2})月/g)) {
      const num = Number(m[1]);
      if (num >= 1 && num <= 12) months.add(num);
    }
  }

  return Array.from(months).sort((a, b) => a - b);
}

function parseOverviewFields(overviewHtml: string): {
  rightsMonths: number[];
  unitShares?: number;
  category?: string;
} {
  if (!overviewHtml) return { rightsMonths: [] };

  let rightsText = "";
  let unitShares: number | undefined;
  let category: string | undefined;

  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  for (const rowMatch of overviewHtml.matchAll(rowRe)) {
    const cells = Array.from(
      rowMatch[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi),
    ).map((m) => stripTagsAndNormalize(m[1]));

    if (cells.length < 2) continue;
    const label = cells[0];
    const value = cells[1];

    if (/権利付き最終日|権利確定日/.test(label)) {
      rightsText += ` ${value}`;
    } else if (/単元株数|優待発生株数/.test(label)) {
      const sm = value.match(/([\d,]+)\s*株/);
      if (sm) {
        const n = Number(sm[1].replace(/,/g, ""));
        if (Number.isFinite(n) && n > 0) unitShares = n;
      }
    } else if (/優待の種類/.test(label) && value) {
      category = value;
    }
  }

  const plainOverview = stripTagsAndNormalize(overviewHtml);
  if (!rightsText) {
    rightsText = plainOverview;
  }
  if (unitShares === undefined) {
    const sm = plainOverview.match(/(?:単元株数|優待発生株数)\s*([\d,]+)\s*株/);
    if (sm) {
      const n = Number(sm[1].replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) unitShares = n;
    }
  }
  if (!category) {
    const cm = plainOverview.match(/優待の種類\s*([^\s]+)/);
    if (cm?.[1]) category = cm[1];
  }

  return {
    rightsMonths: parseRightsMonths(rightsText),
    unitShares,
    category,
  };
}

function parseContentTiers(contentHtml: string): YutaiTier[] {
  const byShares = new Map<number, YutaiTier>();
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;

  for (const rowMatch of contentHtml.matchAll(rowRe)) {
    const cells = Array.from(
      rowMatch[1].matchAll(/<(?:th|td)[^>]*>([\s\S]*?)<\/(?:th|td)>/gi),
    ).map((m) => stripTagsAndNormalize(m[1]));
    if (cells.length < 2) continue;

    const shareMatch = cells[0].match(/([\d,]+)\s*株以上/);
    if (!shareMatch) continue;
    const minShares = Number(shareMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(minShares) || minShares <= 0) continue;

    const tierText = cells.slice(1).join(" ").trim();
    if (!tierText) continue;

    // Keep first table's tier per share count (e.g. skip secondary point-multiplier table)
    if (!byShares.has(minShares)) {
      byShares.set(minShares, {
        minShares,
        text: tierText,
        valueJpy: extractYenValueFromText(tierText),
      });
    }
  }

  return Array.from(byShares.values()).sort((a, b) => a.minShares - b.minShares);
}

/**
 * Parses a Yahoo! Finance JP incentive page (`https://finance.yahoo.co.jp/quote/{code}.T/incentive`)
 * into structured shareholder benefit metadata while ignoring sidebar rankings.
 */
export function parseYahooJpIncentiveHtml(
  html: string,
  options: { symbolCode?: string; holdingShares?: number } = {},
): ParsedYutaiInfo {
  const cleanCode = options.symbolCode?.trim().toUpperCase().replace(/\.T$/i, "");
  const sourceUrl = cleanCode
    ? `https://finance.yahoo.co.jp/quote/${cleanCode}.T/incentive`
    : "";

  const empty: ParsedYutaiInfo = {
    hasBenefit: false,
    rightsMonths: [],
    description: "",
    estimatedAnnualValueJpy: 0,
    tiers: [],
    sourceUrl,
  };

  if (!html || html.includes("株主優待情報はありません")) {
    return empty;
  }

  const { overviewHtml, contentHtml } = isolateMainIncentiveSection(html);
  if (!overviewHtml && !contentHtml) {
    return empty;
  }

  const overview = parseOverviewFields(overviewHtml);
  const tiers = parseContentTiers(contentHtml);
  const contentPlainText = stripTagsAndNormalize(
    contentHtml.replace(/^株主優待の内容/, ""),
  );

  // Extract concise heading/intro before first table or share-threshold line
  const introRaw = contentHtml
    .replace(/^株主優待の内容/, "")
    .split(/<table\b/i)[0] ?? "";
  const introPlain = stripTagsAndNormalize(introRaw)
    .split(/[\d,]+\s*株以上/)[0]
    ?.trim() ?? "";

  // Match tier to holdingShares if provided, otherwise lowest tier
  let matchedTier: YutaiTier | undefined;
  if (tiers.length > 0) {
    const shares = options.holdingShares;
    if (typeof shares === "number" && Number.isFinite(shares) && shares >= tiers[0].minShares) {
      for (const tier of tiers) {
        if (tier.minShares <= shares) matchedTier = tier;
      }
    }
    matchedTier = matchedTier ?? tiers[0];
  }

  const minShares = tiers[0]?.minShares ?? overview.unitShares;

  // Build concise description combining intro and matched tier summary
  let description = "";
  const introShort = truncateText(introPlain, 80);
  if (introShort && matchedTier) {
    const tierPart = truncateText(matchedTier.text, 50);
    description = introShort.includes(tierPart)
      ? introShort
      : `${introShort}（${matchedTier.minShares.toLocaleString("ja-JP")}株以上: ${tierPart}）`;
  } else if (introShort) {
    description = introShort;
  } else if (matchedTier) {
    description = `${matchedTier.minShares.toLocaleString("ja-JP")}株以上: ${matchedTier.text}`;
  } else if (contentPlainText) {
    description = contentPlainText;
  } else if (overview.category) {
    description = overview.category;
  }
  description = truncateText(description, 120);

  // Detect long-term holding conditions
  const ltMatch = contentPlainText.match(
    /継続保有[^。\n]{0,40}|(?:\d+|半)年以上[^。\n]{0,40}|長期保有[^。\n]{0,40}/,
  );
  const longTermCondition = ltMatch
    ? truncateText(ltMatch[0].trim(), 60)
    : undefined;

  // Annualize estimated value (multiply by rightsMonths count unless text says annual / once per year)
  const baseValue =
    matchedTier?.valueJpy ?? extractYenValueFromText(contentPlainText) ?? 0;
  const mentionsAnnualOrOnce = /年間|年1回|年１回/.test(contentPlainText);
  const estimatedAnnualValueJpy =
    baseValue > 0 && overview.rightsMonths.length >= 2 && !mentionsAnnualOrOnce
      ? baseValue * overview.rightsMonths.length
      : baseValue;

  const hasBenefit =
    overview.rightsMonths.length > 0 ||
    tiers.length > 0 ||
    description.length > 0;

  if (!hasBenefit) {
    return empty;
  }

  return {
    hasBenefit: true,
    rightsMonths: overview.rightsMonths,
    description,
    estimatedAnnualValueJpy,
    minShares,
    longTermCondition,
    category: overview.category,
    tiers,
    sourceUrl,
  };
}
