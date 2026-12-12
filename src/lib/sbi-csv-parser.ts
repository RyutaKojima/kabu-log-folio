import type {
  AccountType,
  Currency,
  Holding,
  Market,
  ParsedCsvResult,
  ParsedCsvRow,
  Trade,
  TradeSide,
} from "./types";
import { DEFAULT_USD_JPY_RATE } from "./mock-data";

export const SAMPLE_SBI_TRADES_CSV = `約定履歴照会
対象期間,2026/12/01〜2026/12/11

約定日,銘柄,銘柄コード,市場,取引,預り,約定数量,約定単価,手数料/諸経費等,税額,受渡日,受渡金額/決済損益,通貨,為替レート
2026/12/11,任天堂,7974,東証,株式現物買,特定,100,"8,920",0,0,2026/12/15,"892,000",JPY,
2026/12/10,三菱商事,8058,東証,株式現物買,NISA(成長),200,"2,745",0,0,2026/12/14,"549,000",JPY,
2026/12/09,Apple Inc.,AAPL,NASDAQ,米国株式買付,特定,3,233.50,3.47,0.35,2026/12/11,"108,826",USD,154.50
2026/12/08,三菱UFJフィナンシャル・グループ,8306,東証,株式現物買,NISA(成長),100,"1,810",0,0,2026/12/10,"181,000",JPY,
2026/12/05,トヨタ自動車,7203,東証,株式現物売,特定,100,"2,960",0,5688,2026/12/09,"290,312",JPY,`;

export const SAMPLE_SBI_HOLDINGS_CSV = `ポートフォリオ一覧（SBI証券サンプル）
基準日,2026/12/11

銘柄コード,銘柄名称,市場,預り区分,通貨,保有株数,取得単価,現在値
7974,任天堂,東証,特定,JPY,100,"8,920","9,180"
8058,三菱商事,東証,NISA(成長),JPY,200,"2,745","2,830"
NVDA,NVIDIA Corp.,NASDAQ,特定,USD,15,132.40,141.90
7203,トヨタ自動車,東証,特定,JPY,200,"2,680","2,960"`;

