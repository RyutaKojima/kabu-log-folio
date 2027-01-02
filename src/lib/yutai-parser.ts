import type { YutaiLookupItem, YutaiTier } from "./types";

export type { YutaiTier };

export interface ParsedYutaiInfo {
  hasBenefit: boolean;
  rightsMonths: number[];
  description: string;
  estimatedAnnualValueJpy: number;
  minShares?: number;
  longTermCondition?: string;
  category?: string;
  tiers: YutaiTier[];
  intro?: string;
  isAnnualMentioned?: boolean;
  sourceUrl: string;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": " ",
};

const BLOCK_SEPARATOR_CLOSING_TAGS = new Set([
  "p",
  "div",
  "li",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "dt",
  "dd",
  "th",
  "td",
]);

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:amp|quot|#39|apos|lt|gt|nbsp);/gi,
    (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity,
  );
}

function isTagNameDelimiter(ch: string | undefined): boolean {
  return (
    ch === undefined ||
    ch === ">" ||
    ch === "/" ||
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\f"
  );
}

function removeRawTextElements(html: string): string {
  const lower = html.toLowerCase();
  let result = "";
  let i = 0;

  while (i < html.length) {
    const ltIdx = lower.indexOf("<", i);
    if (ltIdx === -1) {
      result += html.slice(i);
      break;
    }

    result += html.slice(i, ltIdx);

    let tagName: "script" | "style" | null = null;
    if (
      lower.startsWith("<script", ltIdx) &&
      isTagNameDelimiter(lower[ltIdx + 7])
    ) {
      tagName = "script";
    } else if (
      lower.startsWith("<style", ltIdx) &&
      isTagNameDelimiter(lower[ltIdx + 6])
    ) {
      tagName = "style";
    }

    if (!tagName) {
      result += "<";
      i = ltIdx + 1;
      continue;
    }

    const openEnd = lower.indexOf(">", ltIdx + 1 + tagName.length);
    if (openEnd === -1) {
      result += " ";
      break;
    }

    const closeToken = `</${tagName}`;
    let searchPos = openEnd + 1;
    let afterClose = -1;

    while (searchPos < lower.length) {
      const candidate = lower.indexOf(closeToken, searchPos);
      if (candidate === -1) break;
      const delimIdx = candidate + closeToken.length;
      if (isTagNameDelimiter(lower[delimIdx])) {
        const closeEnd = lower.indexOf(">", delimIdx);
        afterClose = closeEnd === -1 ? html.length : closeEnd + 1;
        break;
      }
      searchPos = delimIdx;
    }

    result += " ";
    if (afterClose === -1) {
      break;
    }
    i = afterClose;
  }

  return result;
}

function readTagInfo(rawTagInner: string): { isClosing: boolean; tagName: string } {
  const trimmed = rawTagInner.trimStart();
  const isClosing = trimmed.startsWith("/");
  const nameStart = isClosing ? 1 : 0;
  let nameEnd = nameStart;

  while (nameEnd < trimmed.length) {
    const ch = trimmed[nameEnd];
    if (isTagNameDelimiter(ch)) break;
    nameEnd += 1;
  }

  return {
    isClosing,
    tagName: trimmed.slice(nameStart, nameEnd).toLowerCase(),
  };
}

