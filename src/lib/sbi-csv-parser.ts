import type {
  AccountType,
  Currency,
  Holding,
  HoldingsColumnMapping,
  Market,
  ParsedCsvResult,
  ParsedCsvRow,
  Trade,
  TradeSide,
} from "./types";
import { DEFAULT_USD_JPY_RATE } from "./mock-data";

export const SAMPLE_SBI_HOLDINGS_CSV = `ポートフォリオ一覧（一括表示）
基準日,2026/12/11

株式（現物/特定預り）
銘柄（コード）,買付日,数量,取得単価,現在値,前日比,前日比（％）,損益,損益（％）,評価額
"7203 トヨタ自動車",2024/05/10,300,"2,680","2,960",+15,+0.51,"+84,000",+10.45,"888,000"
"7974 任天堂",2025/09/12,100,"8,920","9,180",+80,+0.88,"+26,000",+2.91,"918,000"
"141A トライアルホールディングス",2025/03/18,100,"2,240","2,490",+35,+1.43,"+25,000",+11.16,"249,000"
株式（現物/特定預り）合計,,,,,,,,,"+135,000",,"2,055,000"

株式（現物/NISA預り（成長投資枠））
銘柄（コード）,買付日,数量,取得単価,現在値,前日比,前日比（％）,損益,損益（％）,評価額
"8306 三菱UFJフィナンシャル・グループ",2024/02/15,300,"1,480","1,842",+12,+0.66,"+108,600",+24.46,"552,600"
"8306 三菱UFJフィナンシャル・グループ",2025/06/20,100,"1,640","1,842",+12,+0.66,"+20,200",+12.32,"184,200"
"8058 三菱商事",2025/04/10,200,"2,745","2,830",+18,+0.64,"+17,000",+3.10,"566,000"
株式（現物/NISA預り（成長投資枠））合計,,,,,,,,,"+145,800",,"1,302,800"

投資信託（金額/特定預り）
ファンド名,買付日,数量,取得単価,基準価額,前日比,評価損益,評価額
"ｅＭＡＸＩＳ Ｓｌｉｍ 全世界株式（オール・カントリー）",2024/01/10,"120,000","22,500","26,800",+120,"+51,600","321,600"
投資信託（金額/特定預り）合計,,,,,,,"321,600"`;

