export type Market = "JP" | "US";

export type Currency = "JPY" | "USD";

export type AccountType =
  | "SPECIFIC"
  | "NISA_GROWTH"
  | "NISA_TSUMITATE"
  | "GENERAL";

export type TradeSide = "BUY" | "SELL";

export type CsvImportKind = "SBI_TRADES" | "SBI_HOLDINGS";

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

export interface ParsedCsvRow<T> {
  rowNumber: number;
  status: "valid" | "duplicate" | "error";
  reason?: string;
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
}
