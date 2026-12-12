export type Market = "JP" | "US" | "FUND";

export type Currency = "JPY" | "USD";

export type AccountType =
  | "SPECIFIC"
  | "NISA_GROWTH"
  | "NISA_TSUMITATE"
  | "NISA_LEGACY"
  | "GENERAL";

export type TradeSide = "BUY" | "SELL";

export type CsvImportKind = "SBI_TRADES" | "SBI_HOLDINGS";

export type DataMode = "sample" | "real" | "empty";

export interface Holding {
  id: string;
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  accountType: AccountType;
  quantity: number;
  avgCost: number;
  currentPrice: number;
  priceUnit?: number; // 1 for stocks, 10000 for standard Japanese mutual funds (基準価額 per 10,000口)
  dividendMethod?: string; // e.g. "再投資" | "受取"
  sector?: string;
  updatedAt: string;
}

export interface Trade {
  id: string;
  tradeDate: string; // YYYY-MM-DD
  settlementDate?: string; // YYYY-MM-DD
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  accountType: AccountType;
  side: TradeSide;
  quantity: number;
  price: number;
  fee: number;
  tax: number;
  fxRate?: number; // USD -> JPY when currency === "USD"
  settlementAmountJpy: number;
  realizedPnlJpy?: number;
  source: string;
  memo?: string;
}

export interface ImportHistoryItem {
  id: string;
  importedAt: string; // ISO string
  fileName: string;
  kind: CsvImportKind;
  encoding: string;
  importedCount: number;
  skippedCount: number;
  errorCount: number;
  mode?: "merge" | "replace";
}

export interface HoldingsColumnMapping {
  headerRowIndex: number;
  symbolCol: number;
  nameCol: number; // -1 when combined inside symbolCol
  quantityCol: number;
  avgCostCol: number;
  currentPriceCol: number; // -1 if absent
  accountCol: number; // -1 if absent
  marketCol: number; // -1 if absent
  currencyCol: number; // -1 if absent
}

export interface ParsedCsvRow<T> {
  rowNumber: number;
  status: "valid" | "duplicate" | "error";
  reason?: string;
  note?: string;
  data?: T;
  rawSummary: string;
}

export interface ParsedCsvResult<T> {
  kind: CsvImportKind;
  encoding: string;
  detectedFormat: string;
  rows: ParsedCsvRow<T>[];
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  skippedSections?: string[];
  skippedSummaryRows?: number;
  aggregatedCount?: number;
  warnings?: string[];
  rawMatrixPreview?: string[][];
}
