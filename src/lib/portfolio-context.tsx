"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  deriveAcquisitionFxRates,
  evaluateHolding,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
  getHoldingKey,
} from "./format";
import {
  DEFAULT_USD_JPY_PREV_CLOSE,
  DEFAULT_USD_JPY_RATE,
  INITIAL_DAILY_SNAPSHOTS,
  INITIAL_DIVIDENDS,
  INITIAL_DIVIDEND_FORECASTS,
  INITIAL_HOLDINGS,
  INITIAL_IMPORT_HISTORY,
  INITIAL_SHAREHOLDER_BENEFITS,
  INITIAL_SYMBOL_NOTES,
  INITIAL_TRADES,
  INITIAL_WATCHLIST,
} from "./mock-data";
import {
  MAX_BACKUP_FILE_BYTES,
  getOwnRecordValue,
  isSafeRecordKey,
  isValidDividendRecord,
  isValidHoldingRecord,
  isValidTradeRecord,
  validateAndSanitizeBackupPayload,
} from "./backup-validation";
import { resolveFundCode } from "./fund-nav";
import {
  clearAllGenerationSnapshots,
  deleteGenerationSnapshot,
  saveGenerationSnapshot,
} from "./snapshot-db";
import {
  applyTradeToHoldings,
  type HoldingSyncOutcome,
} from "./trade-sync";
import {
  readAllViewStates,
  restoreAllViewStates,
} from "./use-persistent-state";
import {
  storageService,
  type WritePortfolioOptions,
} from "./storage-service";
import type {
  DataMode,
  DividendForecast,
  DividendRecord,
  Holding,
  ImportHistoryItem,
  LastImportUndo,
  LiveQuoteItem,
  LocalGenerationSnapshot,
  NisaQuotaConfig,
  PortfolioBackupPayload,
  PortfolioSnapshotPoint,
  ShareholderBenefit,
  StockSplitEvent,
  SymbolEventOverride,
  SymbolNote,
  ThemeMode,
  ColorMode,
  Trade,
  WatchlistItem,
} from "./types";

const MAX_DAILY_SNAPSHOTS = 1095; // ~3 years

interface PortfolioState {
  holdings: Holding[];
  trades: Trade[];
  dividends: DividendRecord[];
  dividendForecasts: Record<string, DividendForecast>;
  symbolNotes: Record<string, SymbolNote>;
  shareholderBenefits: Record<string, ShareholderBenefit>;
  stockSplits: Record<string, StockSplitEvent[]>;
  symbolEvents: Record<string, SymbolEventOverride>;
  watchlist: WatchlistItem[];
  dailySnapshots: PortfolioSnapshotPoint[];
  nisaConfig: NisaQuotaConfig;
  importHistory: ImportHistoryItem[];
  lastImportUndo: LastImportUndo | null;
  usdJpyRate: number;
  usdJpyPrevClose: number | null;
  lastQuotesUpdatedAt: string | null;
  lastJsonBackupAt: string | null;
  backupReminderDismissedAt: string | null;
  lastPortfolioMutationAt: string | null;
  unsavedChangeCount: number;
  unsavedChangeSummary: string | null;
  privacyMode: boolean;
  themeMode: ThemeMode;
  colorMode: ColorMode;
  dataMode: DataMode;
  dividendIncludeFunds: boolean; // Dividends page: include mutual funds (FUND) in totals/charts/lists
}

const CLEAR_BACKUP_DIRTY = {
  lastPortfolioMutationAt: null as string | null,
  unsavedChangeCount: 0,
  unsavedChangeSummary: null as string | null,
};

function withBackupDirty(
  current: PortfolioState,
  summary: string,
): Pick<
  PortfolioState,
  "lastPortfolioMutationAt" | "unsavedChangeCount" | "unsavedChangeSummary"
> {
  return {
    lastPortfolioMutationAt: new Date().toISOString(),
    unsavedChangeCount: current.unsavedChangeCount + 1,
    unsavedChangeSummary: summary,
  };
}

const DEFAULT_STATE: PortfolioState = {
  holdings: INITIAL_HOLDINGS,
  trades: INITIAL_TRADES,
  dividends: INITIAL_DIVIDENDS,
  dividendForecasts: INITIAL_DIVIDEND_FORECASTS,
  symbolNotes: INITIAL_SYMBOL_NOTES,
  shareholderBenefits: INITIAL_SHAREHOLDER_BENEFITS,
  stockSplits: {},
  symbolEvents: {},
  watchlist: INITIAL_WATCHLIST,
  dailySnapshots: INITIAL_DAILY_SNAPSHOTS,
  nisaConfig: {},
  importHistory: INITIAL_IMPORT_HISTORY,
  lastImportUndo: null,
  usdJpyRate: DEFAULT_USD_JPY_RATE,
  usdJpyPrevClose: DEFAULT_USD_JPY_PREV_CLOSE,
  lastQuotesUpdatedAt: null,
  lastJsonBackupAt: null,
  backupReminderDismissedAt: null,
  ...CLEAR_BACKUP_DIRTY,
  privacyMode: false,
  themeMode: "system",
  colorMode: "default",
  dataMode: "sample",
  dividendIncludeFunds: true,
};

let cachedClientState: PortfolioState | null = null;
const listeners = new Set<() => void>();

let snapshotRevisionCounter = 0;
const snapshotListeners = new Set<() => void>();

function emitChange() {
  listeners.forEach((listener) => listener());
}

function emitSnapshotChange() {
  snapshotRevisionCounter += 1;
  snapshotListeners.forEach((listener) => listener());
}