export async function decodeCsvFile(
  file: File,
): Promise<{ text: string; encoding: string }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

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

  // Try strict UTF-8 first; if invalid byte sequences appear, fall back to Shift_JIS (common in SBI CSVs)
  try {
    const utf8Text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text: utf8Text, encoding: "UTF-8" };
  } catch {
    try {
      const sjisText = new TextDecoder("shift-jis").decode(bytes);
      return { text: sjisText, encoding: "Shift_JIS" };
    } catch {
      return {
        text: new TextDecoder("utf-8").decode(bytes),
        encoding: "UTF-8",
      };
    }
  }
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
  const cleaned = value
    .replace(/[¥$,円株\s]/g, "")
    .replace(/,/g, "")
    .replace(/−/g, "-");
  if (!cleaned || cleaned === "-" || cleaned === "--") return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function normalizeDate(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim().replace(/[./年]/g, "-").replace(/[月]/g, "-").replace(/日/g, "");
  const match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return null;
  const [, year, month, day] = match;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function normalizeAccountType(raw: string | undefined): AccountType {
  const s = (raw ?? "").toUpperCase();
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

function detectMarketAndCurrency(
  symbol: string,
  marketRaw: string | undefined,
  currencyRaw: string | undefined,
): { market: Market; currency: Currency } {
  const cur = (currencyRaw ?? "").toUpperCase();
  const mkt = (marketRaw ?? "").toUpperCase();

  if (
    cur.includes("USD") ||
    cur.includes("ドル") ||
    mkt.includes("NASDAQ") ||
    mkt.includes("NYSE") ||
    mkt.includes("US") ||
    mkt.includes("米国") ||
    /^[A-Z]{1,5}(\.[A-Z])?$/.test(symbol.trim())
  ) {
    return { market: "US", currency: "USD" };
  }
  return { market: "JP", currency: "JPY" };
}

function normalizeTradeSide(raw: string | undefined): TradeSide | null {
  const s = (raw ?? "").toUpperCase();
  if (s.includes("売") || s.includes("SELL")) return "SELL";
  if (s.includes("買") || s.includes("BUY")) return "BUY";
  return null;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalizedHeaders = headers.map((h) => h.replace(/\s+/g, "").toLowerCase());
  for (const candidate of candidates) {
    const target = candidate.replace(/\s+/g, "").toLowerCase();
    const exact = normalizedHeaders.findIndex((h) => h === target);
    if (exact !== -1) return exact;
  }
  for (const candidate of candidates) {
    const target = candidate.replace(/\s+/g, "").toLowerCase();
    const partial = normalizedHeaders.findIndex((h) => h.includes(target));
    if (partial !== -1) return partial;
  }
  return -1;
}

export function getTradeDuplicateKey(t: Pick<
  Trade,
  "tradeDate" | "symbol" | "side" | "quantity" | "price" | "accountType"
>): string {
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
            "「約定日」「銘柄コード（またはティッカー）」を含むヘッダー行が見つかりません。SBI証券の約定履歴CSVを選択してください。",
          rawSummary: fileName,
        },
      ],
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
    };
  }

  const headers = matrix[headerIndex];
  const idxDate = findColumnIndex(headers, ["約定日"]);
  const idxSettlementDate = findColumnIndex(headers, ["受渡日"]);
  const idxSymbol = findColumnIndex(headers, ["銘柄コード", "ティッカー", "コード"]);
  const idxName = findColumnIndex(headers, ["銘柄名称", "銘柄名", "銘柄"]);
  const idxMarket = findColumnIndex(headers, ["市場"]);
  const idxSide = findColumnIndex(headers, ["取引", "売買区分", "売買"]);
  const idxAccount = findColumnIndex(headers, ["預り区分", "預り", "口座区分", "口座"]);
  const idxQty = findColumnIndex(headers, ["約定数量", "数量", "株数"]);
  const idxPrice = findColumnIndex(headers, ["約定単価", "単価"]);
  const idxFee = findColumnIndex(headers, ["手数料/諸経費等", "手数料"]);
  const idxTax = findColumnIndex(headers, ["税額", "税金"]);
  const idxSettlement = findColumnIndex(headers, ["受渡金額/決済損益", "受渡金額"]);
  const idxCurrency = findColumnIndex(headers, ["通貨"]);
  const idxFx = findColumnIndex(headers, ["為替レート", "為替"]);

  const parsedRows: ParsedCsvRow<Trade>[] = [];

  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const cols = matrix[i];
    if (cols.every((c) => c === "")) continue;

    const rowNumber = i + 1;
    const tradeDate = normalizeDate(cols[idxDate]);
    const symbol = (cols[idxSymbol] ?? "").trim().toUpperCase();
    const name = (cols[idxName] ?? "").trim() || symbol;
    const side = normalizeTradeSide(cols[idxSide]);
    const quantity = parseNumber(cols[idxQty]);
    const price = parseNumber(cols[idxPrice]);

    const rawSummary = `${cols[idxDate] ?? ""} / ${symbol || name || "不明"} / ${cols[idxSide] ?? ""}`;

    if (!tradeDate || !symbol || !side || quantity === null || quantity <= 0 || price === null || price < 0) {
      parsedRows.push({
        rowNumber,
        status: "error",
        reason: "必須項目（約定日・銘柄コード・売買区分・数量・単価）の形式が不正です",
        rawSummary,
      });
      continue;
    }

    const accountType = normalizeAccountType(
      idxAccount !== -1 ? cols[idxAccount] : undefined,
    );
    const { market, currency } = detectMarketAndCurrency(
      symbol,
      idxMarket !== -1 ? cols[idxMarket] : undefined,
      idxCurrency !== -1 ? cols[idxCurrency] : undefined,
    );

    const fee = (idxFee !== -1 ? parseNumber(cols[idxFee]) : null) ?? 0;
    const tax = (idxTax !== -1 ? parseNumber(cols[idxTax]) : null) ?? 0;
    const fxRate =
      currency === "USD"
        ? (idxFx !== -1 ? parseNumber(cols[idxFx]) : null) ?? usdJpyRate
        : undefined;

    const rawSettlement =
      idxSettlement !== -1 ? parseNumber(cols[idxSettlement]) : null;
    const computedJpy = Math.round(
      quantity * price * (fxRate ?? 1) +
        (side === "BUY" ? (fee + tax) * (fxRate ?? 1) : -(fee + tax) * (fxRate ?? 1)),
    );
    const settlementAmountJpy =
      rawSettlement !== null ? Math.abs(Math.round(rawSettlement)) : computedJpy;

    const trade: Trade = {
      id: `imp-trade-${Date.now()}-${rowNumber}-${symbol}`,
      tradeDate,
      settlementDate:
        idxSettlementDate !== -1
          ? (normalizeDate(cols[idxSettlementDate]) ?? undefined)
          : undefined,
      symbol,
      name,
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
    detectedFormat: "SBI証券 約定履歴CSV（国内・米国対応）",
    rows: parsedRows,
    validCount: parsedRows.filter((r) => r.status === "valid").length,
    duplicateCount: parsedRows.filter((r) => r.status === "duplicate").length,
    errorCount: parsedRows.filter((r) => r.status === "error").length,
  };
}

