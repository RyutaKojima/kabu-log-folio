export type Market = "JP" | "US" | "FUND";

export type Currency = "JPY" | "USD";

export type AccountType =
  | "SPECIFIC"
  | "NISA_GROWTH"
  | "NISA_TSUMITATE"
  | "NISA_LEGACY"
  | "GENERAL";

export type TradeSide = "BUY" | "SELL";

export type CsvImportKind = "SBI_TRADES" | "SBI_HOLDINGS" | "SBI_DIVIDENDS";

export type DataMode = "sample" | "real" | "empty";

export type ThemeMode = "system" | "light" | "dark";

// Gain/loss color scheme: default = green up / red down, jp = red up / blue down, cvd = color-blind friendly (blue up / orange down)
export type ColorMode = "default" | "jp" | "cvd";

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
  prevClose?: number; // Previous trading day close (native currency) for daily change calculation
  priceUpdatedAt?: string; // ISO timestamp of latest live quote refresh
  avgFxRate?: number; // Acquisition USD -> JPY rate for USD holdings (optional)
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
  tags?: string[];
  review?: "as_planned" | "partial" | "off_plan"; // Post-trade hypothesis review (mainly for SELL)
}

export interface SymbolNote {
  symbolKey: string; // Matches getDividendSymbolKey(holding)
  thesis?: string; // Investment rationale / memo
  targetPrice?: number; // Native currency target price
  stopPrice?: number; // Native currency stop/review line
  updatedAt: string; // YYYY-MM-DD
}

export interface LiveQuoteItem {
  symbol: string;
  market: Market;
  status: "ok" | "unsupported" | "error";
  price?: number;
  prevClose?: number;
  currency?: Currency;
  marketTime?: string;
  message?: string;
}

export interface LiveQuotesResponse {
  quotes: LiveQuoteItem[];
  usdJpy?: {
    rate: number;
    prevClose?: number;
    updatedAt: string;
  };
  fetchedAt: string;
}

export type DividendForecastSource = "manual" | "auto" | "sample";

export interface DividendForecast {
  symbol: string; // Stock code / ticker (or normalized fund name for FUND)
  annualDividendPerShare: number; // Native currency (per share, or per 10,000 units for FUND)
  currency: Currency;
  paymentMonths: number[]; // 1..12, e.g. [6, 12] or [3, 6, 9, 12]
  monthlyAmounts?: Record<number, number>; // Optional per-month dividend per share (reflecting interim/year-end weights)
  note?: string;
  source?: DividendForecastSource;
  sourceLabel?: string;
  noDividend?: boolean; // true when API confirmed no dividend in trailing ~1 year (cached to avoid repeated lookups)
  fetchedAt?: string; // ISO timestamp of last automatic API fetch (used for 7-day TTL)
  updatedAt: string; // YYYY-MM-DD
}

export interface AutoDividendEvent {
  date: string; // YYYY-MM-DD (ex-dividend date)
  amount: number;
}

export interface AutoDividendInfoItem {
  symbol: string;
  market: Market;
  status: "ok" | "no_dividend" | "unsupported" | "error";
  currency?: Currency;
  annualDividendPerShare?: number;
  paymentMonths?: number[];
  monthlyAmounts?: Record<number, number>;
  exDividendMonths?: number[];
  paymentCount?: number;
  latestExDate?: string;
  sourceLabel?: string;
  recentEvents?: AutoDividendEvent[];
  message?: string;
}

export interface DividendHistoryResponse {
  symbol: string;
  market: Market;
  status: "ok" | "no_dividend" | "unsupported" | "error";
  currency?: Currency;
  events: AutoDividendEvent[]; // Ex-dividend events (ascending, up to ~10y)
  message?: string;
}

export interface DividendRecord {
  id: string;
  paymentDate: string; // YYYY-MM-DD
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  accountType: AccountType;
  quantity?: number;
  grossAmount: number; // Native currency (before tax)
  tax: number; // Native currency
  netAmount: number; // Native currency (after tax)
  fxRate?: number; // USD -> JPY when currency === "USD"
  netAmountJpy: number; // JPY after tax
  source: string;
  memo?: string;
}

export type PriceHistoryRange = "3m" | "6m" | "1y" | "3y" | "all";

