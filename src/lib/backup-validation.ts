import type {
  AccountType,
  ColorMode,
  CsvImportKind,
  Currency,
  DataMode,
  DividendForecast,
  DividendForecastSource,
  DividendRecord,
  Holding,
  ImportHistoryItem,
  Market,
  NisaQuotaConfig,
  PortfolioBackupPayload,
  PortfolioSnapshotPoint,
  ShareholderBenefit,
  StockSplitEvent,
  SymbolEventOverride,
  SymbolNote,
  ThemeMode,
  Trade,
  TradeSide,
  WatchlistItem,
} from "./types";

export const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_COLLECTION_ITEMS = 20_000;
export const MAX_RECORD_ENTRIES = 5_000;
export const MAX_VIEW_STATE_ENTRIES = 100;
export const MAX_VIEW_STATE_VALUE_BYTES = 256 * 1024;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VIEW_STATE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/;

const VALID_MARKETS = new Set<Market>(["JP", "US", "FUND"]);
const VALID_CURRENCIES = new Set<Currency>(["JPY", "USD"]);
const VALID_ACCOUNTS = new Set<AccountType>([
  "SPECIFIC",
  "NISA_GROWTH",
  "NISA_TSUMITATE",
  "NISA_LEGACY",
  "GENERAL",
]);
const VALID_SIDES = new Set<TradeSide>(["BUY", "SELL"]);
const VALID_REVIEWS = new Set(["as_planned", "partial", "off_plan"]);
const VALID_IMPORT_KINDS = new Set<CsvImportKind>([
  "SBI_TRADES",
  "SBI_HOLDINGS",
  "SBI_DIVIDENDS",
]);
const VALID_DATA_MODES = new Set<DataMode>(["sample", "real", "empty"]);
const VALID_THEME_MODES = new Set<ThemeMode>(["system", "light", "dark"]);
const VALID_COLOR_MODES = new Set<ColorMode>(["default", "jp", "cvd"]);
const VALID_FORECAST_SOURCES = new Set<DividendForecastSource>([
  "manual",
  "auto",
  "sample",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0;
}

function isPositiveFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isOptionalFiniteNumber(value: unknown): boolean {
  return value === undefined || isFiniteNumber(value);
}

function isOptionalPositiveFinite(value: unknown): boolean {
  return value === undefined || isPositiveFinite(value);
}

function isOptionalNonNegativeFinite(value: unknown): boolean {
  return value === undefined || isNonNegativeFinite(value);
}

export function isSafeRecordKey(key: string): boolean {
  if (!key || key.length > 200) return false;
  return !FORBIDDEN_KEYS.has(key);
}

export function getOwnRecordValue<T>(
  record: Record<string, T> | undefined,
  key: string,
): T | undefined {
  if (!record || !isSafeRecordKey(key)) return undefined;
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function stripForbiddenKeysDeep(value: unknown, maxDepth = 12): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (maxDepth <= 0) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeysDeep(item, maxDepth - 1));
  }
  if (!isPlainObject(value)) {
    return null;
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    clean[key] = stripForbiddenKeysDeep(value[key], maxDepth - 1);
  }
  return clean;
}

export function sanitizeViewStates(raw: unknown): Record<string, unknown> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, unknown> = {};
  const encoder = new TextEncoder();
  let count = 0;

  for (const key of Object.keys(raw)) {
    if (count >= MAX_VIEW_STATE_ENTRIES) break;
    if (!isSafeRecordKey(key) || !VIEW_STATE_KEY_RE.test(key)) continue;
    const sanitized = stripForbiddenKeysDeep(raw[key]);
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(sanitized);
    } catch {
      continue;
    }
    if (typeof serialized !== "string") continue;
    if (encoder.encode(serialized).byteLength > MAX_VIEW_STATE_VALUE_BYTES) {
      continue;
    }
    result[key] = sanitized;
    count += 1;
  }
  return result;
}