export const SAMPLE_SBI_TRADES_CSV = `約定履歴照会
対象期間,2026/12/01〜2026/12/11

約定日,銘柄,銘柄コード,市場,取引,期限,預り,課税,約定数量,約定単価,手数料/諸経費等,税額,受渡日,受渡金額/決済損益
2026/12/11,任天堂,7974,東証,株式現物買,--,特定,--,100,"8,920",0,0,2026/12/15,"892,000"
2026/12/10,三菱商事,8058,東証,株式現物買,--,NISA(成長),--,200,"2,745",0,0,2026/12/14,"549,000"
2026/12/08,三菱UFJフィナンシャル・グループ,8306,東証,株式現物買,--,NISA(成長),--,100,"1,810",0,0,2026/12/10,"181,000"
2026/12/05,トヨタ自動車,7203,東証,株式現物売,--,特定,申告分離,100,"2,960",0,5688,2026/12/09,"290,312"`;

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
  if (s.includes("つみたて") || s.includes("積立") || s.includes("TSUMITATE")) {
    return "NISA_TSUMITATE";
  }
  if (s.includes("NISA") || s.includes("成長") || s.includes("非課税")) {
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

function detectMarketAndCurrency(
  symbol: string,
  marketRaw: string | undefined,
  currencyRaw: string | undefined,
  sectionMarket?: Market,
): { market: Market; currency: Currency } {
  const cleanSymbol = toHalfWidth(symbol).trim().toUpperCase();
  const cur = toHalfWidth(currencyRaw ?? "").toUpperCase();
  const mkt = toHalfWidth(marketRaw ?? "").toUpperCase();

  if (isJpStockCode(cleanSymbol)) {
    return { market: "JP", currency: "JPY" };
  }

  if (
    cur.includes("USD") ||
    cur.includes("ドル") ||
    cur.includes("米ドル") ||
    mkt.includes("NASDAQ") ||
    mkt.includes("NYSE") ||
    mkt.includes("AMEX") ||
    mkt.includes("US") ||
    mkt.includes("米国") ||
    sectionMarket === "US" ||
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

  // Case 4: Combined US format "AAPL Apple Inc." or "アップル / AAPL" or "アップル AAPL"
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

  // Case 5: Standalone code or ticker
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
  if (
    s.includes("売") ||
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
      type: "skip";
      label: string;
    }
  | null;

function classifySectionHeaderRow(cols: string[]): SectionClassification {
  const nonEmpty = cols.filter((c) => c.trim() !== "");
  if (nonEmpty.length === 0 || nonEmpty.length > 2) return null;

  const first = nonEmpty[0].trim();
  const half = toHalfWidth(first);

  // Total rows like "株式（現物/特定預り）合計" are NOT section starters
  if (half.endsWith("合計") || half.endsWith("小計") || half === "合計") {
    return null;
  }

  // Non-stock asset classes in SBI SaveFile_*.csv
  const nonStockKeywords = [
    "投資信託",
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
  for (const kw of nonStockKeywords) {
    if (half.includes(kw)) {
      return { type: "skip", label: first };
    }
  }

  // Margin/credit stock section (not spot holdings)
  if (half.includes("株式") && half.includes("信用")) {
    return { type: "skip", label: first };
  }

  // Spot stock sections (e.g. "株式（現物/特定預り）", "株式（現物/NISA預り（成長投資枠））", "米国株式（特定預り）")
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

function isMutualFundTableHeader(cols: string[]): boolean {
  const norm = cols.map(normalizeHeaderToken);
  return (
    norm.some((h) => h.includes("ファンド")) ||
    (norm.some((h) => h.includes("基準価額")) &&
      !norm.some((h) => h.includes("銘柄コード") || h.includes("ティッカー")))
  );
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

function detectHoldingsHeaderRow(cols: string[]): HoldingsHeaderIndices | null {
  if (cols.filter((c) => c.trim() !== "").length < 3) return null;
  if (isMutualFundTableHeader(cols)) return null;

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

    const key = `${row.data.symbol.toUpperCase()}|${row.data.accountType}`;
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

  let mode: "none" | "stock" | "skip" = "none";
  let sectionAccountType: AccountType | null = null;
  let sectionMarket: Market | undefined = undefined;
  let activeHeaders: HoldingsHeaderIndices | null = null;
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
      if (section.type === "skip") {
        mode = "skip";
        activeHeaders = null;
        skippedSections.add(section.label);
      } else {
        mode = "stock";
        sectionAccountType = section.accountType;
        sectionMarket = section.market;
        activeHeaders = null;
        foundMultiSection = true;
      }
      continue;
    }

    // 2. Skip rows inside non-stock sections
    if (mode === "skip") {
      continue;
    }

    // 3. Check mutual fund headers even without section title
    if (isMutualFundTableHeader(cols)) {
      mode = "skip";
      activeHeaders = null;
      skippedSections.add("投資信託（ファンド一覧）");
      continue;
    }

    // 4. Check holdings table header row
    const detectedHeader = detectHoldingsHeaderRow(cols);
    if (detectedHeader) {
      activeHeaders = detectedHeader;
      foundAnyHeader = true;
      if (mode === "none") {
        mode = "stock";
      }
      continue;
    }

    // 5. Parse data row when inside an active stock table
    if (!activeHeaders) {
      continue;
    }

    if (isSummaryOrTotalRow(cols)) {
      skippedSummaryRows += 1;
      continue;
    }

    const rowNumber = i + 1;
    const primaryCell = cols[activeHeaders.symbolIdx];
    const nameCell =
      activeHeaders.nameIdx !== -1 ? cols[activeHeaders.nameIdx] : undefined;
    const { symbol, name } = extractSymbolAndName(primaryCell, nameCell);
    const quantity = parseNumber(cols[activeHeaders.qtyIdx]);
    let avgCost =
      activeHeaders.avgCostIdx !== -1
        ? parseNumber(cols[activeHeaders.avgCostIdx])
        : null;
    let currentPrice =
      activeHeaders.currentIdx !== -1
        ? parseNumber(cols[activeHeaders.currentIdx])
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
        activeHeaders.costTotalIdx !== -1
          ? parseNumber(cols[activeHeaders.costTotalIdx])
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
        activeHeaders.evalTotalIdx !== -1
          ? parseNumber(cols[activeHeaders.evalTotalIdx])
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
      activeHeaders.accountIdx !== -1 && cols[activeHeaders.accountIdx]
        ? normalizeAccountType(cols[activeHeaders.accountIdx])
        : (sectionAccountType ?? "SPECIFIC");

    const { market, currency } = detectMarketAndCurrency(
      symbol,
      activeHeaders.marketIdx !== -1 ? cols[activeHeaders.marketIdx] : undefined,
      activeHeaders.currencyIdx !== -1
        ? cols[activeHeaders.currencyIdx]
        : undefined,
      sectionMarket,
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
    "tradeDate" | "symbol" | "side" | "quantity" | "price" | "accountType"
  >,
): string {
  return [
    t.tradeDate,
    t.symbol.toUpperCase(),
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
      cols.some((c) => c.includes("銘柄") || c.includes("ティッカー")),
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
    "ティッカー",
    "コード",
    "銘柄名",
    "銘柄",
  ]);
  const idxName = findColumnIndex(headers, ["銘柄名称", "銘柄名", "銘柄"]);
  const idxMarket = findColumnIndex(headers, ["市場"]);
  const idxSide = findColumnIndex(headers, ["取引", "売買区分", "売買"]);
  const idxAccount = findColumnIndex(headers, [
    "預り区分",
    "預り",
    "口座区分",
    "口座",
  ]);
  const idxQty = findColumnIndex(headers, ["約定数量", "数量", "株数"]);
  const idxPrice = findColumnIndex(headers, ["約定単価", "単価"]);
  const idxFee = findColumnIndex(headers, ["手数料/諸経費等", "手数料"]);
  const idxTax = findColumnIndex(headers, ["税額", "税金"]);
  const idxSettlement = findColumnIndex(headers, [
    "受渡金額/決済損益",
    "受渡金額",
  ]);
  const idxCurrency = findColumnIndex(headers, ["通貨"]);
  const idxFx = findColumnIndex(headers, ["為替レート", "為替"]);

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
    const { symbol, name } = extractSymbolAndName(primaryCell, nameCell);
    const side = normalizeTradeSide(cols[idxSide]);
    const quantity = parseNumber(cols[idxQty]);
    const price = parseNumber(cols[idxPrice]);

    const rawSummary = `${cols[idxDate] ?? ""} / ${symbol || name || "不明"} / ${cols[idxSide] ?? ""}`;

    if (
      !tradeDate ||
      !symbol ||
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
          "必須項目（約定日・銘柄コード・売買区分・数量・単価）の形式が不正です",
        rawSummary,
      });
      continue;
    }

    const accountType = normalizeAccountType(
      idxAccount !== -1 ? cols[idxAccount] : undefined,
    );
    const currencyRaw = idxCurrency !== -1 ? cols[idxCurrency] : undefined;
    const { market, currency } = detectMarketAndCurrency(
      symbol,
      idxMarket !== -1 ? cols[idxMarket] : undefined,
      currencyRaw,
      isForeignFormat ? "US" : undefined,
    );

    const fee = (idxFee !== -1 ? parseNumber(cols[idxFee]) : null) ?? 0;
    const tax = (idxTax !== -1 ? parseNumber(cols[idxTax]) : null) ?? 0;
    const fxRate =
      currency === "USD"
        ? (idxFx !== -1 ? parseNumber(cols[idxFx]) : null) ?? usdJpyRate
        : undefined;

    const rawSettlement =
      idxSettlement !== -1 ? parseNumber(cols[idxSettlement]) : null;
    const isJpySettlement =
      currency === "JPY" ||
      (currencyRaw ?? "").includes("円") ||
      (currencyRaw ?? "").toUpperCase().includes("JPY");

    const computedJpy = Math.round(
      quantity * price * (fxRate ?? 1) +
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
      id: `imp-trade-${Date.now()}-${rowNumber}-${symbol}`,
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
      : "SBI証券 国内株式 約定履歴CSV",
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

function isLikelyHeaderRow(cols: string[]): boolean {
  const nonEmpty = cols.filter((c) => c.trim() !== "");
  if (nonEmpty.length < 3) return false;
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
  let hits = 0;
  for (const col of nonEmpty) {
    const norm = normalizeHeaderToken(col);
    if (headerKeywords.some((kw) => norm.includes(normalizeHeaderToken(kw)))) {
      hits += 1;
    }
  }
  return hits >= 2;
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
      lines.push(`[L${rowNo} ヘッダー(${cols.length}列)] ${cols.join(" | ")}`);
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

