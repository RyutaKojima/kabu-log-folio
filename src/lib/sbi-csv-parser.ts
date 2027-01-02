import type {
  AccountType,
  CsvImportKind,
  Currency,
  DividendRecord,
  Holding,
  HoldingsColumnMapping,
  Market,
  ParsedCsvResult,
  ParsedCsvRow,
  Trade,
  TradeSide,
} from "./types";
import { getHoldingKey } from "./format";
import { DEFAULT_USD_JPY_RATE } from "./mock-data";

export const SAMPLE_SBI_HOLDINGS_CSV = `保有証券一覧

株式（特定預り）合計

評価額合計,評価損益合計
"2,055,000","+135,000"

株式（特定預り）

銘柄コード,銘柄名称,保有株数,売却注文中,取得単価,現在値,取得金額,評価額,評価損益
7203,トヨタ自動車,300,,"2,680","2,960","804,000","888,000","+84,000"
7974,任天堂,100,,"8,920","9,180","892,000","918,000","+26,000"
141A,トライアルホールディングス,100,,"2,240","2,490","224,000","249,000","+25,000"

株式（NISA預り（成長投資枠））合計

評価額合計,評価損益合計
"1,302,800","+145,800"

株式（NISA預り（成長投資枠））

銘柄コード,銘柄名称,保有株数,売却注文中,取得単価,現在値,取得金額,評価額,評価損益
8306,三菱UFJフィナンシャル・グループ,400,,"1,520","1,842","608,000","736,800","+128,800"
8058,三菱商事,200,,"2,745","2,830","549,000","566,000","+17,000"

投資信託（金額/NISA預り（つみたて投資枠））合計

評価額合計,評価損益合計
"321,600","+51,600"

投資信託（金額/NISA預り（つみたて投資枠））

ファンド名,保有口数,売却注文中,取得単価,基準価額,取得金額,評価額,評価損益,分配金受取方法
ｅＭＡＸＩＳ Ｓｌｉｍ 全世界株式（オール・カントリー）,"120,000口",,"22,500","26,800","270,000","321,600","+51,600",再投資

投資信託（金額/旧つみたてNISA預り）合計

評価額合計,評価損益合計
"186,000","+46,000"

投資信託（金額/旧つみたてNISA預り）

ファンド名,保有口数,売却注文中,取得単価,基準価額,取得金額,評価額,評価損益,分配金受取方法
ｅＭＡＸＩＳ Ｓｌｉｍ 米国株式（Ｓ＆Ｐ５００）,"60,000口",,"23,333","31,000","140,000","186,000","+46,000",再投資`;

export const SAMPLE_SBI_TRADES_CSV = `約定履歴照会
商品指定,すべての商品

約定日,銘柄,銘柄コード,市場,取引,期限,預り,課税,約定数量,約定単価,手数料/諸経費等,税額,受渡日,受渡金額/決済損益
2026/12/11,任天堂,7974,東証,株式現物買,--,特定,--,100,"8,920",0,0,2026/12/15,"892,000"
2026/12/10,ｅＭＡＸＩＳ Ｓｌｉｍ 全世界株式（オール・カントリー）,,,投信金額買付,--,NISA(つ),--,"12,453","26,767",--,--,2026/12/16,"33,333"
2026/12/10,三菱商事,8058,東証,株式現物買,--,NISA(成),--,200,"2,745",0,0,2026/12/14,"549,000"
2026/12/08,三菱UFJフィナンシャル・グループ,8306,東証,株式現物買,--,NISA(成長),--,100,"1,810",0,0,2026/12/10,"181,000"
2026/12/05,トヨタ自動車,7203,東証,株式現物売,--,特定,申告分離,100,"2,960",0,5688,2026/12/09,"290,312"`;

export const SAMPLE_SBI_DIVIDENDS_CSV = `配当金・分配金履歴
照会期間,2026/01/01～2026/12/11

国内株式(現物)
受渡日,口座,商品,銘柄名,数量,受取額(税引後・円)
2026/12/11,NISA（成長投資枠）,株式,三菱商事,200,"10,000"
2026/12/04,特定,株式,任天堂,100,"10,280"

投資信託
受渡日,口座,商品,銘柄名,数量,受取額(税引後・円)
2026/11/28,NISA（成長投資枠）,投資信託,eMAXIS Slim 全世界株式,1000,"1,200"`;

function toHalfWidth(str: string): string {
  return str
    .replace(/[！-～]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(/\u3000/g, " ");
}

function normalizeHeaderToken(str: string): string {
  return toHalfWidth(str)
    .replace(/\s+/g, "")
    .replace(/[()（）]/g, "")
    .toLowerCase();
}

function normalizeTradeIdentity(value: string): string {
  return toHalfWidth(value).replace(/\s+/g, "").toUpperCase();
}

const SBI_KEYWORDS = [
  "銘柄",
  "株式",
  "特定",
  "約定",
  "数量",
  "単価",
  "評価",
  "買付",
  "売却",
  "預り",
];

function scoreDecodedText(text: string): number {
  let score = 0;
  for (const kw of SBI_KEYWORDS) {
    if (text.includes(kw)) score += 2;
  }
  const replacementCount = (text.match(/\uFFFD/g) ?? []).length;
  score -= replacementCount * 5;
  return score;
}

export async function decodeCsvFile(
  file: File,
): Promise<{ text: string; encoding: string }> {
  const buffer = await file.arrayBuffer();
  return decodeCsvBytes(new Uint8Array(buffer));
}

export function decodeCsvBytes(bytes: Uint8Array): {
  text: string;
  encoding: string;
} {
  // Check UTF-8 BOM
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return {
      text: new TextDecoder("utf-8").decode(bytes.subarray(3)),
      encoding: "UTF-8 (BOM)",
    };
  }

  let utf8Text: string | null = null;
  try {
    utf8Text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    utf8Text = null;
  }

  let sjisText: string | null = null;
  try {
    sjisText = new TextDecoder("shift-jis").decode(bytes);
  } catch {
    sjisText = null;
  }

  if (utf8Text !== null && sjisText !== null) {
    // Prefer UTF-8 unless Shift_JIS clearly recognizes SBI Japanese keywords while UTF-8 does not
    const utf8Score = scoreDecodedText(utf8Text);
    const sjisScore = scoreDecodedText(sjisText);
    if (sjisScore > utf8Score) {
      return { text: sjisText, encoding: "Shift_JIS" };
    }
    return { text: utf8Text, encoding: "UTF-8" };
  }

  if (utf8Text !== null) {
    return { text: utf8Text, encoding: "UTF-8" };
  }
  if (sjisText !== null) {
    return { text: sjisText, encoding: "Shift_JIS" };
  }

  return {
    text: new TextDecoder("utf-8").decode(bytes),
    encoding: "UTF-8",
  };
}

export function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];

    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows;
}