function subscribeSnapshotRevision(listener: () => void) {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

function getSnapshotRevision(): number {
  return snapshotRevisionCounter;
}

function getServerSnapshotRevision(): number {
  return 0;
}

function computeSnapshotPoint(
  holdings: Holding[],
  trades: Trade[],
  usdJpyRate: number,
  dateIso: string,
): PortfolioSnapshotPoint | null {
  if (holdings.length === 0) return null;
  const derivedFxMap = deriveAcquisitionFxRates(trades);
  let totalValueJpy = 0;
  let totalCostJpy = 0;
  for (const h of holdings) {
    const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
    const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
    totalValueJpy += val.marketValueJpy;
    totalCostJpy += val.costJpy;
  }
  totalValueJpy = Math.round(totalValueJpy);
  totalCostJpy = Math.round(totalCostJpy);
  return {
    date: dateIso,
    totalValueJpy,
    totalCostJpy,
    totalPnlJpy: totalValueJpy - totalCostJpy,
    usdJpyRate,
  };
}

function upsertDailySnapshotList(
  existing: PortfolioSnapshotPoint[],
  point: PortfolioSnapshotPoint | null,
): PortfolioSnapshotPoint[] {
  if (!point) return existing;
  const filtered = existing.filter((p) => p.date !== point.date);
  filtered.push(point);
  filtered.sort((a, b) => a.date.localeCompare(b.date));
  if (filtered.length > MAX_DAILY_SNAPSHOTS) {
    return filtered.slice(filtered.length - MAX_DAILY_SNAPSHOTS);
  }
  return filtered;
}

function buildBackupPayloadFromState(
  current: PortfolioState,
): PortfolioBackupPayload {
  return {
    version: 1,
    app: "kabu-log-folio",
    exportedAt: new Date().toISOString(),
    data: {
      holdings: current.holdings,
      trades: current.trades,
      dividends: current.dividends,
      dividendForecasts: current.dividendForecasts,
      symbolNotes: current.symbolNotes,
      shareholderBenefits: current.shareholderBenefits,
      stockSplits: current.stockSplits,
      symbolEvents: current.symbolEvents,
      watchlist: current.watchlist,
      dailySnapshots: current.dailySnapshots,
      nisaConfig: current.nisaConfig,
      importHistory: current.importHistory,
      usdJpyRate: current.usdJpyRate,
      usdJpyPrevClose: current.usdJpyPrevClose ?? undefined,
      dataMode: current.dataMode,
      settings: {
        themeMode: current.themeMode,
        colorMode: current.colorMode,
        privacyMode: current.privacyMode,
        dividendIncludeFunds: current.dividendIncludeFunds,
      },
      viewState: readAllViewStates(),
    },
  };
}

function recordAutoGeneration(reason: string, stateSnapshot: PortfolioState) {
  void saveGenerationSnapshot(
    reason,
    buildBackupPayloadFromState(stateSnapshot),
  ).then((saved) => {
    if (saved) emitSnapshotChange();
  });
}

function createUndoSnapshot(
  current: PortfolioState,
  historyItem: ImportHistoryItem,
): LastImportUndo {
  return {
    historyItemId: historyItem.id,
    fileName: historyItem.fileName,
    kind: historyItem.kind,
    previousHoldings: current.holdings,
    previousTrades: current.trades,
    previousDividends: current.dividends,
    previousDividendForecasts: current.dividendForecasts,
    previousImportHistory: current.importHistory,
    previousDataMode: current.dataMode,
  };
}

function sanitizeDictionaryKeys<T>(
  raw: Record<string, T>,
): Record<string, T> {
  const clean: Record<string, T> = {};
  for (const key of Object.keys(raw)) {
    if (!isSafeRecordKey(key)) continue;
    clean[key] = raw[key];
  }
  return clean;
}

function readClientState(): PortfolioState {
  if (cachedClientState !== null) return cachedClientState;
  if (typeof window === "undefined") return DEFAULT_STATE;

  try {
    const raw = storageService.readPortfolioRaw();
    if (!raw) {
      cachedClientState = DEFAULT_STATE;
      return cachedClientState;
    }
    const parsed = JSON.parse(raw) as Partial<PortfolioState>;
    const holdings = Array.isArray(parsed.holdings)
      ? parsed.holdings.filter(isValidHoldingRecord)
      : INITIAL_HOLDINGS;
    const trades = Array.isArray(parsed.trades)
      ? parsed.trades.filter(isValidTradeRecord)
      : INITIAL_TRADES;
    const importHistory = Array.isArray(parsed.importHistory)
      ? parsed.importHistory
      : INITIAL_IMPORT_HISTORY;
    const dataMode: DataMode =
      parsed.dataMode === "sample" ||
      parsed.dataMode === "real" ||
      parsed.dataMode === "empty"
        ? parsed.dataMode
        : holdings.length === 0 && trades.length === 0
          ? "empty"
          : "real";

    const dividends = Array.isArray(parsed.dividends)
      ? parsed.dividends.filter(isValidDividendRecord)
      : dataMode === "sample"
        ? INITIAL_DIVIDENDS
        : [];

    const dividendForecasts =
      parsed.dividendForecasts &&
      typeof parsed.dividendForecasts === "object" &&
      !Array.isArray(parsed.dividendForecasts)
        ? sanitizeDictionaryKeys(parsed.dividendForecasts)
        : dataMode === "sample"
          ? INITIAL_DIVIDEND_FORECASTS
          : {};

    const symbolNotes =
      parsed.symbolNotes &&
      typeof parsed.symbolNotes === "object" &&
      !Array.isArray(parsed.symbolNotes)
        ? sanitizeDictionaryKeys(parsed.symbolNotes)
        : dataMode === "sample"
          ? INITIAL_SYMBOL_NOTES
          : {};

    const shareholderBenefits =
      parsed.shareholderBenefits &&
      typeof parsed.shareholderBenefits === "object" &&
      !Array.isArray(parsed.shareholderBenefits)
        ? sanitizeDictionaryKeys(parsed.shareholderBenefits)
        : dataMode === "sample"
          ? INITIAL_SHAREHOLDER_BENEFITS
          : {};

    const stockSplits =
      parsed.stockSplits &&
      typeof parsed.stockSplits === "object" &&
      !Array.isArray(parsed.stockSplits)
        ? sanitizeDictionaryKeys(parsed.stockSplits)
        : {};

    const symbolEvents =
      parsed.symbolEvents &&
      typeof parsed.symbolEvents === "object" &&
      !Array.isArray(parsed.symbolEvents)
        ? sanitizeDictionaryKeys(parsed.symbolEvents)
        : {};

    const watchlist = Array.isArray(parsed.watchlist)
      ? parsed.watchlist
      : dataMode === "sample"
        ? INITIAL_WATCHLIST
        : [];

    const dailySnapshots = Array.isArray(parsed.dailySnapshots)
      ? parsed.dailySnapshots
      : dataMode === "sample"
        ? INITIAL_DAILY_SNAPSHOTS
        : [];

    const nisaConfig: NisaQuotaConfig =
      parsed.nisaConfig &&
      typeof parsed.nisaConfig === "object" &&
      !Array.isArray(parsed.nisaConfig)
        ? parsed.nisaConfig
        : {};

    const lastImportUndo =
      parsed.lastImportUndo &&
      typeof parsed.lastImportUndo === "object" &&
      typeof parsed.lastImportUndo.historyItemId === "string"
        ? parsed.lastImportUndo
        : null;

    const themeMode: ThemeMode =
      parsed.themeMode === "light" ||
      parsed.themeMode === "dark" ||
      parsed.themeMode === "system"
        ? parsed.themeMode
        : "system";

    const colorMode: ColorMode =
      parsed.colorMode === "jp" || parsed.colorMode === "cvd"
        ? parsed.colorMode
        : "default";

    cachedClientState = {
      holdings,
      trades,
      dividends,
      dividendForecasts,
      symbolNotes,
      shareholderBenefits,
      stockSplits,
      symbolEvents,
      watchlist,
      dailySnapshots,
      nisaConfig,
      importHistory,
      lastImportUndo,
      usdJpyRate:
        typeof parsed.usdJpyRate === "number" && parsed.usdJpyRate > 0
          ? parsed.usdJpyRate
          : DEFAULT_USD_JPY_RATE,
      usdJpyPrevClose:
        typeof parsed.usdJpyPrevClose === "number" &&
        parsed.usdJpyPrevClose > 0
          ? parsed.usdJpyPrevClose
          : dataMode === "sample"
            ? DEFAULT_USD_JPY_PREV_CLOSE
            : null,
      lastQuotesUpdatedAt:
        typeof parsed.lastQuotesUpdatedAt === "string"
          ? parsed.lastQuotesUpdatedAt
          : null,
      lastJsonBackupAt:
        typeof parsed.lastJsonBackupAt === "string"
          ? parsed.lastJsonBackupAt
          : null,
      backupReminderDismissedAt:
        typeof parsed.backupReminderDismissedAt === "string"
          ? parsed.backupReminderDismissedAt
          : null,
      lastPortfolioMutationAt:
        typeof parsed.lastPortfolioMutationAt === "string"
          ? parsed.lastPortfolioMutationAt
          : null,
      unsavedChangeCount:
        typeof parsed.unsavedChangeCount === "number" &&
        Number.isFinite(parsed.unsavedChangeCount) &&
        parsed.unsavedChangeCount >= 0
          ? Math.floor(parsed.unsavedChangeCount)
          : 0,
      unsavedChangeSummary:
        typeof parsed.unsavedChangeSummary === "string"
          ? parsed.unsavedChangeSummary
          : null,
      privacyMode: Boolean(parsed.privacyMode),
      themeMode,
      colorMode,
      dataMode,
      dividendIncludeFunds:
        typeof parsed.dividendIncludeFunds === "boolean"
          ? parsed.dividendIncludeFunds
          : true,
    };
    return cachedClientState;
  } catch {
    cachedClientState = DEFAULT_STATE;
    return cachedClientState;
  }
}

function writeClientState(
  nextState: PortfolioState,
  options?: WritePortfolioOptions,
) {
  cachedClientState = nextState;
  if (typeof window !== "undefined") {
    const saved = storageService.writePortfolioRaw(
      JSON.stringify(nextState),
      nextState.themeMode,
      options,
    );
    if (!saved && nextState.lastImportUndo) {
      // If quota exceeded due to undo snapshot, retry without undo snapshot
      const compact = { ...nextState, lastImportUndo: null };
      cachedClientState = compact;
      storageService.writePortfolioRaw(
        JSON.stringify(compact),
        compact.themeMode,
        options,
      );
    }
  }
  emitChange();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const unsubscribeStorage = storageService.subscribePortfolioStorage(() => {
    cachedClientState = null;
    listener();
  });
  return () => {
    listeners.delete(listener);
    unsubscribeStorage();
  };
}

function getServerSnapshot(): PortfolioState {
  return DEFAULT_STATE;
}

export type BackupImportResult =
  | {
      ok: true;
      counts: {
        holdings: number;
        trades: number;
        dividends: number;
        symbolNotes: number;
        watchlist: number;
        restoredSettings: boolean;
        viewStateCount: number;
      };
    }
  | { ok: false; error: string };

interface PortfolioContextValue extends PortfolioState {
  snapshotRevision: number;
  setUsdJpyRate: (rate: number) => void;
  togglePrivacyMode: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  setColorMode: (mode: ColorMode) => void;
  setDividendIncludeFunds: (include: boolean) => void;
  updateHoldingAvgFxRate: (holdingId: string, avgFxRate?: number) => void;
  applyLiveQuotes: (
    quotes: LiveQuoteItem[],
    nextUsdJpyRate?: number,
    fetchedAt?: string,
    nextUsdJpyPrevClose?: number,
  ) => {
    updatedHoldingsCount: number;
    updatedWatchlistCount: number;
    updatedFx: boolean;
  };
  applySectorUpdates: (
    updates: Array<{ key: string; sector: string }>,
    options?: { overwriteExisting?: boolean },
  ) => { updatedHoldingsCount: number; updatedWatchlistCount: number };
  addHolding: (holding: Holding) => void;
  updateHolding: (holding: Holding) => void;
  deleteHolding: (holdingId: string) => void;
  addTrade: (
    trade: Trade,
    options?: { syncHolding?: boolean },
  ) => HoldingSyncOutcome | null;
  updateTrade: (trade: Trade) => void;
  deleteTrade: (tradeId: string) => void;
  upsertSymbolNote: (note: SymbolNote) => void;
  deleteSymbolNote: (symbolKey: string) => void;
  upsertShareholderBenefit: (benefit: ShareholderBenefit) => void;
  mergeShareholderBenefits: (
    benefits: ShareholderBenefit[],
    options?: { overwriteManual?: boolean },
  ) => { appliedCount: number; skippedManualCount: number };
  deleteShareholderBenefit: (symbolKey: string) => void;
  addStockSplit: (symbolKey: string, split: StockSplitEvent) => void;
  deleteStockSplit: (symbolKey: string, splitId: string) => void;
  upsertSymbolEvent: (ev: SymbolEventOverride) => void;
  deleteSymbolEvent: (symbolKey: string) => void;
  addWatchlistItem: (item: WatchlistItem) => void;
  updateWatchlistItem: (item: WatchlistItem) => void;
  deleteWatchlistItem: (id: string) => void;
  recordTodaySnapshot: () => void;
  updateNisaConfig: (patch: Partial<NisaQuotaConfig>) => void;
  importTrades: (newTrades: Trade[], historyItem: ImportHistoryItem) => void;
  importHoldings: (
    newHoldings: Holding[],
    mode: "merge" | "replace",
    historyItem: ImportHistoryItem,
  ) => void;
  importDividends: (
    newDividends: DividendRecord[],
    historyItem: ImportHistoryItem,
  ) => void;
  undoLastImport: () => boolean;
  addDividend: (record: DividendRecord) => void;
  deleteDividend: (id: string) => void;
  upsertDividendForecast: (forecast: DividendForecast) => void;
  mergeDividendForecasts: (
    forecasts: DividendForecast[],
    options?: { overwriteManual?: boolean },
  ) => { appliedCount: number; skippedManualCount: number };
  deleteDividendForecast: (symbolKey: string) => void;
  exportBackupJson: () => string;
  importBackupJson: (rawJson: string) => BackupImportResult;
  getCurrentBackupPayload: () => PortfolioBackupPayload;
  applyRemoteSyncPayload: (
    payload: PortfolioBackupPayload,
    remoteUpdatedAt: number,
  ) => BackupImportResult;
  dismissBackupReminder: () => void;
  createManualSnapshot: (label?: string) => Promise<boolean>;
  restoreGenerationSnapshot: (
    snapshot: LocalGenerationSnapshot,
  ) => BackupImportResult;
  removeGenerationSnapshot: (id: string) => Promise<void>;
  clearAllData: (options?: { clearSnapshots?: boolean }) => void;
  resetDemoData: () => void;
}

const PortfolioContext = createContext<PortfolioContextValue | null>(null);

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(
    subscribe,
    readClientState,
    getServerSnapshot,
  );
  const snapshotRevision = useSyncExternalStore(
    subscribeSnapshotRevision,
    getSnapshotRevision,
    getServerSnapshotRevision,
  );

  // Sync HTML .dark class and theme-color meta with themeMode
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const applyTheme = () => {
      const isDark =
        state.themeMode === "dark" ||
        (state.themeMode === "system" && media.matches);
      root.classList.toggle("dark", isDark);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute("content", isDark ? "#0f172a" : "#ffffff");
      }
    };

    applyTheme();
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [state.themeMode]);

  // Sync gain/loss color scheme (data attribute switches CSS variables)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    if (state.colorMode === "default") {
      root.removeAttribute("data-color-mode");
    } else {
      root.setAttribute("data-color-mode", state.colorMode);
    }
    try {
      // Mirrored outside the portfolio JSON so the init script can avoid a flash
      window.localStorage.setItem("kabu-log-folio:color-mode", state.colorMode);
    } catch {
      // ignore storage errors
    }
  }, [state.colorMode]);

  // Automatically record/refresh today's portfolio valuation snapshot locally
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (state.holdings.length === 0) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    const point = computeSnapshotPoint(
      state.holdings,
      state.trades,
      state.usdJpyRate,
      todayIso,
    );
    if (!point) return;
    const existingToday = state.dailySnapshots.find((p) => p.date === todayIso);
    if (
      existingToday &&
      existingToday.totalValueJpy === point.totalValueJpy &&
      existingToday.totalCostJpy === point.totalCostJpy
    ) {
      return;
    }
    const current = readClientState();
    writeClientState(
      {
        ...current,
        dailySnapshots: upsertDailySnapshotList(current.dailySnapshots, point),
      },
      current.dataMode === "sample" ? { touchUpdatedAt: false } : undefined,
    );
  }, [state.holdings, state.trades, state.usdJpyRate, state.dailySnapshots]);

  const setUsdJpyRate = useCallback((rate: number) => {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const current = readClientState();
    writeClientState({
      ...current,
      usdJpyRate: Number(rate.toFixed(2)),
      usdJpyPrevClose: null,
    });
  }, []);

  const togglePrivacyMode = useCallback(() => {
    const current = readClientState();
    writeClientState({ ...current, privacyMode: !current.privacyMode });
  }, []);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    const current = readClientState();
    writeClientState({ ...current, themeMode: mode });
  }, []);

  const setColorMode = useCallback((mode: ColorMode) => {
    const current = readClientState();
    if (current.colorMode === mode) return;
    writeClientState({ ...current, colorMode: mode });
  }, []);

  const setDividendIncludeFunds = useCallback((include: boolean) => {
    const current = readClientState();
    if (current.dividendIncludeFunds === include) return;
    writeClientState({ ...current, dividendIncludeFunds: include });
  }, []);

  const updateHoldingAvgFxRate = useCallback(
    (holdingId: string, avgFxRate?: number) => {
      const current = readClientState();
      const nextRate =
        typeof avgFxRate === "number" &&
        Number.isFinite(avgFxRate) &&
        avgFxRate > 0
          ? Number(avgFxRate.toFixed(2))
          : undefined;
      writeClientState({
        ...current,
        ...withBackupDirty(current, "取得為替レートを変更"),
        holdings: current.holdings.map((h) =>
          h.id === holdingId ? { ...h, avgFxRate: nextRate } : h,
        ),
      });
    },
    [],
  );

  const applyLiveQuotes = useCallback(
    (
      quotes: LiveQuoteItem[],
      nextUsdJpyRate?: number,
      fetchedAt?: string,
      nextUsdJpyPrevClose?: number,
    ): {
      updatedHoldingsCount: number;
      updatedWatchlistCount: number;
      updatedFx: boolean;
    } => {
      const current = readClientState();
      const timestamp = fetchedAt ?? new Date().toISOString();
      const todayIso = timestamp.slice(0, 10);

      const quoteByKey = new Map<string, LiveQuoteItem>();
      for (const q of quotes) {
        if (q.status === "ok" && typeof q.price === "number" && q.price > 0) {
          quoteByKey.set(`${q.market}|${q.symbol.trim().toUpperCase()}`, q);
        }
      }

      let updatedHoldingsCount = 0;
      const nextHoldings = current.holdings.map((h) => {
        const lookupSymbol =
          h.market === "FUND"
            ? resolveFundCode(h)
            : h.symbol.trim().toUpperCase();
        if (!lookupSymbol) return h;
        const matched = quoteByKey.get(`${h.market}|${lookupSymbol}`);
        if (!matched || typeof matched.price !== "number") return h;
        updatedHoldingsCount += 1;
        return {
          ...h,
          currentPrice: matched.price,
          prevClose:
            typeof matched.prevClose === "number" && matched.prevClose > 0
              ? matched.prevClose
              : h.prevClose,
          priceUpdatedAt: matched.marketTime ?? timestamp,
          updatedAt: todayIso,
        };
      });

      let updatedWatchlistCount = 0;
      const nextWatchlist = current.watchlist.map((w) => {
        const lookupSymbol =
          w.market === "FUND"
            ? resolveFundCode(w)
            : w.symbol.trim().toUpperCase();
        if (!lookupSymbol) return w;
        const matched = quoteByKey.get(`${w.market}|${lookupSymbol}`);
        if (!matched || typeof matched.price !== "number") return w;
        updatedWatchlistCount += 1;
        return {
          ...w,
          currentPrice: matched.price,
          prevClose:
            typeof matched.prevClose === "number" && matched.prevClose > 0
              ? matched.prevClose
              : w.prevClose,
          priceUpdatedAt: matched.marketTime ?? timestamp,
          updatedAt: todayIso,
        };
      });

      const updatedFx =
        typeof nextUsdJpyRate === "number" &&
        Number.isFinite(nextUsdJpyRate) &&
        nextUsdJpyRate > 0;

      const finalFx = updatedFx
        ? Number(nextUsdJpyRate.toFixed(2))
        : current.usdJpyRate;

      const finalFxPrevClose = updatedFx
        ? typeof nextUsdJpyPrevClose === "number" &&
          Number.isFinite(nextUsdJpyPrevClose) &&
          nextUsdJpyPrevClose > 0
          ? Number(nextUsdJpyPrevClose.toFixed(2))
          : null
        : current.usdJpyPrevClose;

      if (
        updatedHoldingsCount > 0 ||
        updatedWatchlistCount > 0 ||
        updatedFx
      ) {
        const snapPoint = computeSnapshotPoint(
          nextHoldings,
          current.trades,
          finalFx,
          todayIso,
        );
        writeClientState({
          ...current,
          holdings: nextHoldings,
          watchlist: nextWatchlist,
          dailySnapshots: upsertDailySnapshotList(
            current.dailySnapshots,
            snapPoint,
          ),
          usdJpyRate: finalFx,
          usdJpyPrevClose: finalFxPrevClose,
          lastQuotesUpdatedAt: timestamp,
        });
      }

      return { updatedHoldingsCount, updatedWatchlistCount, updatedFx };
    },
    [],
  );

  const applySectorUpdates = useCallback(
    (
      updates: Array<{ key: string; sector: string }>,
      options?: { overwriteExisting?: boolean },
    ): { updatedHoldingsCount: number; updatedWatchlistCount: number } => {
      const current = readClientState();
      const sectorMap = new Map<string, string>();
      for (const item of updates) {
        if (item.key && item.sector.trim()) {
          sectorMap.set(item.key, item.sector.trim());
        }
      }
      if (sectorMap.size === 0) {
        return { updatedHoldingsCount: 0, updatedWatchlistCount: 0 };
      }

      const overwrite = Boolean(options?.overwriteExisting);
      let updatedHoldingsCount = 0;
      const nextHoldings = current.holdings.map((h) => {
        if (!overwrite && h.sector?.trim()) return h;
        const key = getDividendSymbolKey(h);
        const found = sectorMap.get(key);
        if (!found || found === h.sector) return h;
        updatedHoldingsCount += 1;
        return { ...h, sector: found };
      });

      let updatedWatchlistCount = 0;
      const nextWatchlist = current.watchlist.map((w) => {
        if (!overwrite && w.sector?.trim()) return w;
        const key = getDividendSymbolKey(w);
        const found = sectorMap.get(key);
        if (!found || found === w.sector) return w;
        updatedWatchlistCount += 1;
        return { ...w, sector: found };
      });

      if (updatedHoldingsCount > 0 || updatedWatchlistCount > 0) {
        recordAutoGeneration("セクター一括補完前", current);
        writeClientState({
          ...current,
          ...withBackupDirty(current, "セクター情報を更新"),
          holdings: nextHoldings,
          watchlist: nextWatchlist,
        });
      }

      return { updatedHoldingsCount, updatedWatchlistCount };
    },
    [],
  );

  const addHolding = useCallback((holding: Holding) => {
    const current = readClientState();
    writeClientState({
      ...current,
      ...withBackupDirty(current, "保有銘柄を追加"),
      holdings: [holding, ...current.holdings],
      dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
    });
  }, []);

  const updateHolding = useCallback((holding: Holding) => {
    const current = readClientState();
    writeClientState({
      ...current,
      ...withBackupDirty(current, "保有銘柄を編集"),
      holdings: current.holdings.map((h) => (h.id === holding.id ? holding : h)),
    });
  }, []);

  const deleteHolding = useCallback((holdingId: string) => {
    const current = readClientState();
    recordAutoGeneration("保有銘柄の削除前", current);
    writeClientState({
      ...current,
      ...withBackupDirty(current, "保有銘柄を削除"),
      holdings: current.holdings.filter((h) => h.id !== holdingId),
    });
  }, []);

  const addTrade = useCallback(
    (
      trade: Trade,
      options?: { syncHolding?: boolean },
    ): HoldingSyncOutcome | null => {
      const current = readClientState();
      const nextTrades = [trade, ...current.trades].sort((a, b) =>
        b.tradeDate.localeCompare(a.tradeDate),
      );

      let nextHoldings = current.holdings;
      let outcome: HoldingSyncOutcome | null = null;

      if (options?.syncHolding) {
        const derivedFxMap = deriveAcquisitionFxRates(current.trades);
        outcome = applyTradeToHoldings(
          current.holdings,
          trade,
          current.usdJpyRate,
          derivedFxMap,
        );
        nextHoldings = outcome.nextHoldings;
        if (outcome.action === "closed" || outcome.action === "updated") {
          recordAutoGeneration(
            `売買登録による保有連動前 (${trade.symbol || trade.name})`,
            current,
          );
        }
      }

      const dirtyPatch =
        outcome && outcome.action !== "unchanged"
          ? withBackupDirty(current, "売買記録から保有銘柄を更新")
          : {};

      writeClientState({
        ...current,
        ...dirtyPatch,
        holdings: nextHoldings,
        trades: nextTrades,
        dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
      });
      return outcome;
    },
    [],
  );

  const updateTrade = useCallback((trade: Trade) => {
    const current = readClientState();
    const nextTrades = current.trades
      .map((t) => (t.id === trade.id ? trade : t))
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
    writeClientState({
      ...current,
      trades: nextTrades,
    });
  }, []);

  const deleteTrade = useCallback((tradeId: string) => {
    const current = readClientState();
    recordAutoGeneration("売買記録の削除前", current);
    writeClientState({
      ...current,
      trades: current.trades.filter((t) => t.id !== tradeId),
    });
  }, []);

  const upsertSymbolNote = useCallback((note: SymbolNote) => {
    if (!isSafeRecordKey(note.symbolKey)) return;
    const current = readClientState();
    const hasContent =
      Boolean(note.thesis?.trim()) ||
      (typeof note.targetPrice === "number" && note.targetPrice > 0) ||
      (typeof note.stopPrice === "number" && note.stopPrice > 0);
    const nextNotes = { ...current.symbolNotes };
    if (hasContent) {
      nextNotes[note.symbolKey] = {
        ...note,
        thesis: note.thesis?.trim() || undefined,
      };
    } else {
      delete nextNotes[note.symbolKey];
    }
    writeClientState({
      ...current,
      symbolNotes: nextNotes,
    });
  }, []);

  const deleteSymbolNote = useCallback((symbolKey: string) => {
    if (!isSafeRecordKey(symbolKey)) return;
    const current = readClientState();
    const nextNotes = { ...current.symbolNotes };
    delete nextNotes[symbolKey];
    writeClientState({
      ...current,
      symbolNotes: nextNotes,
    });
  }, []);

  const upsertShareholderBenefit = useCallback((benefit: ShareholderBenefit) => {
    if (!isSafeRecordKey(benefit.symbolKey)) return;
    const current = readClientState();
    const hasContent =
      Boolean(benefit.description.trim()) ||
      (Number.isFinite(benefit.annualValueJpy) && benefit.annualValueJpy > 0) ||
      benefit.rightsMonths.length > 0;
    const next = { ...current.shareholderBenefits };
    if (hasContent) {
      next[benefit.symbolKey] = {
        ...benefit,
        description: benefit.description.trim(),
        longTermCondition: benefit.longTermCondition?.trim() || undefined,
      };
    } else {
      delete next[benefit.symbolKey];
    }
    writeClientState({ ...current, shareholderBenefits: next });
  }, []);

  const mergeShareholderBenefits = useCallback(
    (
      benefits: ShareholderBenefit[],
      options: { overwriteManual?: boolean } = {},
    ): { appliedCount: number; skippedManualCount: number } => {
      const overwriteManual = options.overwriteManual === true;
      const current = readClientState();
      const next = { ...current.shareholderBenefits };
      let appliedCount = 0;
      let skippedManualCount = 0;

      for (const benefit of benefits) {
        if (!isSafeRecordKey(benefit.symbolKey)) continue;
        const existing = getOwnRecordValue(next, benefit.symbolKey);
        if (existing && !overwriteManual && existing.source !== "auto") {
          skippedManualCount += 1;
          continue;
        }
        next[benefit.symbolKey] = {
          ...benefit,
          description: benefit.description.trim(),
          longTermCondition: benefit.longTermCondition?.trim() || undefined,
          source: benefit.source ?? "auto",
        };
        appliedCount += 1;
      }

      if (appliedCount > 0) {
        writeClientState({ ...current, shareholderBenefits: next });
      }
      return { appliedCount, skippedManualCount };
    },
    [],
  );

  const deleteShareholderBenefit = useCallback((symbolKey: string) => {
    if (!isSafeRecordKey(symbolKey)) return;
    const current = readClientState();
    const next = { ...current.shareholderBenefits };
    delete next[symbolKey];
    writeClientState({ ...current, shareholderBenefits: next });
  }, []);

  const addStockSplit = useCallback(
    (symbolKey: string, split: StockSplitEvent) => {
      if (!isSafeRecordKey(symbolKey)) return;
      const current = readClientState();
      const existing = getOwnRecordValue(current.stockSplits, symbolKey) ?? [];
      const nextList = [
        ...existing.filter((s) => s.id !== split.id && s.date !== split.date),
        split,
      ].sort((a, b) => a.date.localeCompare(b.date));
      writeClientState({
        ...current,
        stockSplits: {
          ...current.stockSplits,
          [symbolKey]: nextList,
        },
      });
    },
    [],
  );

  const deleteStockSplit = useCallback((symbolKey: string, splitId: string) => {
    if (!isSafeRecordKey(symbolKey)) return;
    const current = readClientState();
    const existing = getOwnRecordValue(current.stockSplits, symbolKey) ?? [];
    const nextList = existing.filter((s) => s.id !== splitId);
    const nextMap = { ...current.stockSplits };
    if (nextList.length > 0) {
      nextMap[symbolKey] = nextList;
    } else {
      delete nextMap[symbolKey];
    }
    writeClientState({ ...current, stockSplits: nextMap });
  }, []);

  const upsertSymbolEvent = useCallback((ev: SymbolEventOverride) => {
    if (!isSafeRecordKey(ev.symbolKey)) return;
    const current = readClientState();
    const hasContent =
      Boolean(ev.nextEarningsDate?.trim()) ||
      Boolean(ev.nextExDividendDate?.trim()) ||
      Boolean(ev.memo?.trim());
    const next = { ...current.symbolEvents };
    if (hasContent) {
      next[ev.symbolKey] = {
        ...ev,
        nextEarningsDate: ev.nextEarningsDate?.trim() || undefined,
        nextExDividendDate: ev.nextExDividendDate?.trim() || undefined,
        memo: ev.memo?.trim() || undefined,
      };
    } else {
      delete next[ev.symbolKey];
    }
    writeClientState({ ...current, symbolEvents: next });
  }, []);

  const deleteSymbolEvent = useCallback((symbolKey: string) => {
    if (!isSafeRecordKey(symbolKey)) return;
    const current = readClientState();
    const next = { ...current.symbolEvents };
    delete next[symbolKey];
    writeClientState({ ...current, symbolEvents: next });
  }, []);

  const addWatchlistItem = useCallback((item: WatchlistItem) => {
    const current = readClientState();
    writeClientState({
      ...current,
      ...withBackupDirty(current, "ウォッチリストを追加"),
      watchlist: [item, ...current.watchlist],
      dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
    });
  }, []);

  const updateWatchlistItem = useCallback((item: WatchlistItem) => {
    const current = readClientState();
    writeClientState({
      ...current,
      ...withBackupDirty(current, "ウォッチリストを編集"),
      watchlist: current.watchlist.map((w) => (w.id === item.id ? item : w)),
    });
  }, []);

  const deleteWatchlistItem = useCallback((id: string) => {
    const current = readClientState();
    writeClientState({
      ...current,
      ...withBackupDirty(current, "ウォッチリストを削除"),
      watchlist: current.watchlist.filter((w) => w.id !== id),
    });
  }, []);

  const recordTodaySnapshot = useCallback(() => {
    const current = readClientState();
    const todayIso = new Date().toISOString().slice(0, 10);
    const point = computeSnapshotPoint(
      current.holdings,
      current.trades,
      current.usdJpyRate,
      todayIso,
    );
    if (!point) return;
    writeClientState({
      ...current,
      dailySnapshots: upsertDailySnapshotList(current.dailySnapshots, point),
    });
  }, []);

  const updateNisaConfig = useCallback((patch: Partial<NisaQuotaConfig>) => {
    const current = readClientState();
    writeClientState({
      ...current,
      nisaConfig: {
        ...current.nisaConfig,
        ...patch,
      },
    });
  }, []);

  const importTrades = useCallback(
    (newTrades: Trade[], historyItem: ImportHistoryItem) => {
      const current = readClientState();
      recordAutoGeneration(`約定CSV取込前 (${historyItem.fileName})`, current);
      const isFromSample = current.dataMode === "sample";
      const undo = createUndoSnapshot(current, historyItem);
      const baseTrades = isFromSample ? [] : current.trades;
      const tradesById = new Map(baseTrades.map((trade) => [trade.id, trade]));
      newTrades.forEach((trade) => tradesById.set(trade.id, trade));
      const mergedTrades = [...tradesById.values()].sort((a, b) =>
        b.tradeDate.localeCompare(a.tradeDate),
      );
      writeClientState({
        ...current,
        holdings: isFromSample ? [] : current.holdings,
        trades: mergedTrades,
        dividends: isFromSample ? [] : current.dividends,
        dividendForecasts: isFromSample ? {} : current.dividendForecasts,
        watchlist: isFromSample ? [] : current.watchlist,
        dailySnapshots: isFromSample ? [] : current.dailySnapshots,
        importHistory: isFromSample
          ? [historyItem]
          : [historyItem, ...current.importHistory],
        lastImportUndo: undo,
        dataMode: "real",
      });
    },
    [],
  );

  const importHoldings = useCallback(
    (
      newHoldings: Holding[],
      mode: "merge" | "replace",
      historyItem: ImportHistoryItem,
    ) => {
      const current = readClientState();
      recordAutoGeneration(`保有CSV取込前 (${historyItem.fileName})`, current);
      const isFromSample = current.dataMode === "sample";
      const undo = createUndoSnapshot(current, historyItem);
      const baseHoldings = isFromSample ? [] : current.holdings;
      let nextHoldings: Holding[];

      if (mode === "replace" || isFromSample) {
        const prevMetaByKey = new Map<
          string,
          { avgFxRate?: number; sector?: string }
        >();
        if (!isFromSample) {
          for (const h of baseHoldings) {
            if (
              (typeof h.avgFxRate === "number" && h.avgFxRate > 0) ||
              h.sector
            ) {
              prevMetaByKey.set(getHoldingKey(h), {
                avgFxRate: h.avgFxRate,
                sector: h.sector,
              });
            }
          }
        }
        nextHoldings = newHoldings.map((incoming) => {
          const prev = prevMetaByKey.get(getHoldingKey(incoming));
          if (!prev) return incoming;
          return {
            ...incoming,
            avgFxRate: incoming.avgFxRate ?? prev.avgFxRate,
            sector: incoming.sector ?? prev.sector,
          };
        });
      } else {
        const byKey = new Map<string, Holding>();
        for (const h of baseHoldings) {
          byKey.set(getHoldingKey(h), h);
        }
        for (const incoming of newHoldings) {
          const key = getHoldingKey(incoming);
          const existing = byKey.get(key);
          byKey.set(key, {
            ...incoming,
            avgFxRate: incoming.avgFxRate ?? existing?.avgFxRate,
            sector: incoming.sector ?? existing?.sector,
          });
        }
        nextHoldings = Array.from(byKey.values());
      }

      const nextTrades = isFromSample ? [] : current.trades;
      const baseSnapshots = isFromSample ? [] : current.dailySnapshots;
      const todayPoint = computeSnapshotPoint(
        nextHoldings,
        nextTrades,
        current.usdJpyRate,
        new Date().toISOString().slice(0, 10),
      );

      writeClientState({
        ...current,
        ...withBackupDirty(current, "保有証券CSVを取込"),
        holdings: nextHoldings,
        trades: nextTrades,
        dividends: isFromSample ? [] : current.dividends,
        dividendForecasts: isFromSample ? {} : current.dividendForecasts,
        watchlist: isFromSample ? [] : current.watchlist,
        dailySnapshots: upsertDailySnapshotList(baseSnapshots, todayPoint),
        importHistory: isFromSample
          ? [historyItem]
          : [historyItem, ...current.importHistory],
        lastImportUndo: undo,
        dataMode: "real",
      });
    },
    [],
  );

  const importDividends = useCallback(
    (newDividends: DividendRecord[], historyItem: ImportHistoryItem) => {
      const current = readClientState();
      recordAutoGeneration(`配当CSV取込前 (${historyItem.fileName})`, current);
      const isFromSample = current.dataMode === "sample";
      const undo = createUndoSnapshot(current, historyItem);
      const baseDividends = isFromSample ? [] : current.dividends;
      const mergedDividends = [...newDividends, ...baseDividends].sort((a, b) =>
        b.paymentDate.localeCompare(a.paymentDate),
      );
      writeClientState({
        ...current,
        holdings: isFromSample ? [] : current.holdings,
        trades: isFromSample ? [] : current.trades,
        dividends: mergedDividends,
        dividendForecasts: isFromSample ? {} : current.dividendForecasts,
        watchlist: isFromSample ? [] : current.watchlist,
        dailySnapshots: isFromSample ? [] : current.dailySnapshots,
        importHistory: isFromSample
          ? [historyItem]
          : [historyItem, ...current.importHistory],
        lastImportUndo: undo,
        dataMode: "real",
      });
    },
    [],
  );

  const undoLastImport = useCallback((): boolean => {
    const current = readClientState();
    const undo = current.lastImportUndo;
    if (!undo) return false;
    const dirtyPatch =
      undo.kind === "SBI_HOLDINGS"
        ? withBackupDirty(current, "保有取込を取消")
        : {};
    writeClientState({
      ...current,
      ...dirtyPatch,
      holdings: undo.previousHoldings,
      trades: undo.previousTrades,
      dividends: undo.previousDividends,
      dividendForecasts: undo.previousDividendForecasts,
      importHistory: undo.previousImportHistory,
      dataMode: undo.previousDataMode,
      lastImportUndo: null,
    });
    return true;
  }, []);

  const addDividend = useCallback((record: DividendRecord) => {
    const current = readClientState();
    const nextDividends = [record, ...current.dividends].sort((a, b) =>
      b.paymentDate.localeCompare(a.paymentDate),
    );
    writeClientState({
      ...current,
      dividends: nextDividends,
      dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
    });
  }, []);

  const deleteDividend = useCallback((id: string) => {
    const current = readClientState();
    writeClientState({
      ...current,
      dividends: current.dividends.filter((d) => d.id !== id),
    });
  }, []);

  const upsertDividendForecast = useCallback((forecast: DividendForecast) => {
    if (!isSafeRecordKey(forecast.symbol)) return;
    const current = readClientState();
    writeClientState({
      ...current,
      dividendForecasts: {
        ...current.dividendForecasts,
        [forecast.symbol]: forecast,
      },
    });
  }, []);

  const mergeDividendForecasts = useCallback(
    (
      forecasts: DividendForecast[],
      options?: { overwriteManual?: boolean },
    ): { appliedCount: number; skippedManualCount: number } => {
      const current = readClientState();
      const nextForecasts = { ...current.dividendForecasts };
      let appliedCount = 0;
      let skippedManualCount = 0;

      for (const incoming of forecasts) {
        if (!isSafeRecordKey(incoming.symbol)) continue;
        const existing = getOwnRecordValue(nextForecasts, incoming.symbol);
        const isManual =
          existing &&
          (existing.source === "manual" ||
            (existing.source === undefined && current.dataMode === "real"));
        if (isManual && !options?.overwriteManual) {
          skippedManualCount += 1;
          continue;
        }
        nextForecasts[incoming.symbol] = incoming;
        appliedCount += 1;
      }

      if (appliedCount > 0) {
        writeClientState({
          ...current,
          dividendForecasts: nextForecasts,
        });
      }

      return { appliedCount, skippedManualCount };
    },
    [],
  );

  const deleteDividendForecast = useCallback((symbolKey: string) => {
    if (!isSafeRecordKey(symbolKey)) return;
    const current = readClientState();
    const nextForecasts = { ...current.dividendForecasts };
    delete nextForecasts[symbolKey];
    writeClientState({
      ...current,
      dividendForecasts: nextForecasts,
    });
  }, []);

  const applyPayloadToState = useCallback(
    (
      payload: PortfolioBackupPayload,
      reasonBeforeRestore: string,
      options?: {
        markAsBackedUp?: boolean;
        dirtyReason?: string;
        writeOptions?: WritePortfolioOptions;
      },
    ): BackupImportResult => {
      const validated = validateAndSanitizeBackupPayload(payload);
      if (!validated.ok) {
        return {
          ok: false,
          error: validated.error,
        };
      }
      const body = validated.payload.data;

      const current = readClientState();
      recordAutoGeneration(reasonBeforeRestore, current);

      const nextHoldings = body.holdings;
      const nextTrades = body.trades;
      const nextDividends = body.dividends;
      const nextForecasts = body.dividendForecasts;
      const nextNotes = body.symbolNotes;
      const nextBenefits = body.shareholderBenefits ?? {};
      const nextSplits = body.stockSplits ?? {};
      const nextEvents = body.symbolEvents ?? {};
      const nextWatchlist = body.watchlist ?? [];
      const nextSnapshots = body.dailySnapshots ?? [];
      const nextNisaConfig: NisaQuotaConfig = body.nisaConfig ?? {};
      const nextHistory = body.importHistory;
      const nextRate =
        typeof body.usdJpyRate === "number" &&
        Number.isFinite(body.usdJpyRate) &&
        body.usdJpyRate > 0
          ? Number(body.usdJpyRate.toFixed(2))
          : current.usdJpyRate;
      const nextPrevClose =
        typeof body.usdJpyPrevClose === "number" &&
        Number.isFinite(body.usdJpyPrevClose) &&
        body.usdJpyPrevClose > 0
          ? Number(body.usdJpyPrevClose.toFixed(2))
          : null;
      const nextMode: DataMode =
        body.dataMode === "sample" ||
        body.dataMode === "real" ||
        body.dataMode === "empty"
          ? body.dataMode
          : nextHoldings.length === 0 &&
              nextTrades.length === 0 &&
              nextDividends.length === 0 &&
              nextWatchlist.length === 0
            ? "empty"
            : "real";

      let restoredSettings = false;
      let nextThemeMode = current.themeMode;
      let nextColorMode = current.colorMode;
      let nextPrivacyMode = current.privacyMode;
      let nextDividendIncludeFunds = current.dividendIncludeFunds;
      if (body.settings) {
        if (
          body.settings.themeMode === "system" ||
          body.settings.themeMode === "light" ||
          body.settings.themeMode === "dark"
        ) {
          nextThemeMode = body.settings.themeMode;
          restoredSettings = true;
        }
        if (
          body.settings.colorMode === "default" ||
          body.settings.colorMode === "jp" ||
          body.settings.colorMode === "cvd"
        ) {
          nextColorMode = body.settings.colorMode;
          restoredSettings = true;
        }
        if (typeof body.settings.privacyMode === "boolean") {
          nextPrivacyMode = body.settings.privacyMode;
          restoredSettings = true;
        }
        if (typeof body.settings.dividendIncludeFunds === "boolean") {
          nextDividendIncludeFunds = body.settings.dividendIncludeFunds;
          restoredSettings = true;
        }
      }

      let viewStateCount = 0;
      if (body.viewState) {
        viewStateCount = restoreAllViewStates(body.viewState, {
          replace: true,
          source: options?.writeOptions?.source,
        });
      }

      const backupMetaPatch = options?.markAsBackedUp
        ? {
            lastJsonBackupAt: new Date().toISOString(),
            backupReminderDismissedAt: null,
            ...CLEAR_BACKUP_DIRTY,
          }
        : options?.dirtyReason
          ? withBackupDirty(current, options.dirtyReason)
          : {};

      writeClientState(
        {
          ...current,
          ...backupMetaPatch,
          holdings: nextHoldings,
          trades: nextTrades,
          dividends: nextDividends,
          dividendForecasts: nextForecasts,
          symbolNotes: nextNotes,
          shareholderBenefits: nextBenefits,
          stockSplits: nextSplits,
          symbolEvents: nextEvents,
          watchlist: nextWatchlist,
          dailySnapshots: nextSnapshots,
          nisaConfig: nextNisaConfig,
          importHistory: nextHistory,
          lastImportUndo: null,
          usdJpyRate: nextRate,
          usdJpyPrevClose: nextPrevClose,
          themeMode: nextThemeMode,
          colorMode: nextColorMode,
          privacyMode: nextPrivacyMode,
          dividendIncludeFunds: nextDividendIncludeFunds,
          dataMode: nextMode,
        },
        options?.writeOptions,
      );

      return {
        ok: true,
        counts: {
          holdings: nextHoldings.length,
          trades: nextTrades.length,
          dividends: nextDividends.length,
          symbolNotes: Object.keys(nextNotes).length,
          watchlist: nextWatchlist.length,
          restoredSettings,
          viewStateCount,
        },
      };
    },
    [],
  );

  const exportBackupJson = useCallback((): string => {
    const current = readClientState();
    const nowIso = new Date().toISOString();
    const payload = buildBackupPayloadFromState(current);
    writeClientState({
      ...current,
      lastJsonBackupAt: nowIso,
      backupReminderDismissedAt: null,
      ...CLEAR_BACKUP_DIRTY,
    });
    return JSON.stringify(payload, null, 2);
  }, []);

  const importBackupJson = useCallback(
    (rawJson: string): BackupImportResult => {
      if (rawJson.length > MAX_BACKUP_FILE_BYTES) {
        return {
          ok: false,
          error: "バックアップファイルサイズが10MBの上限を超えています。",
        };
      }
      try {
        if (new TextEncoder().encode(rawJson).byteLength > MAX_BACKUP_FILE_BYTES) {
          return {
            ok: false,
            error: "バックアップファイルサイズが10MBの上限を超えています。",
          };
        }
        const parsed = JSON.parse(rawJson) as unknown;
        const validated = validateAndSanitizeBackupPayload(parsed);
        if (!validated.ok) {
          return {
            ok: false,
            error: validated.error,
          };
        }
        return applyPayloadToState(
          validated.payload,
          "JSONバックアップ復元前",
          { markAsBackedUp: true },
        );
      } catch {
        return {
          ok: false,
          error:
            "JSONの解析に失敗しました。ファイルが破損していないか確認してください。",
        };
      }
    },
    [applyPayloadToState],
  );

  const getCurrentBackupPayload = useCallback((): PortfolioBackupPayload => {
    return buildBackupPayloadFromState(readClientState());
  }, []);

  const applyRemoteSyncPayload = useCallback(
    (
      payload: PortfolioBackupPayload,
      remoteUpdatedAt: number,
    ): BackupImportResult => {
      return applyPayloadToState(payload, "Googleドライブ同期復元前", {
        writeOptions: {
          updatedAt: remoteUpdatedAt,
          source: "remote",
        },
      });
    },
    [applyPayloadToState],
  );

  const dismissBackupReminder = useCallback(() => {
    const current = readClientState();
    writeClientState({
      ...current,
      backupReminderDismissedAt: new Date().toISOString(),
    });
  }, []);

  const createManualSnapshot = useCallback(
    async (label?: string): Promise<boolean> => {
      const current = readClientState();
      const reason = label?.trim() ? `手動記録: ${label.trim()}` : "手動スナップショット";
      const saved = await saveGenerationSnapshot(
        reason,
        buildBackupPayloadFromState(current),
      );
      if (saved) {
        emitSnapshotChange();
        return true;
      }
      return false;
    },
    [],
  );

  const restoreGenerationSnapshot = useCallback(
    (snapshot: LocalGenerationSnapshot): BackupImportResult => {
      return applyPayloadToState(
        snapshot.payload,
        `世代復元前 (${snapshot.reason})`,
        { dirtyReason: "世代スナップショットから復元" },
      );
    },
    [applyPayloadToState],
  );

  const removeGenerationSnapshot = useCallback(async (id: string) => {
    await deleteGenerationSnapshot(id);
    emitSnapshotChange();
  }, []);

  const clearAllData = useCallback(
    (options?: { clearSnapshots?: boolean }) => {
      const current = readClientState();
      const shouldClearSnapshots = options?.clearSnapshots !== false;
      writeClientState(
        {
          holdings: [],
          trades: [],
          dividends: [],
          dividendForecasts: {},
          symbolNotes: {},
          shareholderBenefits: {},
          stockSplits: {},
          symbolEvents: {},
          watchlist: [],
          dailySnapshots: [],
          nisaConfig: {},
          importHistory: [],
          lastImportUndo: null,
          usdJpyRate: current.usdJpyRate,
          usdJpyPrevClose: null,
          lastQuotesUpdatedAt: null,
          lastJsonBackupAt: current.lastJsonBackupAt,
          backupReminderDismissedAt: current.backupReminderDismissedAt,
          ...CLEAR_BACKUP_DIRTY,
          privacyMode: current.privacyMode,
          themeMode: current.themeMode,
          colorMode: current.colorMode,
          dataMode: "empty",
          dividendIncludeFunds: current.dividendIncludeFunds,
        },
        { touchUpdatedAt: false },
      );
      if (shouldClearSnapshots) {
        storageService.clearAllViewStates();
        storageService.clearSyncMeta();
        void clearAllGenerationSnapshots().then(() => emitSnapshotChange());
      }
    },
    [],
  );

  const resetDemoData = useCallback(() => {
    const current = readClientState();
    recordAutoGeneration("サンプルデータ復元前", current);
    writeClientState({
      ...DEFAULT_STATE,
      ...CLEAR_BACKUP_DIRTY,
      privacyMode: current.privacyMode,
      themeMode: current.themeMode,
      colorMode: current.colorMode,
      dividendIncludeFunds: current.dividendIncludeFunds,
    });
  }, []);

  const value = useMemo<PortfolioContextValue>(
    () => ({
      ...state,
      snapshotRevision,
      setUsdJpyRate,
      togglePrivacyMode,
      setThemeMode,
      setColorMode,
      setDividendIncludeFunds,
      updateHoldingAvgFxRate,
      applyLiveQuotes,
      applySectorUpdates,
      addHolding,
      updateHolding,
      deleteHolding,
      addTrade,
      updateTrade,
      deleteTrade,
      upsertSymbolNote,
      deleteSymbolNote,
      upsertShareholderBenefit,
      mergeShareholderBenefits,
      deleteShareholderBenefit,
      addStockSplit,
      deleteStockSplit,
      upsertSymbolEvent,
      deleteSymbolEvent,
      addWatchlistItem,
      updateWatchlistItem,
      deleteWatchlistItem,
      recordTodaySnapshot,
      updateNisaConfig,
      importTrades,
      importHoldings,
      importDividends,
      undoLastImport,
      addDividend,
      deleteDividend,
      upsertDividendForecast,
      mergeDividendForecasts,
      deleteDividendForecast,
      exportBackupJson,
      importBackupJson,
      getCurrentBackupPayload,
      applyRemoteSyncPayload,
      dismissBackupReminder,
      createManualSnapshot,
      restoreGenerationSnapshot,
      removeGenerationSnapshot,
      clearAllData,
      resetDemoData,
    }),
    [
      state,
      snapshotRevision,
      setUsdJpyRate,
      togglePrivacyMode,
      setThemeMode,
      setColorMode,
      setDividendIncludeFunds,
      updateHoldingAvgFxRate,
      applyLiveQuotes,
      applySectorUpdates,
      addHolding,
      updateHolding,
      deleteHolding,
      addTrade,
      updateTrade,
      deleteTrade,
      upsertSymbolNote,
      deleteSymbolNote,
      upsertShareholderBenefit,
      mergeShareholderBenefits,
      deleteShareholderBenefit,
      addStockSplit,
      deleteStockSplit,
      upsertSymbolEvent,
      deleteSymbolEvent,
      addWatchlistItem,
      updateWatchlistItem,
      deleteWatchlistItem,
      recordTodaySnapshot,
      updateNisaConfig,
      importTrades,
      importHoldings,
      importDividends,
      undoLastImport,
      addDividend,
      deleteDividend,
      upsertDividendForecast,
      mergeDividendForecasts,
      deleteDividendForecast,
      exportBackupJson,
      importBackupJson,
      getCurrentBackupPayload,
      applyRemoteSyncPayload,
      dismissBackupReminder,
      createManualSnapshot,
      restoreGenerationSnapshot,
      removeGenerationSnapshot,
      clearAllData,
      resetDemoData,
    ],
  );

  return (
    <PortfolioContext.Provider value={value}>
      {children}
    </PortfolioContext.Provider>
  );
}

export function usePortfolio(): PortfolioContextValue {
  const ctx = useContext(PortfolioContext);
  if (!ctx) {
    throw new Error("usePortfolio must be used inside PortfolioProvider");
  }
  return ctx;
}