export function isValidHoldingRecord(value: unknown): value is Holding {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.symbol === "string" &&
    typeof value.name === "string" &&
    typeof value.market === "string" &&
    VALID_MARKETS.has(value.market as Market) &&
    typeof value.currency === "string" &&
    VALID_CURRENCIES.has(value.currency as Currency) &&
    typeof value.accountType === "string" &&
    VALID_ACCOUNTS.has(value.accountType as AccountType) &&
    isNonNegativeFinite(value.quantity) &&
    isNonNegativeFinite(value.avgCost) &&
    isNonNegativeFinite(value.currentPrice) &&
    isOptionalFiniteNumber(value.prevClose) &&
    isOptionalString(value.priceUpdatedAt) &&
    isOptionalFiniteNumber(value.avgFxRate) &&
    isOptionalPositiveFinite(value.priceUnit) &&
    isOptionalString(value.dividendMethod) &&
    isOptionalString(value.sector) &&
    typeof value.updatedAt === "string"
  );
}

export function isValidTradeRecord(value: unknown): value is Trade {
  if (!isPlainObject(value)) return false;
  const tagsOk =
    value.tags === undefined ||
    (Array.isArray(value.tags) && value.tags.every((t) => typeof t === "string"));
  const reviewOk =
    value.review === undefined ||
    (typeof value.review === "string" && VALID_REVIEWS.has(value.review));
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.tradeDate === "string" &&
    isOptionalString(value.settlementDate) &&
    typeof value.symbol === "string" &&
    typeof value.name === "string" &&
    typeof value.market === "string" &&
    VALID_MARKETS.has(value.market as Market) &&
    typeof value.currency === "string" &&
    VALID_CURRENCIES.has(value.currency as Currency) &&
    typeof value.accountType === "string" &&
    VALID_ACCOUNTS.has(value.accountType as AccountType) &&
    typeof value.side === "string" &&
    VALID_SIDES.has(value.side as TradeSide) &&
    isNonNegativeFinite(value.quantity) &&
    isNonNegativeFinite(value.price) &&
    isFiniteNumber(value.fee) &&
    isFiniteNumber(value.tax) &&
    isOptionalFiniteNumber(value.fxRate) &&
    isFiniteNumber(value.settlementAmountJpy) &&
    isOptionalFiniteNumber(value.realizedPnlJpy) &&
    typeof value.source === "string" &&
    isOptionalString(value.memo) &&
    tagsOk &&
    reviewOk
  );
}

export function isValidDividendRecord(value: unknown): value is DividendRecord {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.paymentDate === "string" &&
    typeof value.symbol === "string" &&
    typeof value.name === "string" &&
    typeof value.market === "string" &&
    VALID_MARKETS.has(value.market as Market) &&
    typeof value.currency === "string" &&
    VALID_CURRENCIES.has(value.currency as Currency) &&
    typeof value.accountType === "string" &&
    VALID_ACCOUNTS.has(value.accountType as AccountType) &&
    isOptionalFiniteNumber(value.quantity) &&
    isFiniteNumber(value.grossAmount) &&
    isFiniteNumber(value.tax) &&
    isFiniteNumber(value.netAmount) &&
    isOptionalFiniteNumber(value.fxRate) &&
    isFiniteNumber(value.netAmountJpy) &&
    typeof value.source === "string" &&
    isOptionalString(value.memo)
  );
}

function isValidWatchlistItem(value: unknown): value is WatchlistItem {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.symbol === "string" &&
    typeof value.name === "string" &&
    typeof value.market === "string" &&
    VALID_MARKETS.has(value.market as Market) &&
    typeof value.currency === "string" &&
    VALID_CURRENCIES.has(value.currency as Currency) &&
    isOptionalFiniteNumber(value.currentPrice) &&
    isOptionalFiniteNumber(value.prevClose) &&
    isOptionalFiniteNumber(value.targetBuyPrice) &&
    isOptionalFiniteNumber(value.annualDividendPerShare) &&
    isOptionalString(value.sector) &&
    isOptionalString(value.memo) &&
    isOptionalString(value.priceUpdatedAt) &&
    typeof value.addedAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isValidSnapshotPoint(value: unknown): value is PortfolioSnapshotPoint {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.date === "string" &&
    isFiniteNumber(value.totalValueJpy) &&
    isFiniteNumber(value.totalCostJpy) &&
    isFiniteNumber(value.totalPnlJpy) &&
    isPositiveFinite(value.usdJpyRate)
  );
}