function stripTagsAndNormalize(html: string): string {
  const withoutRaw = removeRawTextElements(html);
  let stripped = "";
  let i = 0;

  while (i < withoutRaw.length) {
    const ltIdx = withoutRaw.indexOf("<", i);
    if (ltIdx === -1) {
      stripped += withoutRaw.slice(i);
      break;
    }

    stripped += withoutRaw.slice(i, ltIdx);
    const gtIdx = withoutRaw.indexOf(">", ltIdx + 1);
    if (gtIdx === -1) {
      break;
    }

    const { isClosing, tagName } = readTagInfo(withoutRaw.slice(ltIdx + 1, gtIdx));
    if (
      (!isClosing && tagName === "br") ||
      (isClosing && BLOCK_SEPARATOR_CLOSING_TAGS.has(tagName))
    ) {
      stripped += " ";
    }

    i = gtIdx + 1;
  }

  return decodeHtmlEntities(stripped)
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
  const cleanHtml = removeRawTextElements(html);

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

function buildYutaiDescription(params: {
  introPlain: string;
  matchedTier?: YutaiTier;
  contentPlainText?: string;
  category?: string;
}): string {
  let description = "";
  const introShort = truncateText(params.introPlain, 80);
  if (introShort && params.matchedTier) {
    const tierPart = truncateText(params.matchedTier.text, 50);
    description = introShort.includes(tierPart)
      ? introShort
      : `${introShort}（${params.matchedTier.minShares.toLocaleString("ja-JP")}株以上: ${tierPart}）`;
  } else if (introShort) {
    description = introShort;
  } else if (params.matchedTier) {
    description = `${params.matchedTier.minShares.toLocaleString("ja-JP")}株以上: ${params.matchedTier.text}`;
  } else if (params.contentPlainText) {
    description = params.contentPlainText;
  } else if (params.category) {
    description = params.category;
  }
  return truncateText(description, 120);
}

function selectYutaiTier(
  tiers: YutaiTier[],
  holdingShares?: number,
): YutaiTier | undefined {
  if (tiers.length === 0) return undefined;
  let matchedTier: YutaiTier | undefined;
  if (
    typeof holdingShares === "number" &&
    Number.isFinite(holdingShares) &&
    holdingShares >= tiers[0].minShares
  ) {
    for (const tier of tiers) {
      if (tier.minShares <= holdingShares) matchedTier = tier;
    }
  }
  return matchedTier ?? tiers[0];
}

function annualizeYutaiValue(
  baseValue: number,
  rightsMonths: number[],
  isAnnualMentioned: boolean,
): number {
  return baseValue > 0 && rightsMonths.length >= 2 && !isAnnualMentioned
    ? baseValue * rightsMonths.length
    : baseValue;
}

/**
 * Resolves the shareholder benefit tier, description, and estimated annual JPY value
 * client-side using holdingShares so share counts never need to be sent to the server.
 */
export function resolveYutaiForShares(
  item: Pick<
    YutaiLookupItem,
    | "annualValueJpy"
    | "rightsMonths"
    | "description"
    | "minShares"
    | "longTermCondition"
    | "category"
    | "tiers"
    | "intro"
    | "isAnnualMentioned"
  >,
  holdingShares?: number,
): {
  annualValueJpy: number;
  rightsMonths: number[];
  description: string;
  minShares?: number;
  longTermCondition?: string;
} {
  const rightsMonths = item.rightsMonths ?? [];
  const tiers = item.tiers ?? [];

  if (tiers.length === 0) {
    return {
      annualValueJpy: item.annualValueJpy ?? 0,
      rightsMonths: [...rightsMonths],
      description: item.description ?? "",
      minShares: item.minShares,
      longTermCondition: item.longTermCondition,
    };
  }

  const matchedTier = selectYutaiTier(tiers, holdingShares);
  const introPlain = item.intro ?? "";
  const description = matchedTier
    ? buildYutaiDescription({
        introPlain,
        matchedTier,
        contentPlainText: introPlain ? undefined : item.description,
        category: item.category,
      })
    : item.description ?? "";

  const isAnnualMentioned = Boolean(item.isAnnualMentioned);
  let annualValueJpy = 0;
  if (matchedTier && typeof matchedTier.valueJpy === "number") {
    annualValueJpy = annualizeYutaiValue(
      matchedTier.valueJpy,
      rightsMonths,
      isAnnualMentioned,
    );
  } else if (matchedTier === tiers[0]) {
    annualValueJpy = item.annualValueJpy ?? 0;
  }

  return {
    annualValueJpy,
    rightsMonths: [...rightsMonths],
    description: description || item.description || "",
    minShares: tiers[0]?.minShares ?? item.minShares,
    longTermCondition: item.longTermCondition,
  };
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
    ? `https://finance.yahoo.co.jp/quote/${encodeURIComponent(`${cleanCode}.T`)}/incentive`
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
  const matchedTier = selectYutaiTier(tiers, options.holdingShares);

  const minShares = tiers[0]?.minShares ?? overview.unitShares;

  // Build concise description combining intro and matched tier summary
  const description = buildYutaiDescription({
    introPlain,
    matchedTier,
    contentPlainText,
    category: overview.category,
  });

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
  const estimatedAnnualValueJpy = annualizeYutaiValue(
    baseValue,
    overview.rightsMonths,
    mentionsAnnualOrOnce,
  );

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
    intro: introPlain || undefined,
    isAnnualMentioned: mentionsAnnualOrOnce,
    sourceUrl,
  };
}