export interface PricePoint {
  date: string; // YYYY-MM-DD
  close: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface StockSplitEvent {
  id: string;
  date: string; // YYYY-MM-DD
  ratio: number; // e.g. 5 for 1->5 split, 0.2 for 5->1 reverse split
  source: "auto" | "manual";
}

export interface PriceHistoryResponse {
  symbol: string;
  market: Market;
  currency: Currency;
  range: PriceHistoryRange;
  source: "yahoo" | "fund_nav" | "simulated" | "trades_only";
  sourceLabel: string;
  points: PricePoint[];
  splits?: StockSplitEvent[];
  note?: string;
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

export interface LastImportUndo {
  historyItemId: string;
  fileName: string;
  kind: CsvImportKind;
  previousHoldings: Holding[];
  previousTrades: Trade[];
  previousDividends: DividendRecord[];
  previousDividendForecasts: Record<string, DividendForecast>;
  previousImportHistory: ImportHistoryItem[];
  previousDataMode: DataMode;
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

export interface WatchlistItem {
  id: string;
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  currentPrice?: number;
  prevClose?: number;
  targetBuyPrice?: number;
  annualDividendPerShare?: number;
  sector?: string;
  memo?: string;
  priceUpdatedAt?: string;
  addedAt: string; // YYYY-MM-DD
  updatedAt: string; // YYYY-MM-DD
}

export interface PortfolioSnapshotPoint {
  date: string; // YYYY-MM-DD
  totalValueJpy: number;
  totalCostJpy: number;
  totalPnlJpy: number;
  usdJpyRate: number;
}

export interface NisaQuotaConfig {
  targetYear?: number;
  manualAnnualGrowthJpy?: number;
  manualAnnualTsumitateJpy?: number;
  manualLifetimeGrowthAdjustmentJpy?: number;
  manualLifetimeTsumitateAdjustmentJpy?: number;
}

export interface SectorLookupItem {
  key: string;
  symbol: string;
  market: Market;
  status: "ok" | "not_found" | "error";
  sector?: string;
  shortName?: string;
  quoteType?: string;
}

export interface SectorLookupResponse {
  results: SectorLookupItem[];
  fetchedAt: string;
}

export type BenchmarkId = "SP500" | "NIKKEI225" | "TOPIX";

export type PortfolioHistoryRange = "3m" | "6m" | "1y" | "3y";

export interface SimpleClosePoint {
  date: string; // YYYY-MM-DD
  close: number;
}

export interface PortfolioHistoryApiResponse {
  range: PortfolioHistoryRange;
  stockSeries: Record<string, SimpleClosePoint[]>; // keyed by `${market}|${SYMBOL}`
  usdJpySeries: SimpleClosePoint[];
  benchmarks: Partial<Record<BenchmarkId, SimpleClosePoint[]>>;
  fetchedAt: string;
}

export interface ShareholderBenefit {
  symbolKey: string; // Matches getDividendSymbolKey(holding)
  annualValueJpy: number; // Estimated annual value in JPY
  rightsMonths: number[]; // 1..12, e.g. [3] or [3, 9]
  description: string; // Benefit content summary
  minShares?: number; // Minimum shares required (e.g. 100)
  longTermCondition?: string; // e.g. "2年以上継続保有で増額"
  source?: "auto" | "manual";
  updatedAt: string; // YYYY-MM-DD
}

export interface YutaiTier {
  minShares: number;
  text: string;
  valueJpy?: number;
}

export interface YutaiLookupItem {
  symbolKey: string;
  symbol: string;
  status: "ok" | "no_benefit" | "unsupported" | "error";
  annualValueJpy?: number;
  rightsMonths?: number[];
  description?: string;
  minShares?: number;
  longTermCondition?: string;
  category?: string;
  sourceUrl?: string;
  tiers?: YutaiTier[];
  intro?: string;
  isAnnualMentioned?: boolean;
  message?: string;
}

export interface YutaiLookupResponse {
  results: YutaiLookupItem[];
  fetchedAt: string;
}

export interface SymbolEventOverride {
  symbolKey: string; // Matches getDividendSymbolKey(holding)
  nextEarningsDate?: string; // YYYY-MM-DD
  nextExDividendDate?: string; // YYYY-MM-DD
  memo?: string;
  updatedAt: string; // YYYY-MM-DD
}

export interface CalendarEventApiItem {
  symbolKey: string;
  symbol: string;
  market: Market;
  status: "ok" | "not_found" | "error";
  nextEarningsDate?: string; // YYYY-MM-DD
  nextExDividendDate?: string; // YYYY-MM-DD
  sourceLabel?: string;
}

export interface CalendarEventsApiResponse {
  results: CalendarEventApiItem[];
  fetchedAt: string;
}

export interface PortfolioBackupPayload {
  version: 1;
  app: "kabu-log-folio";
  exportedAt: string;
  data: {
    holdings: Holding[];
    trades: Trade[];
    dividends: DividendRecord[];
    dividendForecasts: Record<string, DividendForecast>;
    symbolNotes: Record<string, SymbolNote>;
    shareholderBenefits?: Record<string, ShareholderBenefit>;
    stockSplits?: Record<string, StockSplitEvent[]>;
    symbolEvents?: Record<string, SymbolEventOverride>;
    watchlist?: WatchlistItem[];
    dailySnapshots?: PortfolioSnapshotPoint[];
    nisaConfig?: NisaQuotaConfig;
    importHistory: ImportHistoryItem[];
    usdJpyRate: number;
    usdJpyPrevClose?: number;
    dataMode: DataMode;
    settings?: {
      themeMode?: ThemeMode;
      colorMode?: ColorMode;
      privacyMode?: boolean;
      dividendIncludeFunds?: boolean;
    };
    viewState?: Record<string, unknown>;
  };
}

export interface LocalGenerationSnapshot {
  id: string;
  createdAt: string;
  reason: string;
  counts: {
    holdings: number;
    trades: number;
    dividends: number;
    watchlist: number;
  };
  payload: PortfolioBackupPayload;
}