function isValidImportHistoryItem(value: unknown): value is ImportHistoryItem {
  if (!isPlainObject(value)) return false;
  const modeOk =
    value.mode === undefined ||
    value.mode === "merge" ||
    value.mode === "replace";
  return (
    typeof value.id === "string" &&
    typeof value.importedAt === "string" &&
    typeof value.fileName === "string" &&
    typeof value.kind === "string" &&
    VALID_IMPORT_KINDS.has(value.kind as CsvImportKind) &&
    typeof value.encoding === "string" &&
    isNonNegativeFinite(value.importedCount) &&
    isNonNegativeFinite(value.skippedCount) &&
    isNonNegativeFinite(value.errorCount) &&
    modeOk
  );
}

function isValidDividendForecast(value: unknown): value is DividendForecast {
  if (!isPlainObject(value)) return false;
  const monthsOk =
    Array.isArray(value.paymentMonths) &&
    value.paymentMonths.every((m) => isFiniteNumber(m) && m >= 1 && m <= 12);
  let monthlyAmountsOk = true;
  if (value.monthlyAmounts !== undefined) {
    if (!isPlainObject(value.monthlyAmounts)) {
      monthlyAmountsOk = false;
    } else {
      for (const [k, v] of Object.entries(value.monthlyAmounts)) {
        if (!isSafeRecordKey(k) || !isFiniteNumber(v)) {
          monthlyAmountsOk = false;
          break;
        }
      }
    }
  }
  const sourceOk =
    value.source === undefined ||
    (typeof value.source === "string" &&
      VALID_FORECAST_SOURCES.has(value.source as DividendForecastSource));
  return (
    typeof value.symbol === "string" &&
    isNonNegativeFinite(value.annualDividendPerShare) &&
    typeof value.currency === "string" &&
    VALID_CURRENCIES.has(value.currency as Currency) &&
    monthsOk &&
    monthlyAmountsOk &&
    isOptionalString(value.note) &&
    sourceOk &&
    isOptionalString(value.sourceLabel) &&
    (value.noDividend === undefined || typeof value.noDividend === "boolean") &&
    isOptionalString(value.fetchedAt) &&
    typeof value.updatedAt === "string"
  );
}

function isValidSymbolNote(value: unknown): value is SymbolNote {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.symbolKey === "string" &&
    isOptionalString(value.thesis) &&
    isOptionalFiniteNumber(value.targetPrice) &&
    isOptionalFiniteNumber(value.stopPrice) &&
    typeof value.updatedAt === "string"
  );
}

function isValidShareholderBenefit(
  value: unknown,
): value is ShareholderBenefit {
  if (!isPlainObject(value)) return false;
  const monthsOk =
    Array.isArray(value.rightsMonths) &&
    value.rightsMonths.every((m) => isFiniteNumber(m) && m >= 1 && m <= 12);
  const sourceOk =
    value.source === undefined ||
    value.source === "auto" ||
    value.source === "manual";
  return (
    typeof value.symbolKey === "string" &&
    isNonNegativeFinite(value.annualValueJpy) &&
    monthsOk &&
    typeof value.description === "string" &&
    isOptionalNonNegativeFinite(value.minShares) &&
    isOptionalString(value.longTermCondition) &&
    sourceOk &&
    typeof value.updatedAt === "string"
  );
}

function isValidStockSplitEvent(value: unknown): value is StockSplitEvent {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.date === "string" &&
    isPositiveFinite(value.ratio) &&
    (value.source === "auto" || value.source === "manual")
  );
}

function isValidSymbolEventOverride(
  value: unknown,
): value is SymbolEventOverride {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.symbolKey === "string" &&
    isOptionalString(value.nextEarningsDate) &&
    isOptionalString(value.nextExDividendDate) &&
    isOptionalString(value.memo) &&
    typeof value.updatedAt === "string"
  );
}

export function sanitizeRecordMap<T>(
  raw: unknown,
  validator: (value: unknown) => value is T,
): Record<string, T> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, T> = {};
  let count = 0;
  for (const key of Object.keys(raw)) {
    if (count >= MAX_RECORD_ENTRIES) break;
    if (!isSafeRecordKey(key)) continue;
    const entry = raw[key];
    if (!validator(entry)) continue;
    result[key] = stripForbiddenKeysDeep(entry) as T;
    count += 1;
  }
  return result;
}

export type BackupValidationResult =
  | { ok: true; payload: PortfolioBackupPayload }
  | { ok: false; error: string };

