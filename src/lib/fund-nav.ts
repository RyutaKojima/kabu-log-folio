import { parseCsvMatrix } from "./sbi-csv-parser";
import type { Holding, PricePoint } from "./types";

export interface FundCodePreset {
  code: string; // 投信協会コード (8桁英数字)
  isinCd?: string; // ISINコード (12桁)
  displayName: string;
  patterns: RegExp[];
}

/**
 * Presets for popular Japanese mutual funds (SBI Securities / Shin-NISA).
 * Matching is performed against normalized fund names when `holding.symbol` is empty.
 */
export const POPULAR_FUND_PRESETS: FundCodePreset[] = [
  {
    code: "0331418A",
    isinCd: "JP90C000H1T1",
    displayName: "eMAXIS Slim 全世界株式（オール・カントリー）",
    patterns: [/EMAXIS.*SLIM.*(全世界|オール.*カントリー)/i, /オルカン/i],
  },
  {
    code: "03311187",
    isinCd: "JP90C000GKC6",
    displayName: "eMAXIS Slim 米国株式（S&P500）",
    patterns: [/EMAXIS.*SLIM.*米国株式.*S&P\s*500/i],
  },
  {
    code: "03311172",
    isinCd: "JP90C000F528",
    displayName: "eMAXIS Slim 先進国株式インデックス",
    patterns: [/EMAXIS.*SLIM.*先進国株式/i],
  },
  {
    code: "0331417A",
    isinCd: "JP90C000F5E9",
    displayName: "eMAXIS Slim バランス（8資産均等型）",
    patterns: [/EMAXIS.*SLIM.*(バランス|8資産)/i],
  },
  {
    code: "0331119A",
    isinCd: "JP90C000J569",
    displayName: "eMAXIS Slim 全世界株式（除く日本）",
    patterns: [/EMAXIS.*SLIM.*除く日本/i],
  },
  {
    code: "03311173",
    isinCd: "JP90C000F536",
    displayName: "eMAXIS Slim 国内株式（TOPIX）",
    patterns: [/EMAXIS.*SLIM.*TOPIX/i],
  },
  {
    code: "03311182",
    isinCd: "JP90C000FX53",
    displayName: "eMAXIS Slim 国内株式（日経平均）",
    patterns: [/EMAXIS.*SLIM.*日経平均/i],
  },
  {
    code: "03314177",
    isinCd: "JP90C000F7H8",
    displayName: "eMAXIS Slim 新興国株式インデックス",
    patterns: [/EMAXIS.*SLIM.*新興国株式/i],
  },
  {
    code: "03311184",
    isinCd: "JP90C000FX87",
    displayName: "eMAXIS Slim 全世界株式（3地域均等型）",
    patterns: [/EMAXIS.*SLIM.*3地域均等/i],
  },
  {
    code: "89311199",
    isinCd: "JP90C000J478",
    displayName: "SBI・V・S&P500インデックス・ファンド",
    patterns: [/SBI.*V.*S&P\s*500/i],
  },
  {
    code: "89312216",
    isinCd: "JP90C000MDY2",
    displayName: "SBI・V・全米株式インデックス・ファンド",
    patterns: [/SBI.*V.*全米株式/i],
  },
  {
    code: "8931119C",
    isinCd: "JP90C000GKS2",
    displayName: "SBI・全世界株式インデックス・ファンド",
    patterns: [/SBI.*全世界株式/i, /雪だるま.*全世界/i],
  },
  {
    code: "9I31223A",
    isinCd: "JP90C000Q385",
    displayName: "楽天・プラス・オールカントリー株式インデックス・ファンド",
    patterns: [/楽天.*プラス.*オール.*カントリー/i, /楽天.*オールカントリー/i],
  },
  {
    code: "9I31123A",
    isinCd: "JP90C000Q393",
    displayName: "楽天・プラス・S&P500インデックス・ファンド",
    patterns: [/楽天.*プラス.*S&P\s*500/i],
  },
  {
    code: "9I311179",
    isinCd: "JP90C000F9P7",
    displayName: "楽天・全米株式インデックス・ファンド",
    patterns: [/楽天.*全米株式/i, /楽天.*VTI/i],
  },
  {
    code: "9I31117A",
    isinCd: "JP90C000F9Q5",
    displayName: "楽天・全世界株式インデックス・ファンド",
    patterns: [/楽天.*全世界株式/i, /楽天.*VT\b/i],
  },
  {
    code: "04311181",
    isinCd: "JP90C000F9H4",
    displayName: "iFreeNEXT FANG+インデックス",
    patterns: [/FANG\s*\+/i, /iFreeNEXT.*FANG/i],
  },
  {
    code: "2931113C",
    isinCd: "JP90C0009VE0",
    displayName: "＜購入・換金手数料なし＞ニッセイ外国株式インデックスファンド",
    patterns: [/ニッセイ.*外国株式/i],
  },
  {
    code: "04311191",
    isinCd: "JP90C000HF97",
    displayName: "iFreeNEXT NASDAQ100インデックス",
    patterns: [/iFreeNEXT.*NASDAQ\s*100/i],
  },
  {
    code: "29311177",
    isinCd: "JP90C000EZA6",
    displayName: "＜購入・換金手数料なし＞ニッセイNASDAQ100インデックスファンド",
    patterns: [/ニッセイ.*NASDAQ\s*100/i],
  },
];