export function parseSbiHoldingsCsv(
  text: string,
  encoding: string,
  fileName: string,
): ParsedCsvResult<Holding> {
  const matrix = parseCsvMatrix(text);

  const headerIndex = matrix.findIndex(
    (cols) =>
      cols.some((c) => c.includes("銘柄コード") || c.includes("ティッカー")) &&
      cols.some((c) => c.includes("保有") || c.includes("数量") || c.includes("取得単価")),
  );

  if (headerIndex === -1) {
    return {
      kind: "SBI_HOLDINGS",
      encoding,
      detectedFormat: "ヘッダー行を検出できませんでした",
      rows: [
        {
          rowNumber: 1,
          status: "error",
          reason:
            "「銘柄コード」「保有株数」「取得単価」を含むヘッダー行が見つかりません。SBI証券の保有証券CSVを選択してください。",
          rawSummary: fileName,
        },
      ],
      validCount: 0,
      duplicateCount: 0,
      errorCount: 1,
    };
  }

  const headers = matrix[headerIndex];
  const idxSymbol = findColumnIndex(headers, ["銘柄コード", "ティッカー", "コード"]);
  const idxName = findColumnIndex(headers, ["銘柄名称", "銘柄名", "銘柄"]);
  const idxMarket = findColumnIndex(headers, ["市場"]);
  const idxAccount = findColumnIndex(headers, ["預り区分", "預り", "口座区分", "口座"]);
  const idxCurrency = findColumnIndex(headers, ["通貨"]);
  const idxQty = findColumnIndex(headers, ["保有株数", "保有数量", "数量", "株数"]);
  const idxAvgCost = findColumnIndex(headers, ["取得単価", "平均取得単価"]);
  const idxCurrent = findColumnIndex(headers, ["現在値", "評価単価", "参考単価"]);

  const today = new Date().toISOString().slice(0, 10);
  const parsedRows: ParsedCsvRow<Holding>[] = [];

  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const cols = matrix[i];
    if (cols.every((c) => c === "")) continue;

    const rowNumber = i + 1;
    const symbol = (cols[idxSymbol] ?? "").trim().toUpperCase();
    const name = (cols[idxName] ?? "").trim() || symbol;
    const quantity = parseNumber(cols[idxQty]);
    const avgCost = parseNumber(cols[idxAvgCost]);
    const currentPrice =
      (idxCurrent !== -1 ? parseNumber(cols[idxCurrent]) : null) ?? avgCost;

    const rawSummary = `${symbol || "不明"} / ${name}`;

    if (
      !symbol ||
      quantity === null ||
      quantity <= 0 ||
      avgCost === null ||
      avgCost < 0 ||
      currentPrice === null
    ) {
      parsedRows.push({
        rowNumber,
        status: "error",
        reason: "必須項目（銘柄コード・保有株数・取得単価）の形式が不正です",
        rawSummary,
      });
      continue;
    }

    const accountType = normalizeAccountType(
      idxAccount !== -1 ? cols[idxAccount] : undefined,
    );
    const { market, currency } = detectMarketAndCurrency(
      symbol,
      idxMarket !== -1 ? cols[idxMarket] : undefined,
      idxCurrency !== -1 ? cols[idxCurrency] : undefined,
    );

    const holding: Holding = {
      id: `h-${symbol.toLowerCase()}-${accountType.toLowerCase()}`,
      symbol,
      name,
      market,
      currency,
      accountType,
      quantity,
      avgCost,
      currentPrice,
      updatedAt: today,
    };

    parsedRows.push({
      rowNumber,
      status: "valid",
      data: holding,
      rawSummary,
    });
  }

  return {
    kind: "SBI_HOLDINGS",
    encoding,
    detectedFormat: "SBI証券 保有証券CSV（国内・米国対応）",
    rows: parsedRows,
    validCount: parsedRows.filter((r) => r.status === "valid").length,
    duplicateCount: 0,
    errorCount: parsedRows.filter((r) => r.status === "error").length,
  };
}