export function validateAndSanitizeBackupPayload(
  raw: unknown,
): BackupValidationResult {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: "バックアップデータの形式が不正です。",
    };
  }
  if (raw.app !== "kabu-log-folio") {
    return {
      ok: false,
      error:
        "Kabu Log Folio のバックアップJSON形式ではありません（app が一致しません）。",
    };
  }
  if (raw.version !== 1 && raw.version !== undefined) {
    return {
      ok: false,
      error: "サポートされていないバックアップバージョンです。",
    };
  }
  if (!isPlainObject(raw.data)) {
    return {
      ok: false,
      error: "バックアップ内の data が不正な形式です。",
    };
  }

  const d = raw.data;
  if (
    !Array.isArray(d.holdings) ||
    !Array.isArray(d.trades) ||
    !Array.isArray(d.dividends)
  ) {
    return {
      ok: false,
      error:
        "バックアップ内の holdings / trades / dividends が不正な形式です。",
    };
  }

  if (
    d.holdings.length > MAX_COLLECTION_ITEMS ||
    d.trades.length > MAX_COLLECTION_ITEMS ||
    d.dividends.length > MAX_COLLECTION_ITEMS
  ) {
    return {
      ok: false,
      error: "バックアップ内の件数が上限を超えています。",
    };
  }

  for (const item of d.holdings) {
    if (!isValidHoldingRecord(item)) {
      return {
        ok: false,
        error: "バックアップ内の holdings に不正なデータが含まれています。",
      };
    }
  }
  for (const item of d.trades) {
    if (!isValidTradeRecord(item)) {
      return {
        ok: false,
        error: "バックアップ内の trades に不正なデータが含まれています。",
      };
    }
  }
  for (const item of d.dividends) {
    if (!isValidDividendRecord(item)) {
      return {
        ok: false,
        error: "バックアップ内の dividends に不正なデータが含まれています。",
      };
    }
  }

  const cleanData: PortfolioBackupPayload["data"] = {
    holdings: d.holdings.map((h) => stripForbiddenKeysDeep(h) as Holding),
    trades: d.trades.map((t) => stripForbiddenKeysDeep(t) as Trade),
    dividends: d.dividends.map(
      (div) => stripForbiddenKeysDeep(div) as DividendRecord,
    ),
    dividendForecasts: sanitizeRecordMap(
      d.dividendForecasts,
      isValidDividendForecast,
    ),
    symbolNotes: sanitizeRecordMap(d.symbolNotes, isValidSymbolNote),
    importHistory: Array.isArray(d.importHistory)
      ? d.importHistory
          .slice(0, MAX_COLLECTION_ITEMS)
          .filter(isValidImportHistoryItem)
          .map((item) => stripForbiddenKeysDeep(item) as ImportHistoryItem)
      : [],
    usdJpyRate: isPositiveFinite(d.usdJpyRate) ? d.usdJpyRate : 150,
    dataMode:
      typeof d.dataMode === "string" &&
      VALID_DATA_MODES.has(d.dataMode as DataMode)
        ? (d.dataMode as DataMode)
        : d.holdings.length === 0 &&
            d.trades.length === 0 &&
            d.dividends.length === 0
          ? "empty"
          : "real",
  };

  if (Object.hasOwn(d, "shareholderBenefits") && d.shareholderBenefits !== undefined) {
    cleanData.shareholderBenefits = sanitizeRecordMap(
      d.shareholderBenefits,
      isValidShareholderBenefit,
    );
  }

  if (Object.hasOwn(d, "stockSplits") && d.stockSplits !== undefined) {
    const cleanSplits: Record<string, StockSplitEvent[]> = {};
    if (isPlainObject(d.stockSplits)) {
      let count = 0;
      for (const key of Object.keys(d.stockSplits)) {
        if (count >= MAX_RECORD_ENTRIES) break;
        if (!isSafeRecordKey(key)) continue;
        const list = d.stockSplits[key];
        if (!Array.isArray(list)) continue;
        const validList = list
          .slice(0, 500)
          .filter(isValidStockSplitEvent)
          .map((ev) => stripForbiddenKeysDeep(ev) as StockSplitEvent);
        if (validList.length > 0) {
          cleanSplits[key] = validList;
          count += 1;
        }
      }
    }
    cleanData.stockSplits = cleanSplits;
  }

  if (Object.hasOwn(d, "symbolEvents") && d.symbolEvents !== undefined) {
    cleanData.symbolEvents = sanitizeRecordMap(
      d.symbolEvents,
      isValidSymbolEventOverride,
    );
  }

  if (Object.hasOwn(d, "watchlist") && d.watchlist !== undefined) {
    if (!Array.isArray(d.watchlist) || d.watchlist.length > MAX_COLLECTION_ITEMS) {
      return {
        ok: false,
        error: "バックアップ内の watchlist が不正な形式です。",
      };
    }
    for (const item of d.watchlist) {
      if (!isValidWatchlistItem(item)) {
        return {
          ok: false,
          error: "バックアップ内の watchlist に不正なデータが含まれています。",
        };
      }
    }
    cleanData.watchlist = d.watchlist.map(
      (w) => stripForbiddenKeysDeep(w) as WatchlistItem,
    );
  }

  if (Object.hasOwn(d, "dailySnapshots") && d.dailySnapshots !== undefined) {
    cleanData.dailySnapshots = Array.isArray(d.dailySnapshots)
      ? d.dailySnapshots
          .slice(0, MAX_COLLECTION_ITEMS)
          .filter(isValidSnapshotPoint)
          .map((p) => stripForbiddenKeysDeep(p) as PortfolioSnapshotPoint)
      : [];
  }

  if (Object.hasOwn(d, "nisaConfig") && d.nisaConfig !== undefined) {
    const cleanNisa: NisaQuotaConfig = {};
    if (isPlainObject(d.nisaConfig)) {
      if (isFiniteNumber(d.nisaConfig.targetYear)) {
        cleanNisa.targetYear = Math.floor(d.nisaConfig.targetYear);
      }
      if (isFiniteNumber(d.nisaConfig.manualAnnualGrowthJpy)) {
        cleanNisa.manualAnnualGrowthJpy = d.nisaConfig.manualAnnualGrowthJpy;
      }
      if (isFiniteNumber(d.nisaConfig.manualAnnualTsumitateJpy)) {
        cleanNisa.manualAnnualTsumitateJpy =
          d.nisaConfig.manualAnnualTsumitateJpy;
      }
      if (isFiniteNumber(d.nisaConfig.manualLifetimeGrowthAdjustmentJpy)) {
        cleanNisa.manualLifetimeGrowthAdjustmentJpy =
          d.nisaConfig.manualLifetimeGrowthAdjustmentJpy;
      }
      if (isFiniteNumber(d.nisaConfig.manualLifetimeTsumitateAdjustmentJpy)) {
        cleanNisa.manualLifetimeTsumitateAdjustmentJpy =
          d.nisaConfig.manualLifetimeTsumitateAdjustmentJpy;
      }
    }
    cleanData.nisaConfig = cleanNisa;
  }

  if (Object.hasOwn(d, "usdJpyPrevClose") && d.usdJpyPrevClose !== undefined) {
    if (isPositiveFinite(d.usdJpyPrevClose)) {
      cleanData.usdJpyPrevClose = d.usdJpyPrevClose;
    }
  }

  if (Object.hasOwn(d, "settings") && d.settings !== undefined) {
    if (isPlainObject(d.settings)) {
      const cleanSettings: NonNullable<PortfolioBackupPayload["data"]["settings"]> = {};
      if (
        typeof d.settings.themeMode === "string" &&
        VALID_THEME_MODES.has(d.settings.themeMode as ThemeMode)
      ) {
        cleanSettings.themeMode = d.settings.themeMode as ThemeMode;
      }
      if (
        typeof d.settings.colorMode === "string" &&
        VALID_COLOR_MODES.has(d.settings.colorMode as ColorMode)
      ) {
        cleanSettings.colorMode = d.settings.colorMode as ColorMode;
      }
      if (typeof d.settings.privacyMode === "boolean") {
        cleanSettings.privacyMode = d.settings.privacyMode;
      }
      if (typeof d.settings.dividendIncludeFunds === "boolean") {
        cleanSettings.dividendIncludeFunds = d.settings.dividendIncludeFunds;
      }
      cleanData.settings = cleanSettings;
    }
  }

  if (Object.hasOwn(d, "viewState") && d.viewState !== undefined) {
    cleanData.viewState = sanitizeViewStates(d.viewState);
  }

  const exportedAt =
    typeof raw.exportedAt === "string"
      ? raw.exportedAt
      : new Date().toISOString();

  return {
    ok: true,
    payload: {
      version: 1,
      app: "kabu-log-folio",
      exportedAt,
      data: cleanData,
    },
  };
}