function normalizeFundName(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/・/g, "・")
    .trim();
}

export function isValidJpFundCode(code: string): boolean {
  const clean = code.trim().normalize("NFKC").toUpperCase();
  return /^[0-9A-Z]{8}$/.test(clean);
}

export function findFundPresetByCode(code: string): FundCodePreset | null {
  const clean = code.trim().normalize("NFKC").toUpperCase();
  if (!isValidJpFundCode(clean)) return null;
  return POPULAR_FUND_PRESETS.find((p) => p.code === clean) ?? null;
}

export function guessFundPresetByName(name: string): FundCodePreset | null {
  const norm = normalizeFundName(name);
  if (!norm) return null;
  for (const preset of POPULAR_FUND_PRESETS) {
    if (preset.patterns.some((re) => re.test(norm))) {
      return preset;
    }
  }
  return null;
}

/**
 * Resolves an 8-character Japanese mutual fund association code from a holding.
 * Returns null if `market !== "FUND"` or if no valid code / preset match is found.
 */
export function resolveFundCode(
  holding: Pick<Holding, "market" | "symbol" | "name">,
): string | null {
  if (holding.market !== "FUND") return null;
  const rawSym = (holding.symbol ?? "").trim().normalize("NFKC").toUpperCase();
  if (isValidJpFundCode(rawSym)) {
    return rawSym;
  }
  const preset = guessFundPresetByName(holding.name);
  return preset?.code ?? null;
}

function normalizeJpDate(raw: string): string | null {
  const cleaned = raw
    .trim()
    .normalize("NFKC")
    .replace(/[./年]/g, "-")
    .replace(/月/g, "-")
    .replace(/日/g, "");
  const m = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseNavNumber(raw: string): number | null {
  const cleaned = raw
    .trim()
    .normalize("NFKC")
    .replace(/[¥￥,円\s]/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses Investment Trusts Association (投信協会) CSV rows into ascending `PricePoint[]`.
 * Typical columns: `年月日, 基準価額(円), 純資産総額(百万円), 分配金, ...`
 */
export function parseToushinCsvNavPoints(csvText: string): PricePoint[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) return [];

  let dateCol = 0;
  let navCol = 1;

  for (let r = 0; r < Math.min(matrix.length, 5); r += 1) {
    const row = matrix[r];
    const dIdx = row.findIndex((cell) => /年月日|日付|date/i.test(cell));
    const nIdx = row.findIndex((cell) => /基準価額|nav/i.test(cell));
    if (dIdx >= 0 && nIdx >= 0) {
      dateCol = dIdx;
      navCol = nIdx;
      break;
    }
  }

  const byDate = new Map<string, PricePoint>();
  for (const row of matrix) {
    if (row.length <= Math.max(dateCol, navCol)) continue;
    const date = normalizeJpDate(row[dateCol] ?? "");
    const nav = parseNavNumber(row[navCol] ?? "");
    if (!date || nav === null) continue;
    byDate.set(date, {
      date,
      close: Math.round(nav),
    });
  }

  return Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}