function parseNumber(value: string | undefined): number | null {
  if (!value) return null;
  const cleaned = toHalfWidth(value)
    .replace(/[¥￥$,円株口\s]/g, "")
    .replace(/,/g, "")
    .replace(/[−ー―]/g, "-");
  if (!cleaned || /^-+$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeDate(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = toHalfWidth(value)
    .trim()
    .replace(/[./年]/g, "-")
    .replace(/月/g, "-")
    .replace(/日/g, "");

  // YYYY-MM-DD
  const full = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (full) {
    const [, year, month, day] = full;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  // YY-MM-DD (SBI foreign stocks often use YY/MM/DD)
  const short = cleaned.match(/^(\d{2})-(\d{1,2})-(\d{1,2})/);
  if (short) {
    const [, yy, month, day] = short;
    const year = Number(yy) >= 70 ? `19${yy}` : `20${yy}`;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  return null;
}

function normalizeAccountType(raw: string | undefined): AccountType {
  const s = toHalfWidth(raw ?? "").toUpperCase();
  if (
    s.includes("旧つみたて") ||
    s.includes("旧積立") ||
    s.includes("旧NISA")
  ) {
    return "NISA_LEGACY";
  }
  if (
    s.includes("つみたて") ||
    s.includes("積立") ||
    s.includes("TSUMITATE") ||
    s.includes("(つ)")
  ) {
    return "NISA_TSUMITATE";
  }
  if (
    s.includes("NISA") ||
    s.includes("成長") ||
    s.includes("(成)") ||
    s.includes("非課税")
  ) {
    return "NISA_GROWTH";
  }
  if (s.includes("一般") || s.includes("GENERAL")) {
    return "GENERAL";
  }
  return "SPECIFIC";
}

function isJpStockCode(code: string): boolean {
  // Traditional 4-digit JP codes (e.g. 7203) AND post-2024 TSE alphanumeric codes (e.g. 141A, 215A, 285A)
  return /^[0-9][0-9A-Z]{3}$/.test(code);
}

function findJpStockCode(value: string): string | null {
  const normalized = toHalfWidth(value).toUpperCase();
  const match = normalized.match(/(?:^|[^0-9A-Z])([0-9][0-9A-Z]{3})(?=$|[^0-9A-Z])/);
  return match && isJpStockCode(match[1]) ? match[1] : null;
}

function stripJpStockCode(value: string): string {
  return toHalfWidth(value)
    .replace(/(?<![0-9A-Z])[0-9][0-9A-Z]{3}(?![0-9A-Z])/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[\s:/()-]+|[\s:/()-]+$/g, "");
}

function detectMarketAndCurrency(
  symbol: string,
  marketRaw: string | undefined,
  currencyRaw: string | undefined,
  sectionMarket?: Market,
): { market: Market; currency: Currency } {
  const cleanSymbol = toHalfWidth(symbol).trim().toUpperCase();
  const cur = toHalfWidth(currencyRaw ?? "").toUpperCase();
  const mkt = toHalfWidth(marketRaw ?? "").toUpperCase();
  const isUsMarket =
    mkt.includes("NASDAQ") ||
    mkt.includes("NYSE") ||
    mkt.includes("AMEX") ||
    mkt.includes("US") ||
    mkt.includes("米国") ||
    sectionMarket === "US";

  if (isJpStockCode(cleanSymbol)) {
    return { market: "JP", currency: "JPY" };
  }

  if (cur.includes("USD") || cur.includes("ドル") || cur.includes("米ドル")) {
    return { market: "US", currency: "USD" };
  }

  if (cur.includes("JPY") || cur.includes("円")) {
    return {
      market: isUsMarket
        ? "US"
        : sectionMarket === "FUND"
          ? "FUND"
          : "JP",
      currency: "JPY",
    };
  }

  if (
    isUsMarket ||
    /^[A-Z]{1,5}(\.[A-Z])?$/.test(cleanSymbol)
  ) {
    return { market: "US", currency: "USD" };
  }

  return { market: "JP", currency: "JPY" };
}

function extractSymbolAndName(
  primaryCell: string | undefined,
  separateNameCell?: string,
): { symbol: string; name: string } {
  const rawPrimary = (primaryCell ?? "").trim();
  const rawName = (separateNameCell ?? "").trim();
  const halfPrimary = toHalfWidth(rawPrimary).trim();

  const primaryJpCode = findJpStockCode(rawPrimary);
  const nameJpCode = findJpStockCode(rawName);
  const jpCode = primaryJpCode ?? nameJpCode;
  if (jpCode) {
    const companyName =
      [rawName, rawPrimary]
        .map(stripJpStockCode)
        .find((candidate) => candidate !== "") ?? jpCode;
    return { symbol: jpCode, name: companyName };
  }

  if (!halfPrimary && rawName) {
    const nameCode = toHalfWidth(rawName).trim().toUpperCase();
    if (isJpStockCode(nameCode)) {
      return { symbol: nameCode, name: rawName };
    }
  }

  // Case 1: Separate name column is provided and primary is clearly a code/ticker
  if (rawName && halfPrimary) {
    const cleanCode = halfPrimary.toUpperCase();
    if (
      isJpStockCode(cleanCode) ||
      /^[A-Z]{1,5}(\.[A-Z])?$/.test(cleanCode)
    ) {
      return { symbol: cleanCode, name: rawName };
    }
  }

  // Case 2: Combined "7203 トヨタ自動車" or "141A トライアルホールディングス"
  const jpPrefix = halfPrimary.match(/^([0-9][0-9A-Za-z]{3})[\s:/-]+(.+)$/);
  if (jpPrefix) {
    const code = jpPrefix[1].toUpperCase();
    const extractedName = rawPrimary
      .replace(/^[０-９0-9][０-９0-9Ａ-ＺA-Zａ-ｚa-z]{3}[\s　:/-]+/, "")
      .trim();
    return { symbol: code, name: rawName || extractedName || code };
  }

  // Case 3: Combined "トヨタ自動車 (7203)" or "トヨタ自動車(7203)"
  const jpParen = halfPrimary.match(/^(.+?)\s*\(([0-9][0-9A-Za-z]{3})\)\s*$/);
  if (jpParen) {
    const code = jpParen[2].toUpperCase();
    const extractedName = rawPrimary
      .replace(/\s*[（(][０-９0-9][０-９0-9Ａ-ＺA-Zａ-ｚa-z]{3}[）)]\s*$/, "")
      .trim();
    return { symbol: code, name: rawName || extractedName || code };
  }

  // Case 4: Combined "ＪＰＭＣ 3276" or "トヨタ自動車 7203"
  const jpSuffix = halfPrimary.match(
    /^(.+?)[\s:/-]+([0-9][0-9A-Za-z]{3})$/,
  );
  if (jpSuffix && isJpStockCode(jpSuffix[2].toUpperCase())) {
    const code = jpSuffix[2].toUpperCase();
    return { symbol: code, name: rawName || jpSuffix[1].trim() || code };
  }

  // Case 5: Combined US format "AAPL Apple Inc." or "アップル / AAPL" or "アップル AAPL"
  const usPrefix = halfPrimary.match(/^([A-Z]{1,5}(?:\.[A-Z])?)[\s/・:]+(.+)$/);
  if (usPrefix) {
    return {
      symbol: usPrefix[1].toUpperCase(),
      name: rawName || usPrefix[2].trim(),
    };
  }

  const usSuffix = halfPrimary.match(
    /^(.+?)[\s/・:]+([A-Z]{1,5}(?:\.[A-Z])?)(?:\s+(?:NASDAQ|NYSE|AMEX|NYSE\s*ARCA))?$/i,
  );
  if (usSuffix && /^[A-Z]{1,5}(\.[A-Z])?$/.test(usSuffix[2])) {
    return {
      symbol: usSuffix[2].toUpperCase(),
      name: rawName || usSuffix[1].trim(),
    };
  }

  // Case 6: Standalone code or ticker
  if (
    isJpStockCode(halfPrimary.toUpperCase()) ||
    /^[A-Z]{1,5}(\.[A-Z])?$/.test(halfPrimary.toUpperCase())
  ) {
    const code = halfPrimary.toUpperCase();
    return { symbol: code, name: rawName || code };
  }

  return { symbol: "", name: rawName || rawPrimary };
}

function normalizeTradeSide(raw: string | undefined): TradeSide | null {
  const s = toHalfWidth(raw ?? "").toUpperCase();
  // Check redemptions (解約/買取/償還) BEFORE checking "買" because "買取" means selling a mutual fund
  if (
    s.includes("売") ||
    s.includes("解約") ||
    s.includes("買取") ||
    s.includes("償還") ||
    s.includes("SELL") ||
    s === "現売" ||
    s === "信売" ||
    s === "返売"
  ) {
    return "SELL";
  }
  if (
    s.includes("買") ||
    s.includes("BUY") ||
    s.includes("定期") ||
    s.includes("再投資") ||
    s === "現買" ||
    s === "信買" ||
    s === "返買"
  ) {
    return "BUY";
  }
  return null;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalizedHeaders = headers.map(normalizeHeaderToken);
  for (const candidate of candidates) {
    const target = normalizeHeaderToken(candidate);
    const exact = normalizedHeaders.findIndex((h) => h === target);
    if (exact !== -1) return exact;
  }
  for (const candidate of candidates) {
    const target = normalizeHeaderToken(candidate);
    const partial = normalizedHeaders.findIndex((h) => h.includes(target));
    if (partial !== -1) return partial;
  }
  return -1;
}

function isSummaryOrTotalRow(cols: string[]): boolean {
  const nonEmpty = cols.filter((c) => c.trim() !== "");
  if (nonEmpty.length === 0) return true;
  const first = toHalfWidth(cols[0] ?? "").trim();
  if (
    first === "合計" ||
    first === "小計" ||
    first === "総合計" ||
    first.endsWith("合計") ||
    first.endsWith("小計") ||
    first.includes("評価額合計") ||
    first.includes("ポートフォリオ合計")
  ) {
    return true;
  }
  return false;
}

type SectionClassification =
  | {
      type: "stock";
      label: string;
      accountType: AccountType;
      market: Market;
    }
  | {
      type: "fund";
      label: string;
      accountType: AccountType;
    }
  | {
      type: "skip";
      label: string;
    }
  | null;

function classifySectionHeaderRow(cols: string[]): SectionClassification {
  const nonEmpty = cols.filter((c) => c.trim() !== "");
  if (nonEmpty.length === 0 || nonEmpty.length > 2) return null;

  const first = nonEmpty[0].trim();
  const half = toHalfWidth(first);

  // Total rows like "株式（特定預り）合計" are NOT section starters
  if (half.endsWith("合計") || half.endsWith("小計") || half === "合計") {
    return null;
  }

  // Mutual fund sections (e.g. "投資信託（金額/NISA預り（成長投資枠））", "投資信託（金額/旧つみたてNISA預り）")
  if (half.includes("投資信託")) {
    return {
      type: "fund",
      label: first,
      accountType: normalizeAccountType(half),
    };
  }

  // Other unsupported asset classes in SBI SaveFile_*.csv
  const unsupportedKeywords = [
    "債券",
    "外貨建MMF",
    "MMF",
    "金・プラチナ",
    "金/プラチナ",
    "先物",
    "オプション",
    "FX",
    "SBIラップ",
    "ラップ",
    "預り金",
    "現金残高",
    "MRF",
  ];
  for (const kw of unsupportedKeywords) {
    if (half.includes(kw)) {
      return { type: "skip", label: first };
    }
  }

  // Margin/credit stock section (not spot holdings)
  if (half.includes("株式") && half.includes("信用")) {
    return { type: "skip", label: first };
  }

  // Spot stock sections (e.g. "株式（特定預り）", "株式（NISA預り（成長投資枠））", "米国株式（特定預り）")
  if (
    half.includes("株式") &&
    (half.includes("預り") ||
      half.includes("特定") ||
      half.includes("NISA") ||
      half.includes("一般") ||
      half.includes("現物") ||
      half.includes("米国") ||
      half.includes("国内"))
  ) {
    const market: Market =
      half.includes("米国") || half.includes("外国") ? "US" : "JP";
    return {
      type: "stock",
      label: first,
      accountType: normalizeAccountType(half),
      market,
    };
  }

  return null;
}

interface HoldingsHeaderIndices {
  symbolIdx: number;
  nameIdx: number;
  marketIdx: number;
  accountIdx: number;
  currencyIdx: number;
  qtyIdx: number;
  avgCostIdx: number;
  costTotalIdx: number;
  currentIdx: number;
  evalTotalIdx: number;
}

interface FundHeaderIndices {
  nameIdx: number;
  qtyIdx: number;
  avgCostIdx: number;
  currentIdx: number;
  costTotalIdx: number;
  evalTotalIdx: number;
  accountIdx: number;
  dividendIdx: number;
}

function detectFundHeaderRow(cols: string[]): FundHeaderIndices | null {
  if (cols.filter((c) => c.trim() !== "").length < 3) return null;

  const nameIdx = findColumnIndex(cols, ["ファンド名", "ファンド"]);
  const currentIdx = findColumnIndex(cols, ["基準価額", "現在値", "評価単価"]);
  const qtyIdx = findColumnIndex(cols, ["保有口数", "数量", "口数"]);
  const avgCostIdx = findColumnIndex(cols, [
    "取得単価",
    "平均取得単価",
    "平均取得価額",
    "参考単価",
  ]);

  if (nameIdx === -1) return null;
  if (qtyIdx === -1 || (avgCostIdx === -1 && currentIdx === -1)) return null;

  return {
    nameIdx,
    qtyIdx,
    avgCostIdx,
    currentIdx,
    costTotalIdx: findColumnIndex(cols, ["取得金額", "取得総額"]),
    evalTotalIdx: findColumnIndex(cols, ["評価額", "時価評価額"]),
    accountIdx: findColumnIndex(cols, ["預り区分", "預り", "口座区分", "口座"]),
    dividendIdx: findColumnIndex(cols, ["分配金受取方法", "分配金"]),
  };
}

function detectHoldingsHeaderRow(cols: string[]): HoldingsHeaderIndices | null {
  if (cols.filter((c) => c.trim() !== "").length < 3) return null;
  if (detectFundHeaderRow(cols) !== null) return null;

  const symbolIdx = findColumnIndex(cols, [
    "銘柄コード",
    "ティッカー",
    "銘柄（コード）",
    "銘柄(コード)",
    "銘柄コード/ティッカー",
    "コード",
    "銘柄",
  ]);
  const nameIdx = findColumnIndex(cols, [
    "銘柄名称",
    "銘柄名",
    "銘柄（コード）",
    "銘柄(コード)",
    "銘柄",
  ]);
  const qtyIdx = findColumnIndex(cols, [
    "保有株数",
    "保有数量",
    "数量",
    "株数",
    "残高数量",
  ]);
  const avgCostIdx = findColumnIndex(cols, [
    "平均取得単価",
    "取得単価",
    "平均取得価額",
    "参考単価",
  ]);
  const currentIdx = findColumnIndex(cols, [
    "現在値",
    "現在株価",
    "評価単価",
    "終値",
  ]);

  if (symbolIdx === -1 || qtyIdx === -1) return null;
  if (avgCostIdx === -1 && currentIdx === -1) return null;

  return {
    symbolIdx,
    nameIdx: nameIdx === symbolIdx ? -1 : nameIdx,
    marketIdx: findColumnIndex(cols, ["市場"]),
    accountIdx: findColumnIndex(cols, ["預り区分", "預り", "口座区分", "口座"]),
    currencyIdx: findColumnIndex(cols, ["通貨"]),
    qtyIdx,
    avgCostIdx,
    costTotalIdx: findColumnIndex(cols, ["取得金額", "取得総額"]),
    currentIdx,
    evalTotalIdx: findColumnIndex(cols, ["評価額", "時価評価額"]),
  };
}

function hashFundName(name: string): string {
  let hash = 5381;
  for (let i = 0; i < name.length; i += 1) {
    hash = ((hash << 5) + hash + name.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

function detectFundPriceUnit(
  quantity: number,
  currentPrice: number,
  avgCost: number,
  evalTotal: number | null,
  costTotal: number | null,
): number {
  if (evalTotal !== null && evalTotal > 0 && currentPrice > 0 && quantity > 0) {
    const errPer10k = Math.abs((quantity * currentPrice) / 10000 - evalTotal);
    const errPer1 = Math.abs(quantity * currentPrice - evalTotal);
    if (errPer1 < errPer10k && errPer1 / evalTotal < 0.1) {
      return 1;
    }
    return 10000;
  }
  if (costTotal !== null && costTotal > 0 && avgCost > 0 && quantity > 0) {
    const errPer10k = Math.abs((quantity * avgCost) / 10000 - costTotal);
    const errPer1 = Math.abs(quantity * avgCost - costTotal);
    if (errPer1 < errPer10k && errPer1 / costTotal < 0.1) {
      return 1;
    }
    return 10000;
  }
  return 10000;
}

function aggregateHoldingsRows(
  rows: ParsedCsvRow<Holding>[],
): { rows: ParsedCsvRow<Holding>[]; aggregatedCount: number } {
  const validByKey = new Map<
    string,
    { firstIndex: number; row: ParsedCsvRow<Holding>; mergedRows: number }
  >();
  const output: ParsedCsvRow<Holding>[] = [];
  let aggregatedCount = 0;

  for (const row of rows) {
    if (row.status !== "valid" || !row.data) {
      output.push(row);
      continue;
    }

    const key = getHoldingKey(row.data);
    const existing = validByKey.get(key);
    if (!existing) {
      const idx = output.length;
      const cloned: ParsedCsvRow<Holding> = {
        ...row,
        data: { ...row.data },
      };
      output.push(cloned);
      validByKey.set(key, { firstIndex: idx, row: cloned, mergedRows: 1 });
    } else {
      const prev = existing.row.data!;
      const curr = row.data;
      const totalQty = prev.quantity + curr.quantity;
      const weightedAvgCost =
        totalQty > 0
          ? (prev.avgCost * prev.quantity + curr.avgCost * curr.quantity) /
            totalQty
          : prev.avgCost;

      prev.quantity = Number(totalQty.toFixed(6));
      prev.avgCost =
        prev.currency === "USD"
          ? Number(weightedAvgCost.toFixed(4))
          : Number(weightedAvgCost.toFixed(2));
      prev.currentPrice = curr.currentPrice || prev.currentPrice;
      existing.mergedRows += 1;
      existing.row.note = `同一銘柄・同一口座の${existing.mergedRows}行を加重平均で合算`;
      aggregatedCount += 1;
    }
  }

  return { rows: output, aggregatedCount };
}

export function parseSbiHoldingsCsv(
  text: string,
  encoding: string,
  fileName: string,
): ParsedCsvResult<Holding> {
  const matrix = parseCsvMatrix(text);
  const rawMatrixPreview = matrix
    .filter((r) => r.some((c) => c !== ""))
    .slice(0, 15);
  const today = new Date().toISOString().slice(0, 10);

  let mode: "none" | "stock" | "fund" | "skip" = "none";
  let sectionAccountType: AccountType | null = null;
  let sectionMarket: Market | undefined = undefined;
  let activeStockHeaders: HoldingsHeaderIndices | null = null;
  let activeFundHeaders: FundHeaderIndices | null = null;
  let foundMultiSection = false;
  let foundAnyHeader = false;

  const skippedSections = new Set<string>();
  const warnings = new Set<string>();
  let skippedSummaryRows = 0;
  const rawParsedRows: ParsedCsvRow<Holding>[] = [];

  for (let i = 0; i < matrix.length; i += 1) {
    const cols = matrix[i];
    if (cols.every((c) => c === "")) {
      continue;
    }

    // 1. Check section headers (SBI SaveFile_*.csv)
    const section = classifySectionHeaderRow(cols);
    if (section) {
      activeStockHeaders = null;
      activeFundHeaders = null;
      if (section.type === "skip") {
        mode = "skip";
        skippedSections.add(section.label);
      } else if (section.type === "fund") {
        mode = "fund";
        sectionAccountType = section.accountType;
        sectionMarket = "FUND";
        foundMultiSection = true;
      } else {
        mode = "stock";
        sectionAccountType = section.accountType;
        sectionMarket = section.market;
        foundMultiSection = true;
      }
      continue;
    }

    // 2. Skip rows inside unsupported sections (e.g. 信用, 債券)
    if (mode === "skip") {
      continue;
    }

    // 3. Check mutual fund table header row
    const detectedFundHeader = detectFundHeaderRow(cols);
    if (detectedFundHeader) {
      activeFundHeaders = detectedFundHeader;
      activeStockHeaders = null;
      foundAnyHeader = true;
      mode = "fund";
      continue;
    }

    // 4. Check stock table header row
    const detectedStockHeader = detectHoldingsHeaderRow(cols);
    if (detectedStockHeader) {
      activeStockHeaders = detectedStockHeader;
      activeFundHeaders = null;
      foundAnyHeader = true;
      if (mode === "none" || mode === "fund") {
        mode = "stock";
      }
      continue;
    }

    // 5. Summary / total rows end the current table (SBI places pre-section "◯◯合計" + "評価額合計" blocks between tables)
    if (isSummaryOrTotalRow(cols)) {
      if (activeStockHeaders || activeFundHeaders) {
        skippedSummaryRows += 1;
        activeStockHeaders = null;
        activeFundHeaders = null;
      }
      continue;
    }

    const rowNumber = i + 1;

    // 6a. Parse Mutual Fund data row
    if (activeFundHeaders) {
      const fundName = (cols[activeFundHeaders.nameIdx] ?? "").trim();
      const quantity = parseNumber(cols[activeFundHeaders.qtyIdx]);
      let avgCost =
        activeFundHeaders.avgCostIdx !== -1
          ? parseNumber(cols[activeFundHeaders.avgCostIdx])
          : null;
      let currentPrice =
        activeFundHeaders.currentIdx !== -1
          ? parseNumber(cols[activeFundHeaders.currentIdx])
          : null;
      const costTotal =
        activeFundHeaders.costTotalIdx !== -1
          ? parseNumber(cols[activeFundHeaders.costTotalIdx])
          : null;
      const evalTotal =
        activeFundHeaders.evalTotalIdx !== -1
          ? parseNumber(cols[activeFundHeaders.evalTotalIdx])
          : null;
      const dividendMethod =
        activeFundHeaders.dividendIdx !== -1
          ? (cols[activeFundHeaders.dividendIdx] ?? "").trim() || undefined
          : undefined;

      if (!fundName || quantity === null || quantity <= 0) {
        rawParsedRows.push({
          rowNumber,
          status: "error",
          reason: "ファンド名または保有口数を読み取れませんでした",
          rawSummary: fundName || cols.slice(0, 3).join(" / "),
        });
        continue;
      }

      let note: string | undefined;
      const priceUnit = detectFundPriceUnit(
        quantity,
        currentPrice ?? 0,
        avgCost ?? 0,
        evalTotal,
        costTotal,
      );

      if (avgCost === null) {
        if (costTotal !== null && quantity > 0) {
          avgCost = (costTotal * priceUnit) / quantity;
        } else {
          avgCost = 0;
          note = "取得単価が「--」のため 0 として取り込みます";
          warnings.add(
            "取得単価が「--」の銘柄があります（参考値 0 として読み込み）",
          );
        }
      }

      if (currentPrice === null) {
        if (evalTotal !== null && quantity > 0) {
          currentPrice = (evalTotal * priceUnit) / quantity;
        } else {
          currentPrice = avgCost;
          note = note ?? "基準価額が「--」のため取得単価で補完しました";
          warnings.add(
            "基準価額・現在値が「--」の銘柄があります（取得単価で補完して表示）",
          );
        }
      }

      const accountType: AccountType =
        activeFundHeaders.accountIdx !== -1 && cols[activeFundHeaders.accountIdx]
          ? normalizeAccountType(cols[activeFundHeaders.accountIdx])
          : (sectionAccountType ?? "SPECIFIC");

      const holding: Holding = {
        id: `h-fund-${hashFundName(fundName)}-${accountType.toLowerCase()}`,
        symbol: "投信",
        name: fundName,
        market: "FUND",
        currency: "JPY",
        accountType,
        quantity,
        avgCost,
        currentPrice,
        priceUnit,
        dividendMethod,
        updatedAt: today,
      };

      rawParsedRows.push({
        rowNumber,
        status: "valid",
        note,
        data: holding,
        rawSummary: fundName,
      });
      continue;
    }

    // 6b. Parse Stock data row
    if (!activeStockHeaders) {
      continue;
    }

    const primaryCell = cols[activeStockHeaders.symbolIdx];
    const nameCell =
      activeStockHeaders.nameIdx !== -1
        ? cols[activeStockHeaders.nameIdx]
        : undefined;
    const { symbol, name } = extractSymbolAndName(primaryCell, nameCell);
    const quantity = parseNumber(cols[activeStockHeaders.qtyIdx]);
    let avgCost =
      activeStockHeaders.avgCostIdx !== -1
        ? parseNumber(cols[activeStockHeaders.avgCostIdx])
        : null;
    let currentPrice =
      activeStockHeaders.currentIdx !== -1
        ? parseNumber(cols[activeStockHeaders.currentIdx])
        : null;

    const rawSummary = `${primaryCell ?? ""} / ${nameCell ?? ""}`.replace(
      /\s*\/\s*$/,
      "",
    );

    if (!symbol || quantity === null || quantity <= 0) {
      rawParsedRows.push({
        rowNumber,
        status: "error",
        reason: "銘柄コードまたは保有数量を読み取れませんでした",
        rawSummary: rawSummary || cols.slice(0, 3).join(" / "),
      });
      continue;
    }

    let note: string | undefined;

    if (avgCost === null) {
      const costTotal =
        activeStockHeaders.costTotalIdx !== -1
          ? parseNumber(cols[activeStockHeaders.costTotalIdx])
          : null;
      if (costTotal !== null && quantity > 0) {
        avgCost = costTotal / quantity;
      } else {
        avgCost = 0;
        note = "取得単価が「--」のため 0 として取り込みます";
        warnings.add(
          "取得単価が「--」の銘柄があります（参考値 0 として読み込み）",
        );
      }
    }

    if (currentPrice === null) {
      const evalTotal =
        activeStockHeaders.evalTotalIdx !== -1
          ? parseNumber(cols[activeStockHeaders.evalTotalIdx])
          : null;
      if (evalTotal !== null && quantity > 0) {
        currentPrice = evalTotal / quantity;
      } else {
        currentPrice = avgCost;
        note = note ?? "現在値が「--」のため取得単価で補完しました";
        warnings.add(
          "現在値が「--」の銘柄があります（取得単価で補完して表示）",
        );
      }
    }

    const accountType: AccountType =
      activeStockHeaders.accountIdx !== -1 && cols[activeStockHeaders.accountIdx]
        ? normalizeAccountType(cols[activeStockHeaders.accountIdx])
        : (sectionAccountType ?? "SPECIFIC");

    const { market, currency } = detectMarketAndCurrency(
      symbol,
      activeStockHeaders.marketIdx !== -1
        ? cols[activeStockHeaders.marketIdx]
        : undefined,
      activeStockHeaders.currencyIdx !== -1
        ? cols[activeStockHeaders.currencyIdx]
        : undefined,
      sectionMarket === "US" ? "US" : "JP",
    );

    const holding: Holding = {
      id: `h-${symbol.toLowerCase()}-${accountType.toLowerCase()}`,
      symbol,
      name: name || symbol,
      market,
      currency,
      accountType,
      quantity,
      avgCost,
      currentPrice,
      priceUnit: 1,
      updatedAt: today,
    };

    rawParsedRows.push({
      rowNumber,
      status: "valid",
      note,
      data: holding,
      rawSummary: `${symbol} ${name}`,
    });
  }

  if (!foundAnyHeader) {
    return {
      kind: "SBI_HOLDINGS",
      encoding,
      detectedFormat: "ヘッダー行を自動検出できませんでした",
      rows: [
        {
          rowNumber: 1,
          status: "error",
          reason:
            "「銘柄（コード）」「銘柄コード」「数量」「取得単価」などの列が見つかりません。下の「列マッピングを手動調整」から列を指定して読み込むこともできます。",
          rawSummary: fileName,
        },
      ],
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
      skippedSections: Array.from(skippedSections),
      skippedSummaryRows,
      rawMatrixPreview,
    };
  }

  const { rows: aggregatedRows, aggregatedCount } =
    aggregateHoldingsRows(rawParsedRows);

  return {
    kind: "SBI_HOLDINGS",
    encoding,
    detectedFormat: foundMultiSection
      ? "SBI証券 ポートフォリオCSV（複数預りセクション形式 / SaveFile）"
      : "SBI証券 保有証券CSV（一覧テーブル形式）",
    rows: aggregatedRows,
    validCount: aggregatedRows.filter((r) => r.status === "valid").length,
    duplicateCount: 0,
    errorCount: aggregatedRows.filter((r) => r.status === "error").length,
    skippedSections: Array.from(skippedSections),
    skippedSummaryRows,
    aggregatedCount,
    warnings: Array.from(warnings),
    rawMatrixPreview,
  };
}

export function parseHoldingsWithManualMapping(
  text: string,
  encoding: string,
  mapping: HoldingsColumnMapping,
): ParsedCsvResult<Holding> {
  const matrix = parseCsvMatrix(text);
  const rawMatrixPreview = matrix
    .filter((r) => r.some((c) => c !== ""))
    .slice(0, 15);
  const today = new Date().toISOString().slice(0, 10);
  const rawParsedRows: ParsedCsvRow<Holding>[] = [];
  let skippedSummaryRows = 0;

  for (let i = mapping.headerRowIndex + 1; i < matrix.length; i += 1) {
    const cols = matrix[i];
    if (cols.every((c) => c === "")) continue;
    if (isSummaryOrTotalRow(cols)) {
      skippedSummaryRows += 1;
      continue;
    }

    const rowNumber = i + 1;
    const primaryCell = cols[mapping.symbolCol];
    const nameCell =
      mapping.nameCol >= 0 ? cols[mapping.nameCol] : undefined;
    const { symbol, name } = extractSymbolAndName(primaryCell, nameCell);
    const quantity = parseNumber(cols[mapping.quantityCol]);
    const avgCost = parseNumber(cols[mapping.avgCostCol]);
    const currentPrice =
      mapping.currentPriceCol >= 0
        ? (parseNumber(cols[mapping.currentPriceCol]) ?? avgCost)
        : avgCost;

    if (!symbol || quantity === null || quantity <= 0 || avgCost === null) {
      rawParsedRows.push({
        rowNumber,
        status: "error",
        reason: "指定された列から銘柄・数量・取得単価を読み取れませんでした",
        rawSummary: cols.slice(0, 4).join(" / "),
      });
      continue;
    }

    const accountType =
      mapping.accountCol >= 0
        ? normalizeAccountType(cols[mapping.accountCol])
        : "SPECIFIC";
    const { market, currency } = detectMarketAndCurrency(
      symbol,
      mapping.marketCol >= 0 ? cols[mapping.marketCol] : undefined,
      mapping.currencyCol >= 0 ? cols[mapping.currencyCol] : undefined,
    );

    rawParsedRows.push({
      rowNumber,
      status: "valid",
      data: {
        id: `h-${symbol.toLowerCase()}-${accountType.toLowerCase()}`,
        symbol,
        name: name || symbol,
        market,
        currency,
        accountType,
        quantity,
        avgCost,
        currentPrice: currentPrice ?? avgCost,
        updatedAt: today,
      },
      rawSummary: `${symbol} ${name}`,
    });
  }

  const { rows: aggregatedRows, aggregatedCount } =
    aggregateHoldingsRows(rawParsedRows);

  return {
    kind: "SBI_HOLDINGS",
    encoding,
    detectedFormat: "手動列マッピング（保有証券CSV）",
    rows: aggregatedRows,
    validCount: aggregatedRows.filter((r) => r.status === "valid").length,
    duplicateCount: 0,
    errorCount: aggregatedRows.filter((r) => r.status === "error").length,
    skippedSummaryRows,
    aggregatedCount,
    rawMatrixPreview,
  };
}

export function getTradeDuplicateKey(
  t: Pick<
    Trade,
    | "tradeDate"
    | "symbol"
    | "name"
    | "market"
    | "side"
    | "quantity"
    | "price"
    | "accountType"
  >,
): string {
  const identity =
    t.market === "FUND" || t.symbol === "投信"
      ? `FUND:${t.name.trim()}`
      : t.symbol.toUpperCase();
  return [
    t.tradeDate,
    identity,
    t.side,
    t.quantity,
    t.price,
    t.accountType,
  ].join("|");
}

export function parseSbiTradesCsv(
  text: string,
  encoding: string,
  fileName: string,
  existingTrades: Trade[],
  usdJpyRate = DEFAULT_USD_JPY_RATE,
): ParsedCsvResult<Trade> {
  const matrix = parseCsvMatrix(text);
  const rawMatrixPreview = matrix
    .filter((r) => r.some((c) => c !== ""))
    .slice(0, 15);
  const existingKeys = new Set(existingTrades.map(getTradeDuplicateKey));
  const seenInFile = new Set<string>();

  const headerIndex = matrix.findIndex(
    (cols) =>
      cols.some((c) => c.includes("約定日")) &&
      cols.some(
        (c) =>
          c.includes("銘柄") ||
          c.includes("ファンド名") ||
          c.includes("証券コード") ||
          c.includes("ティッカー"),
      ),
  );

  if (headerIndex === -1) {
    return {
      kind: "SBI_TRADES",
      encoding,
      detectedFormat: "ヘッダー行を検出できませんでした",
      rows: [
        {
          rowNumber: 1,
          status: "error",
          reason:
            "「約定日（または国内約定日）」「銘柄」を含むヘッダー行が見つかりません。SBI証券の約定履歴CSVを選択してください。",
          rawSummary: fileName,
        },
      ],
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
      rawMatrixPreview,
    };
  }

  const headers = matrix[headerIndex];
  const isForeignFormat = headers.some((h) => h.includes("国内約定日"));
  const idxDate = findColumnIndex(headers, ["国内約定日", "約定日"]);
  const idxSettlementDate = findColumnIndex(headers, ["国内受渡日", "受渡日"]);
  const idxSymbol = findColumnIndex(headers, [
    "銘柄コード",
    "証券コード",
    "ティッカー",
    "コード",
    "銘柄名",
    "銘柄",
    "ファンド名",
  ]);
  const idxName = findColumnIndex(headers, [
    "銘柄名称",
    "銘柄名",
    "銘柄",
    "ファンド名",
  ]);
  const idxMarket = findColumnIndex(headers, ["市場"]);
  const idxSide = findColumnIndex(headers, ["取引", "売買区分", "売買"]);
  const idxAccount = findColumnIndex(headers, [
    "預り区分",
    "預り",
    "口座区分",
    "口座",
  ]);
  const idxQty = findColumnIndex(headers, ["約定数量", "数量", "株数", "口数"]);
  const idxPrice = findColumnIndex(headers, [
    "約定単価",
    "解約額単価",
    "単価",
    "基準価額",
  ]);
  const idxFee = findColumnIndex(headers, ["手数料/諸経費等", "手数料"]);
  const idxTax = findColumnIndex(headers, ["税額", "税金"]);
  const idxSettlement = findColumnIndex(headers, [
    "受渡金額/決済損益",
    "受渡金額",
    "売却/決済額",
    "売却決済額",
    "決済額",
    "売却額",
  ]);
  const idxRealizedPnl = findColumnIndex(headers, [
    "実現損益税引前円",
    "実現損益",
  ]);
  const idxCurrency = findColumnIndex(headers, ["通貨"]);
  const idxFx = findColumnIndex(headers, ["為替レート", "為替"]);
  const isRealizedPnlFormat = idxRealizedPnl !== -1;
  const isRealizedPnlFundFormat =
    isRealizedPnlFormat &&
    headers.some((header) => normalizeHeaderToken(header).includes("ファンド名"));

  const parsedRows: ParsedCsvRow<Trade>[] = [];

  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const cols = matrix[i];
    if (cols.every((c) => c === "")) continue;
    if (isSummaryOrTotalRow(cols)) continue;

    const rowNumber = i + 1;
    const tradeDate = normalizeDate(cols[idxDate]);
    const primaryCell = cols[idxSymbol];
    const nameCell =
      idxName !== -1 && idxName !== idxSymbol ? cols[idxName] : undefined;
    const sideRaw = cols[idxSide] ?? "";
    const marketRaw = idxMarket !== -1 ? (cols[idxMarket] ?? "").trim() : "";

    const isMutualFundTrade =
      !isRealizedPnlFormat &&
      (sideRaw.includes("投信") ||
        sideRaw.includes("ファンド") ||
        (!primaryCell?.trim() && !marketRaw && Boolean(nameCell?.trim())));

    const extracted =
      isRealizedPnlFundFormat || isMutualFundTrade
        ? {
          symbol: "投信",
          name: (nameCell ?? primaryCell ?? "").trim(),
        }
        : extractSymbolAndName(primaryCell, nameCell);

    const { symbol, name } = extracted;
    const side = normalizeTradeSide(sideRaw);
    const quantity = parseNumber(cols[idxQty]);
    const price = parseNumber(cols[idxPrice]);
    const rawSettlement =
      idxSettlement !== -1 ? parseNumber(cols[idxSettlement]) : null;

    const rawSummary = `${cols[idxDate] ?? ""} / ${symbol === "投信" ? name : symbol || name || "不明"} / ${sideRaw}`;

    if (isRealizedPnlFormat) {
      const realizedPnlJpy = parseNumber(cols[idxRealizedPnl]);
      if (
        !tradeDate ||
        !name ||
        side !== "SELL" ||
        quantity === null ||
        quantity <= 0 ||
        price === null ||
        price < 0 ||
        realizedPnlJpy === null
      ) {
        parsedRows.push({
          rowNumber,
          status: "error",
          reason: "必須項目（約定日・銘柄名・売却・数量・単価・実現損益）の形式が不正です",
          rawSummary,
        });
        continue;
      }

      const accountType = normalizeAccountType(
        idxAccount !== -1 ? cols[idxAccount] : undefined,
      );
      const normalizedName = normalizeTradeIdentity(name);
      const normalizedCode =
        symbol && symbol !== "投信"
          ? normalizeTradeIdentity(symbol)
          : "";
      const settlementAmountJpy =
        rawSettlement === null ? null : Math.abs(Math.round(rawSettlement));
      const expectedMarket = isRealizedPnlFundFormat ? "FUND" : "JP";
      const candidates = existingTrades.filter((trade) => {
        const tradeName = normalizeTradeIdentity(trade.name);
        const tradeCode = normalizeTradeIdentity(trade.symbol);
        const nameMatches =
          tradeName === normalizedName ||
          tradeName.includes(normalizedName) ||
          normalizedName.includes(tradeName);
        const codeMatches =
          isJpStockCode(normalizedCode) && tradeCode === normalizedCode;
        return (
          trade.tradeDate === tradeDate &&
          trade.side === "SELL" &&
          trade.market === expectedMarket &&
          trade.accountType === accountType &&
          trade.quantity === quantity &&
          (nameMatches || codeMatches)
        );
      });
      const scoredCandidates = candidates.map((trade) => ({
        trade,
        score:
          Number(trade.price === price) +
          Number(
            settlementAmountJpy !== null &&
              trade.settlementAmountJpy === settlementAmountJpy,
          ),
      }));
      const bestScore = Math.max(
        0,
        ...scoredCandidates.map((candidate) => candidate.score),
      );
      const matches =
        bestScore === 0
          ? []
          : scoredCandidates
              .filter((candidate) => candidate.score === bestScore)
              .map((candidate) => candidate.trade);

      const csvMatchDetails = `CSV値: 日付=${tradeDate}, 銘柄名=${name}, 証券コード=${isJpStockCode(normalizedCode) ? normalizedCode : "なし"}, 口座=${accountType}, 数量=${quantity}, 単価=${price}, 決済額=${settlementAmountJpy ?? "不明"}`;
      const diagnosticCandidates = existingTrades
        .filter(
          (trade) =>
            trade.market === expectedMarket && trade.side === "SELL",
        )
        .map((trade) => {
          const tradeName = normalizeTradeIdentity(trade.name);
          const tradeCode = normalizeTradeIdentity(trade.symbol);
          const nameMatches =
            tradeName === normalizedName ||
            tradeName.includes(normalizedName) ||
            normalizedName.includes(tradeName);
          const codeMatches =
            isJpStockCode(normalizedCode) && tradeCode === normalizedCode;
          const dateMatches = trade.tradeDate === tradeDate;
          const identityMatches = nameMatches || codeMatches;
          const accountMatches = trade.accountType === accountType;
          const quantityMatches = trade.quantity === quantity;
          const settlementMatches =
            settlementAmountJpy !== null &&
            trade.settlementAmountJpy === settlementAmountJpy;
          const score =
            Number(dateMatches) * 8 +
            Number(identityMatches) * 8 +
            Number(accountMatches) * 4 +
            Number(quantityMatches) * 4 +
            Number(trade.price === price) * 2 +
            Number(settlementMatches) * 2;
          const differences = [
            !dateMatches ? "日付" : "",
            !identityMatches ? "銘柄名/コード" : "",
            !accountMatches ? "口座" : "",
            !quantityMatches ? "数量" : "",
            trade.price !== price ? "単価" : "",
            settlementAmountJpy !== null && !settlementMatches
              ? "決済額"
              : "",
          ].filter(Boolean);
          return { trade, score, differences, dateMatches, identityMatches };
        })
        .filter((candidate) => candidate.dateMatches || candidate.identityMatches)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      const candidateDetails = diagnosticCandidates
        .map(
          ({ trade, differences }) =>
            `${trade.tradeDate} ${trade.name}(${trade.symbol}) / 口座=${trade.accountType} / 数量=${trade.quantity} / 単価=${trade.price} / 決済額=${trade.settlementAmountJpy} / 不一致=${differences.join("・") || "なし"}`,
        )
        .join(" | ");

      if (matches.length !== 1) {
        parsedRows.push({
          rowNumber,
          status: "error",
          reason:
            matches.length === 0
              ? `一致する既存の売却記録がありません。${csvMatchDetails}。候補: ${candidateDetails || "同じ日付または銘柄名/コードの売却記録なし"}`
              : `一致する既存の売却記録が複数あります。誤更新を避けるためスキップしました。${csvMatchDetails}。候補: ${matches
                  .slice(0, 3)
                  .map(
                    (trade) =>
                      `${trade.tradeDate} ${trade.name}(${trade.symbol}) / 口座=${trade.accountType} / 数量=${trade.quantity} / 単価=${trade.price} / 決済額=${trade.settlementAmountJpy}`,
                  )
                  .join(" | ")}`,
          rawSummary,
        });
        continue;
      }

      const matchedTrade = matches[0];
      parsedRows.push({
        rowNumber,
        status: "valid",
        note:
          matchedTrade.price !== price
            ? `単価に端数差がありますが、決済額が一致する既存記録「${matchedTrade.name}」に実現損益を反映します`
            : `既存の売却記録「${matchedTrade.name}」に実現損益を反映します`,
        data: {
          ...matchedTrade,
          realizedPnlJpy: Math.round(realizedPnlJpy),
        },
        rawSummary,
      });
      continue;
    }

    if (
      !tradeDate ||
      !symbol ||
      !name ||
      !side ||
      quantity === null ||
      quantity <= 0 ||
      price === null ||
      price < 0
    ) {
      parsedRows.push({
        rowNumber,
        status: "error",
        reason:
          "必須項目（約定日・銘柄・売買区分・数量・単価）の形式が不正です",
        rawSummary,
      });
      continue;
    }

    const accountType = normalizeAccountType(
      idxAccount !== -1 ? cols[idxAccount] : undefined,
    );
    const currencyRaw = idxCurrency !== -1 ? cols[idxCurrency] : undefined;
    const { market, currency } = isMutualFundTrade
      ? { market: "FUND" as Market, currency: "JPY" as Currency }
      : detectMarketAndCurrency(
          symbol,
          marketRaw || undefined,
          currencyRaw,
          isForeignFormat ? "US" : undefined,
        );

    const fee = (idxFee !== -1 ? parseNumber(cols[idxFee]) : null) ?? 0;
    const tax = (idxTax !== -1 ? parseNumber(cols[idxTax]) : null) ?? 0;
    const fxRate =
      currency === "USD"
        ? (idxFx !== -1 ? parseNumber(cols[idxFx]) : null) ?? usdJpyRate
        : undefined;

    const isJpySettlement =
      currency === "JPY" ||
      (currencyRaw ?? "").includes("円") ||
      (currencyRaw ?? "").toUpperCase().includes("JPY");

    const unitDivisor = market === "FUND" ? 10000 : 1;
    const computedJpy = Math.round(
      (quantity * price * (fxRate ?? 1)) / unitDivisor +
        (side === "BUY"
          ? (fee + tax) * (fxRate ?? 1)
          : -(fee + tax) * (fxRate ?? 1)),
    );

    let settlementAmountJpy = computedJpy;
    if (rawSettlement !== null) {
      settlementAmountJpy = isJpySettlement
        ? Math.abs(Math.round(rawSettlement))
        : Math.abs(Math.round(rawSettlement * (fxRate ?? usdJpyRate)));
    }

    const trade: Trade = {
      id: `imp-trade-${Date.now()}-${rowNumber}-${market === "FUND" ? hashFundName(name) : symbol}`,
      tradeDate,
      settlementDate:
        idxSettlementDate !== -1
          ? (normalizeDate(cols[idxSettlementDate]) ?? undefined)
          : undefined,
      symbol,
      name: name || symbol,
      market,
      currency,
      accountType,
      side,
      quantity,
      price,
      fee,
      tax,
      fxRate,
      settlementAmountJpy,
      source: `SBI証券 CSV (${fileName})`,
    };

    const dupKey = getTradeDuplicateKey(trade);
    if (existingKeys.has(dupKey) || seenInFile.has(dupKey)) {
      parsedRows.push({
        rowNumber,
        status: "duplicate",
        reason: "既存の売買記録と一致するため重複スキップ候補です",
        data: trade,
        rawSummary,
      });
    } else {
      seenInFile.add(dupKey);
      parsedRows.push({
        rowNumber,
        status: "valid",
        data: trade,
        rawSummary,
      });
    }
  }

  return {
    kind: "SBI_TRADES",
    encoding,
    detectedFormat: isForeignFormat
      ? "SBI証券 外国株式 約定履歴CSV"
      : "SBI証券 約定履歴CSV（株式・投資信託対応）",
    rows: parsedRows,
    validCount: parsedRows.filter((r) => r.status === "valid").length,
    duplicateCount: parsedRows.filter((r) => r.status === "duplicate").length,
    errorCount: parsedRows.filter((r) => r.status === "error").length,
    rawMatrixPreview,
  };
}

const KNOWN_CATEGORY_PATTERNS = [
  /^(特定|一般|NISA|旧NISA|ジュニアNISA|つみたて|成長)/i,
  /(預り|投資枠|口座)$/,
  /^(東証|名証|福証|札証|PTS|SOR|JNX|NASDAQ|NYSE|AMEX|米国|国内)$/i,
  /^(JPY|USD|日本円|米ドル|円貨|外貨)$/i,
  /(買付|売却|現物買|現物売|現買|現売|定期|再投資|受取|申告分離|源泉徴収)/,
];

function maskSingleCell(rawCell: string, isFirstCol: boolean): string {
  const trimmed = rawCell.trim();
  if (!trimmed || /^-+$/.test(toHalfWidth(trimmed))) return trimmed;

  const half = toHalfWidth(trimmed);

  // Preserve date shape only
  if (/^\d{4}[/.-]\d{1,2}[/.-]\d{1,2}/.test(half)) {
    return "YYYY/MM/DD";
  }
  if (/^\d{2}[/.-]\d{1,2}[/.-]\d{1,2}/.test(half)) {
    return "YY/MM/DD";
  }

  // Preserve total/summary labels in first column (masking any digits)
  if (isFirstCol && (half.includes("合計") || half.includes("小計"))) {
    return trimmed.replace(/[0-9０-９]+/g, "X");
  }

  // Preserve categorical labels (account type, market, trade side, currency)
  if (KNOWN_CATEGORY_PATTERNS.some((re) => re.test(half))) {
    return trimmed.replace(/[0-9０-９]+/g, "X");
  }

  // Mask numeric cells while preserving sign, decimal presence, and unit suffix (e.g. 口, 株, 円, %)
  const numMatch = half.match(
    /^([+−-])?([¥￥$])?([\d,]+(?:\.\d+)?)\s*(%|％|口|株|円|USD|JPY)?$/i,
  );
  if (numMatch) {
    const sign = numMatch[1] ? (numMatch[1] === "+" ? "+" : "-") : "";
    const prefix = numMatch[2] ?? "";
    const hasDecimal = numMatch[3].includes(".");
    const unit = numMatch[4] ?? "";
    const dummyVal = hasDecimal ? "12.34" : "1000";
    return `${sign}${prefix}${dummyVal}${unit}`;
  }

  // Combined code + name (e.g. "7203 トヨタ自動車", "141A トライアル...", "AAPL Apple Inc.")
  if (/^[0-9]{4}[\s:/-]+.+$/.test(half)) {
    return "<4桁コード> <名称>";
  }
  if (/^[0-9][0-9A-Za-z]{3}[\s:/-]+.+$/.test(half)) {
    return "<4桁英数コード> <名称>";
  }
  if (/^[0-9A-Za-z]{6,12}[\s:/-]+.+$/.test(half)) {
    return "<英数コード> <名称>";
  }
  if (/^[A-Z]{1,5}(?:\.[A-Z])?[\s/・:]+.+$/.test(half)) {
    return "<ティッカー> <名称>";
  }

  // Standalone code or ticker
  if (/^[0-9]{4}$/.test(half)) return "<4桁コード>";
  if (/^[0-9][0-9A-Za-z]{3}$/.test(half)) return "<4桁英数コード>";
  if (/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(half)) return "<ティッカー>";

  return "<テキスト>";
}

function isDataLikeCell(rawCell: string): boolean {
  const trimmed = rawCell.trim();
  if (!trimmed) return false;
  const half = toHalfWidth(trimmed);
  if (/^\d{2,4}[/.-]\d{1,2}[/.-]\d{1,2}/.test(half)) return true;
  if (
    /^[+−-]?[¥￥$]?[\d,]+(?:\.\d+)?\s*(%|％|口|株|円|USD|JPY)?$/i.test(half)
  ) {
    return true;
  }
  if (/^[0-9]{4}$/.test(half)) return true;
  if (/^[0-9][0-9A-Za-z]{3}$/.test(half)) return true;
  if (/^[0-9A-Za-z]{8}$/.test(half)) return true;
  if (/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(half)) return true;
  if (/^[0-9][0-9A-Za-z]{3}[\s:/-]+.+$/.test(half)) return true;
  return false;
}

function isLikelyHeaderRow(cols: string[]): boolean {
  const nonEmpty = cols.filter((c) => c.trim() !== "");
  if (nonEmpty.length < 3) return false;

  if (nonEmpty.some((col) => isDataLikeCell(col))) {
    return false;
  }

  const headerKeywords = [
    "銘柄",
    "ファンド",
    "コード",
    "ティッカー",
    "数量",
    "口数",
    "株数",
    "取得単価",
    "基準価額",
    "現在値",
    "評価額",
    "買付日",
    "約定日",
    "受渡日",
    "預り",
    "損益",
    "前日比",
    "取引",
  ];
  const dataValuePrefixRe =
    /^(特定|一般|nisa|旧nisa|ジュニアnisa|つみたて|成長|現物買|現物売|売却|買付)/i;
  let hits = 0;
  for (const col of nonEmpty) {
    const norm = normalizeHeaderToken(col);
    if (norm.length > 16 || /\d/.test(norm)) continue;
    if (dataValuePrefixRe.test(norm) && !norm.endsWith("日")) continue;
    if (headerKeywords.some((kw) => norm.includes(normalizeHeaderToken(kw)))) {
      hits += 1;
    }
  }
  return hits >= 2 && hits / nonEmpty.length >= 0.4;
}

export function buildMaskedCsvStructureSummary(params: {
  rawText: string;
  encoding: string;
  detectedFormat: string;
  validCount: number;
  errorCount: number;
  skippedSections?: string[];
}): string {
  const matrix = parseCsvMatrix(params.rawText);
  const lines: string[] = [
    "=== Kabu Log Folio CSV構造診断（個人情報・数値自動マスク済） ===",
    `文字コード: ${params.encoding}`,
    `自動判定: ${params.detectedFormat}`,
    `総行数: ${matrix.length} / 取込対象: ${params.validCount}件 / エラー: ${params.errorCount}件`,
  ];

  if (params.skippedSections && params.skippedSections.length > 0) {
    lines.push(`除外セクション: ${params.skippedSections.join(" / ")}`);
  }

  lines.push("");

  let samplesInCurrentBlock = 0;
  let totalShownInCurrentBlock = false;
  let seenAnyTable = false;
  let preambleShown = 0;

  for (let i = 0; i < matrix.length; i += 1) {
    const cols = matrix[i];
    const nonEmpty = cols.filter((c) => c.trim() !== "");
    if (nonEmpty.length === 0) continue;

    const rowNo = i + 1;

    // 1. Section title row (1-2 non-empty cells that aren't total rows)
    const section = classifySectionHeaderRow(cols);
    if (section) {
      lines.push(`[L${rowNo} セクション] ${section.label.replace(/[0-9０-９]{5,}/g, "<MASKED>")}`);
      samplesInCurrentBlock = 0;
      totalShownInCurrentBlock = false;
      seenAnyTable = true;
      continue;
    }

    // 2. Table header row
    if (isLikelyHeaderRow(cols)) {
      const formatted = cols.map((c, idx) => {
        const trimmed = c.trim();
        if (!trimmed) return c;
        const half = toHalfWidth(trimmed);
        if (half.length <= 20 && !/\d/.test(half) && !isDataLikeCell(c)) {
          return c;
        }
        return maskSingleCell(c, idx === 0);
      });
      lines.push(`[L${rowNo} ヘッダー(${cols.length}列)] ${formatted.join(" | ")}`);
      samplesInCurrentBlock = 0;
      totalShownInCurrentBlock = false;
      seenAnyTable = true;
      continue;
    }

    // 3. Before any section/header: keep up to 4 masked preamble lines (skipping personal info labels)
    if (!seenAnyTable) {
      if (preambleShown < 4) {
        const joined = nonEmpty.join(" | ");
        const safePreamble = /(氏名|お客様|口座番号|部店|ログイン|ID)/i.test(
          joined,
        )
          ? "<個人情報行をマスク>"
          : cols
              .filter((c) => c.trim() !== "")
              .map((c, idx) =>
                idx === 0 && !/[0-9０-９]{4,}/.test(c)
                  ? c
                  : maskSingleCell(c, idx === 0),
              )
              .join(" | ");
        lines.push(`[L${rowNo} 先頭行] ${safePreamble}`);
        preambleShown += 1;
      }
      continue;
    }

    // 4. Total / summary row
    if (isSummaryOrTotalRow(cols)) {
      if (!totalShownInCurrentBlock) {
        const masked = cols.map((c, idx) => maskSingleCell(c, idx === 0));
        lines.push(`[L${rowNo} 合計行] ${masked.join(" | ")}`);
        totalShownInCurrentBlock = true;
      }
      continue;
    }

    // 5. Up to 2 masked sample data rows per block
    if (samplesInCurrentBlock < 2) {
      const masked = cols.map((c, idx) => maskSingleCell(c, idx === 0));
      lines.push(`[L${rowNo} 例${samplesInCurrentBlock + 1}] ${masked.join(" | ")}`);
      samplesInCurrentBlock += 1;
    }
  }

  return lines.join("\n");
}

function buildDividendKey(
  d: Pick<
    DividendRecord,
    "paymentDate" | "symbol" | "name" | "accountType" | "netAmount" | "currency"
  >,
): string {
  const idPart = d.symbol ? d.symbol.toUpperCase() : d.name.trim();
  return [
    d.paymentDate,
    idPart,
    d.accountType,
    d.currency,
    Math.round(d.netAmount * 100),
  ].join("|");
}

export function parseSbiDividendsCsv(
  text: string,
  encoding: string,
  existingDividends: DividendRecord[],
  usdJpyRate: number = DEFAULT_USD_JPY_RATE,
  sourceLabel = "SBI証券 配当金CSV",
): ParsedCsvResult<DividendRecord> {
  const matrix = parseCsvMatrix(text);
  const existingKeys = new Set(existingDividends.map(buildDividendKey));
  const seenKeys = new Set<string>();

  let headerRowIndex = -1;
  let colDate = -1;
  let colProduct = -1;
  let colAccount = -1;
  let colSymbol = -1;
  let colName = -1;
  let colCurrency = -1;
  let colQty = -1;
  let colGross = -1;
  let colTax = -1;
  let colNet = -1;
  let colFx = -1;
  let amountCurrency: Currency | undefined;

  for (let i = 0; i < matrix.length; i += 1) {
    const normalized = matrix[i].map(normalizeHeaderToken);
    const hasDate = normalized.some(
      (h) =>
        h.includes("入金日") ||
        h.includes("受渡日") ||
        h.includes("支払日") ||
        h === "日付",
    );
    const hasAmount = normalized.some(
      (h) =>
        h.includes("受取金額") ||
        h.includes("受取額") ||
        h.includes("配当") ||
        h.includes("分配金") ||
        h.includes("入金額"),
    );
    const hasNameOrSymbol = normalized.some(
      (h) => h.includes("銘柄") || h.includes("ファンド") || h.includes("コード"),
    );

    if (hasDate && hasAmount && hasNameOrSymbol) {
      headerRowIndex = i;
      normalized.forEach((h, idx) => {
        if (
          colDate === -1 &&
          (h.includes("入金日") ||
            h.includes("支払日") ||
            h.includes("受渡日") ||
            h === "日付")
        ) {
          colDate = idx;
        } else if (colProduct === -1 && (h === "商品" || h.includes("商品区分"))) {
          colProduct = idx;
        } else if (
          colAccount === -1 &&
          (h.includes("口座") || h.includes("預り"))
        ) {
          colAccount = idx;
        } else if (
          colSymbol === -1 &&
          (h.includes("銘柄コード") || h === "コード" || h === "ティッカー")
        ) {
          colSymbol = idx;
        } else if (
          colName === -1 &&
          (h === "銘柄" || h.includes("銘柄名") || h.includes("ファンド"))
        ) {
          colName = idx;
        } else if (
          colCurrency === -1 &&
          (h.includes("通貨") || h === "currency")
        ) {
          colCurrency = idx;
        } else if (colQty === -1 && (h.includes("数量") || h.includes("株数"))) {
          colQty = idx;
        } else if (
          colGross === -1 &&
          (h.includes("税引前") || h.includes("配当分配金合計") || h === "配当金")
        ) {
          colGross = idx;
        } else if (colTax === -1 && h.includes("税額")) {
          colTax = idx;
        } else if (
          colNet === -1 &&
          (h.includes("税引後") || h.includes("受取金額") || h.includes("受取額") || h.includes("入金額"))
        ) {
          colNet = idx;
        } else if (colFx === -1 && (h.includes("為替") || h.includes("レート"))) {
          colFx = idx;
        }
      });
      const netAmountHeader =
        colNet >= 0 ? normalized[colNet] : "";
      if (netAmountHeader.includes("USD") || netAmountHeader.includes("米ドル")) {
        amountCurrency = "USD";
      } else if (netAmountHeader.includes("JPY") || netAmountHeader.includes("円")) {
        amountCurrency = "JPY";
      }
      break;
    }
  }

  if (headerRowIndex === -1) {
    return {
      kind: "SBI_DIVIDENDS",
      encoding,
      detectedFormat: "配当金ヘッダー未検出",
      rows: [
        {
          rowNumber: 1,
          status: "error",
          reason:
            "配当金CSVのヘッダー行（入金日・銘柄・受取金額など）を検出できませんでした。",
          rawSummary: matrix[0]?.join(" / ") || "(空ファイル)",
        },
      ],
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
      rawMatrixPreview: matrix.slice(0, 12),
    };
  }

  const rows: ParsedCsvRow<DividendRecord>[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let sectionMarket: Market | undefined;

  for (let i = headerRowIndex + 1; i < matrix.length; i += 1) {
    const cols = matrix[i];
    const nonEmpty = cols.filter((c) => c.trim() !== "");
    if (nonEmpty.length === 0) continue;

    const firstCell = toHalfWidth(cols[0] ?? "").trim();
    const repeatedHeaderTokens = cols.map(normalizeHeaderToken);
    const isRepeatedHeader =
      repeatedHeaderTokens.some((h) => h.includes("受渡日") || h.includes("入金日")) &&
      repeatedHeaderTokens.some((h) => h.includes("受取額") || h.includes("受取金額")) &&
      repeatedHeaderTokens.some((h) => h.includes("銘柄"));
    if (isRepeatedHeader) continue;
    if (firstCell.includes("投資信託")) {
      sectionMarket = "FUND";
      continue;
    }
    if (firstCell.includes("米国株式") || firstCell.includes("外国株式")) {
      sectionMarket = "US";
      continue;
    }
    if (firstCell.includes("国内株式") || firstCell.includes("株式")) {
      sectionMarket = "JP";
      continue;
    }
    if (/^(合計|小計|総計|計)/.test(firstCell)) continue;

    const rawSummary = nonEmpty.slice(0, 5).join(" / ");
    const paymentDate = normalizeDate(colDate >= 0 ? cols[colDate] : undefined);
    if (!paymentDate) {
      errorCount += 1;
      rows.push({
        rowNumber: i + 1,
        status: "error",
        reason: "入金日を解釈できませんでした",
        rawSummary,
      });
      continue;
    }

    const rawSymbol = colSymbol >= 0 ? cols[colSymbol] : undefined;
    const rawName = colName >= 0 ? cols[colName] : undefined;
    const extracted =
      rawSymbol && rawName
        ? extractSymbolAndName(rawSymbol, rawName)
        : extractSymbolAndName(rawName ?? rawSymbol);

    const productStr = toHalfWidth(colProduct >= 0 ? (cols[colProduct] ?? "") : "");
    const currencyRaw =
      colCurrency >= 0 ? cols[colCurrency] : amountCurrency;
    const isFund =
      sectionMarket === "FUND" ||
      productStr.includes("投信") ||
      productStr.includes("投資信託") ||
      productStr.includes("ファンド");

    let market: Market;
    let currency: Currency;
    if (isFund) {
      market = "FUND";
      currency = "JPY";
    } else {
      const detected = detectMarketAndCurrency(
        extracted.symbol,
        productStr,
        currencyRaw,
        sectionMarket,
      );
      market = detected.market;
      currency = detected.currency;
    }

    const accountType = normalizeAccountType(
      colAccount >= 0 ? cols[colAccount] : undefined,
    );
    const quantity = colQty >= 0 ? (parseNumber(cols[colQty]) ?? undefined) : undefined;

    const parsedGross = colGross >= 0 ? parseNumber(cols[colGross]) : null;
    const parsedTax = colTax >= 0 ? parseNumber(cols[colTax]) : null;
    const parsedNet = colNet >= 0 ? parseNumber(cols[colNet]) : null;
    const parsedFx = colFx >= 0 ? parseNumber(cols[colFx]) : null;

    let netAmount = parsedNet;
    let grossAmount = parsedGross;
    let tax = parsedTax ?? 0;

    if (netAmount === null && grossAmount !== null) {
      netAmount = Math.max(0, grossAmount - tax);
    }
    if (grossAmount === null && netAmount !== null) {
      grossAmount = netAmount + tax;
    }
    if (parsedTax === null && grossAmount !== null && netAmount !== null) {
      tax = Math.max(0, Number((grossAmount - netAmount).toFixed(4)));
    }

    if (netAmount === null || grossAmount === null || netAmount < 0) {
      errorCount += 1;
      rows.push({
        rowNumber: i + 1,
        status: "error",
        reason: "受取金額または税引前金額を読み取れませんでした",
        rawSummary,
      });
      continue;
    }

    const fxRate =
      currency === "USD" ? (parsedFx && parsedFx > 0 ? parsedFx : usdJpyRate) : undefined;
    const netAmountJpy =
      currency === "USD" ? Math.round(netAmount * (fxRate ?? usdJpyRate)) : Math.round(netAmount);

    const record: DividendRecord = {
      id: `div-csv-${paymentDate.replace(/-/g, "")}-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      paymentDate,
      symbol: market === "FUND" ? "" : extracted.symbol,
      name: extracted.name || extracted.symbol,
      market,
      currency,
      accountType,
      quantity,
      grossAmount,
      tax,
      netAmount,
      fxRate,
      netAmountJpy,
      source: sourceLabel,
    };

    const dupKey = buildDividendKey(record);
    if (existingKeys.has(dupKey) || seenKeys.has(dupKey)) {
      duplicateCount += 1;
      rows.push({
        rowNumber: i + 1,
        status: "duplicate",
        reason: "同一の配当受取記録が既に存在するためスキップ",
        data: record,
        rawSummary,
      });
      continue;
    }

    seenKeys.add(dupKey);
    validCount += 1;
    rows.push({
      rowNumber: i + 1,
      status: "valid",
      data: record,
      rawSummary,
    });
  }

  return {
    kind: "SBI_DIVIDENDS",
    encoding,
    detectedFormat: "SBI証券 配当金・分配金履歴CSV",
    rows,
    validCount,
    duplicateCount,
    errorCount,
    rawMatrixPreview: matrix.slice(0, 12),
  };
}

/**
 * Inspects the top rows and headers of a decoded SBI CSV to auto-detect whether
 * it represents holdings, trade history, or dividend history.
 */
export function detectSbiCsvKind(text: string): CsvImportKind | null {
  const matrix = parseCsvMatrix(text);
  if (matrix.length === 0) return null;

  const sampleRows = matrix.slice(0, 45);
  let holdingsScore = 0;
  let tradesScore = 0;
  let dividendsScore = 0;

  for (const row of sampleRows) {
    const joined = normalizeHeaderToken(row.join(" "));
    if (!joined) continue;

    // Strong title/section indicators
    if (
      joined.includes("配当金・分配金") ||
      joined.includes("配当金分配金") ||
      joined.includes("配当・分配金履歴") ||
      joined.includes("配当履歴")
    ) {
      dividendsScore += 6;
    }
    if (joined.includes("約定履歴") || joined.includes("取引履歴")) {
      tradesScore += 6;
    }
    if (
      joined.includes("保有証券") ||
      joined.includes("ポートフォリオ") ||
      joined.includes("株式特定預り") ||
      joined.includes("投資信託金額")
    ) {
      holdingsScore += 6;
    }

    // Header column signatures
    const tokens = row.map((c) => normalizeHeaderToken(c)).filter(Boolean);
    if (tokens.length >= 4) {
      const hasAny = (kws: string[]) =>
        tokens.some((t) => kws.some((k) => t.includes(k)));

      if (
        hasAny(["入金日", "支払日", "受渡日"]) &&
        hasAny(["配当", "分配金", "受取金額", "受取額", "税引前", "税引後"]) &&
        hasAny(["銘柄", "銘柄名", "ファンド", "コード"])
      ) {
        dividendsScore += 8;
      }
      if (
        hasAny(["約定日", "国内約定日", "現地約定日"]) &&
        hasAny(["約定数量", "数量"]) &&
        hasAny(["約定単価", "単価"]) &&
        hasAny(["受渡金額", "売却/決済額", "売却決済額", "実現損益"]) &&
        hasAny(["取引"])
      ) {
        tradesScore += 8;
      }
      if (
        hasAny(["保有株数", "保有口数", "数量"]) &&
        hasAny(["取得単価", "平均取得単価"]) &&
        hasAny(["現在値", "基準価額", "評価額", "評価損益"])
      ) {
        holdingsScore += 8;
      }
    }
  }

  const maxScore = Math.max(holdingsScore, tradesScore, dividendsScore);
  if (maxScore < 6) return null;

  if (
    dividendsScore >= holdingsScore &&
    dividendsScore >= tradesScore
  ) {
    return "SBI_DIVIDENDS";
  }
  if (tradesScore >= holdingsScore && tradesScore >= dividendsScore) {
    return "SBI_TRADES";
  }
  return "SBI_HOLDINGS";
}


