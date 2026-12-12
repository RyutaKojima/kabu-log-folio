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
import { getHoldingKey } from "./format";
import {
  DEFAULT_USD_JPY_RATE,
  INITIAL_DIVIDENDS,
  INITIAL_DIVIDEND_FORECASTS,
  INITIAL_HOLDINGS,
  INITIAL_IMPORT_HISTORY,
  INITIAL_TRADES,
} from "./mock-data";
import type {
  DataMode,
  DividendForecast,
  DividendRecord,
  Holding,
  ImportHistoryItem,
  LastImportUndo,
  LiveQuoteItem,
  PortfolioBackupPayload,
  SymbolNote,
  ThemeMode,
  Trade,
} from "./types";

const STORAGE_KEY = "kabu-log-folio:poc:v2";
const THEME_STORAGE_KEY = "kabu-log-folio:theme";

interface PortfolioState {
  holdings: Holding[];
  trades: Trade[];
  dividends: DividendRecord[];
  dividendForecasts: Record<string, DividendForecast>;
  symbolNotes: Record<string, SymbolNote>;
  importHistory: ImportHistoryItem[];
  lastImportUndo: LastImportUndo | null;
  usdJpyRate: number;
  lastQuotesUpdatedAt: string | null;
  privacyMode: boolean;
  themeMode: ThemeMode;
  dataMode: DataMode;
}

const DEFAULT_STATE: PortfolioState = {
  holdings: INITIAL_HOLDINGS,
  trades: INITIAL_TRADES,
  dividends: INITIAL_DIVIDENDS,
  dividendForecasts: INITIAL_DIVIDEND_FORECASTS,
  symbolNotes: {},
  importHistory: INITIAL_IMPORT_HISTORY,
  lastImportUndo: null,
  usdJpyRate: DEFAULT_USD_JPY_RATE,
  lastQuotesUpdatedAt: null,
  privacyMode: false,
  themeMode: "system",
  dataMode: "sample",
};

let cachedClientState: PortfolioState | null = null;
const listeners = new Set<() => void>();

function emitChange() {
  listeners.forEach((listener) => listener());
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

function readClientState(): PortfolioState {
  if (cachedClientState !== null) return cachedClientState;
  if (typeof window === "undefined") return DEFAULT_STATE;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedClientState = DEFAULT_STATE;
      return cachedClientState;
    }
    const parsed = JSON.parse(raw) as Partial<PortfolioState>;
    const holdings = Array.isArray(parsed.holdings)
      ? parsed.holdings
      : INITIAL_HOLDINGS;
    const trades = Array.isArray(parsed.trades) ? parsed.trades : INITIAL_TRADES;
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
      ? parsed.dividends
      : dataMode === "sample"
        ? INITIAL_DIVIDENDS
        : [];

    const dividendForecasts =
      parsed.dividendForecasts &&
      typeof parsed.dividendForecasts === "object" &&
      !Array.isArray(parsed.dividendForecasts)
        ? parsed.dividendForecasts
        : dataMode === "sample"
          ? INITIAL_DIVIDEND_FORECASTS
          : {};

    const symbolNotes =
      parsed.symbolNotes &&
      typeof parsed.symbolNotes === "object" &&
      !Array.isArray(parsed.symbolNotes)
        ? parsed.symbolNotes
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

    cachedClientState = {
      holdings,
      trades,
      dividends,
      dividendForecasts,
      symbolNotes,
      importHistory,
      lastImportUndo,
      usdJpyRate:
        typeof parsed.usdJpyRate === "number" && parsed.usdJpyRate > 0
          ? parsed.usdJpyRate
          : DEFAULT_USD_JPY_RATE,
      lastQuotesUpdatedAt:
        typeof parsed.lastQuotesUpdatedAt === "string"
          ? parsed.lastQuotesUpdatedAt
          : null,
      privacyMode: Boolean(parsed.privacyMode),
      themeMode,
      dataMode,
    };
    return cachedClientState;
  } catch {
    cachedClientState = DEFAULT_STATE;
    return cachedClientState;
  }
}

function writeClientState(nextState: PortfolioState) {
  cachedClientState = nextState;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
      window.localStorage.setItem(THEME_STORAGE_KEY, nextState.themeMode);
    } catch {
      // If quota exceeded due to undo snapshot, retry without undo snapshot
      if (nextState.lastImportUndo) {
        try {
          const compact = { ...nextState, lastImportUndo: null };
          cachedClientState = compact;
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
        } catch {
          // Ignore storage quota errors in browser-local mode
        }
      }
    }
  }
  emitChange();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cachedClientState = null;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", handleStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorage);
    }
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
      };
    }
  | { ok: false; error: string };

interface PortfolioContextValue extends PortfolioState {
  setUsdJpyRate: (rate: number) => void;
  togglePrivacyMode: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  updateHoldingAvgFxRate: (holdingId: string, avgFxRate?: number) => void;
  applyLiveQuotes: (
    quotes: LiveQuoteItem[],
    nextUsdJpyRate?: number,
    fetchedAt?: string,
  ) => { updatedHoldingsCount: number; updatedFx: boolean };
  addHolding: (holding: Holding) => void;
  updateHolding: (holding: Holding) => void;
  deleteHolding: (holdingId: string) => void;
  addTrade: (trade: Trade) => void;
  updateTrade: (trade: Trade) => void;
  deleteTrade: (tradeId: string) => void;
  upsertSymbolNote: (note: SymbolNote) => void;
  deleteSymbolNote: (symbolKey: string) => void;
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
  clearAllData: () => void;
  resetDemoData: () => void;
}

const PortfolioContext = createContext<PortfolioContextValue | null>(null);

export function PortfolioProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(
    subscribe,
    readClientState,
    getServerSnapshot,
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

  const setUsdJpyRate = useCallback((rate: number) => {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const current = readClientState();
    writeClientState({ ...current, usdJpyRate: Number(rate.toFixed(2)) });
  }, []);

  const togglePrivacyMode = useCallback(() => {
    const current = readClientState();
    writeClientState({ ...current, privacyMode: !current.privacyMode });
  }, []);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    const current = readClientState();
    writeClientState({ ...current, themeMode: mode });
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
    ): { updatedHoldingsCount: number; updatedFx: boolean } => {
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
        if (h.market === "FUND" || !h.symbol.trim()) return h;
        const matched = quoteByKey.get(
          `${h.market}|${h.symbol.trim().toUpperCase()}`,
        );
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

      const updatedFx =
        typeof nextUsdJpyRate === "number" &&
        Number.isFinite(nextUsdJpyRate) &&
        nextUsdJpyRate > 0;

      if (updatedHoldingsCount > 0 || updatedFx) {
        writeClientState({
          ...current,
          holdings: nextHoldings,
          usdJpyRate: updatedFx
            ? Number(nextUsdJpyRate.toFixed(2))
            : current.usdJpyRate,
          lastQuotesUpdatedAt: timestamp,
        });
      }

      return { updatedHoldingsCount, updatedFx };
    },
    [],
  );

  const addHolding = useCallback((holding: Holding) => {
    const current = readClientState();
    writeClientState({
      ...current,
      holdings: [holding, ...current.holdings],
      dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
    });
  }, []);

  const updateHolding = useCallback((holding: Holding) => {
    const current = readClientState();
    writeClientState({
      ...current,
      holdings: current.holdings.map((h) => (h.id === holding.id ? holding : h)),
    });
  }, []);

  const deleteHolding = useCallback((holdingId: string) => {
    const current = readClientState();
    writeClientState({
      ...current,
      holdings: current.holdings.filter((h) => h.id !== holdingId),
    });
  }, []);

  const addTrade = useCallback((trade: Trade) => {
    const current = readClientState();
    const nextTrades = [trade, ...current.trades].sort((a, b) =>
      b.tradeDate.localeCompare(a.tradeDate),
    );
    writeClientState({
      ...current,
      trades: nextTrades,
      dataMode: current.dataMode === "empty" ? "real" : current.dataMode,
    });
  }, []);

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
    writeClientState({
      ...current,
      trades: current.trades.filter((t) => t.id !== tradeId),
    });
  }, []);

  const upsertSymbolNote = useCallback((note: SymbolNote) => {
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
    const current = readClientState();
    const nextNotes = { ...current.symbolNotes };
    delete nextNotes[symbolKey];
    writeClientState({
      ...current,
      symbolNotes: nextNotes,
    });
  }, []);

  const importTrades = useCallback(
    (newTrades: Trade[], historyItem: ImportHistoryItem) => {
      const current = readClientState();
      const isFromSample = current.dataMode === "sample";
      const undo = createUndoSnapshot(current, historyItem);
      const baseTrades = isFromSample ? [] : current.trades;
      const mergedTrades = [...newTrades, ...baseTrades].sort((a, b) =>
        b.tradeDate.localeCompare(a.tradeDate),
      );
      writeClientState({
        ...current,
        holdings: isFromSample ? [] : current.holdings,
        trades: mergedTrades,
        dividends: isFromSample ? [] : current.dividends,
        dividendForecasts: isFromSample ? {} : current.dividendForecasts,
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
      const isFromSample = current.dataMode === "sample";
      const undo = createUndoSnapshot(current, historyItem);
      const baseHoldings = isFromSample ? [] : current.holdings;
      let nextHoldings: Holding[];

      if (mode === "replace" || isFromSample) {
        // Preserve manually entered avgFxRate / sector on matching keys when replacing real holdings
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

      writeClientState({
        ...current,
        holdings: nextHoldings,
        trades: isFromSample ? [] : current.trades,
        dividends: isFromSample ? [] : current.dividends,
        dividendForecasts: isFromSample ? {} : current.dividendForecasts,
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
    writeClientState({
      ...current,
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
        const existing = nextForecasts[incoming.symbol];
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
    const current = readClientState();
    const nextForecasts = { ...current.dividendForecasts };
    delete nextForecasts[symbolKey];
    writeClientState({
      ...current,
      dividendForecasts: nextForecasts,
    });
  }, []);

  const exportBackupJson = useCallback((): string => {
    const current = readClientState();
    const payload: PortfolioBackupPayload = {
      version: 1,
      app: "kabu-log-folio",
      exportedAt: new Date().toISOString(),
      data: {
        holdings: current.holdings,
        trades: current.trades,
        dividends: current.dividends,
        dividendForecasts: current.dividendForecasts,
        symbolNotes: current.symbolNotes,
        importHistory: current.importHistory,
        usdJpyRate: current.usdJpyRate,
        dataMode: current.dataMode,
      },
    };
    return JSON.stringify(payload, null, 2);
  }, []);

  const importBackupJson = useCallback((rawJson: string): BackupImportResult => {
    try {
      const parsed = JSON.parse(rawJson) as Partial<PortfolioBackupPayload> & {
        holdings?: unknown;
      };

      const body =
        parsed &&
        parsed.app === "kabu-log-folio" &&
        parsed.data &&
        typeof parsed.data === "object"
          ? parsed.data
          : null;

      if (!body) {
        return {
          ok: false,
          error:
            "Kabu Log Folio のバックアップJSON形式ではありません（version / app / data が見つかりません）。",
        };
      }

      if (
        !Array.isArray(body.holdings) ||
        !Array.isArray(body.trades) ||
        !Array.isArray(body.dividends)
      ) {
        return {
          ok: false,
          error:
            "バックアップファイル内の holdings / trades / dividends が不正な形式です。",
        };
      }

      const current = readClientState();
      const nextHoldings = body.holdings as Holding[];
      const nextTrades = body.trades as Trade[];
      const nextDividends = body.dividends as DividendRecord[];
      const nextForecasts =
        body.dividendForecasts &&
        typeof body.dividendForecasts === "object" &&
        !Array.isArray(body.dividendForecasts)
          ? (body.dividendForecasts as Record<string, DividendForecast>)
          : {};
      const nextNotes =
        body.symbolNotes &&
        typeof body.symbolNotes === "object" &&
        !Array.isArray(body.symbolNotes)
          ? (body.symbolNotes as Record<string, SymbolNote>)
          : {};
      const nextHistory = Array.isArray(body.importHistory)
        ? (body.importHistory as ImportHistoryItem[])
        : [];
      const nextRate =
        typeof body.usdJpyRate === "number" &&
        Number.isFinite(body.usdJpyRate) &&
        body.usdJpyRate > 0
          ? Number(body.usdJpyRate.toFixed(2))
          : current.usdJpyRate;
      const nextMode: DataMode =
        body.dataMode === "sample" ||
        body.dataMode === "real" ||
        body.dataMode === "empty"
          ? body.dataMode
          : nextHoldings.length === 0 &&
              nextTrades.length === 0 &&
              nextDividends.length === 0
            ? "empty"
            : "real";

      writeClientState({
        ...current,
        holdings: nextHoldings,
        trades: nextTrades,
        dividends: nextDividends,
        dividendForecasts: nextForecasts,
        symbolNotes: nextNotes,
        importHistory: nextHistory,
        lastImportUndo: null,
        usdJpyRate: nextRate,
        dataMode: nextMode,
      });

      return {
        ok: true,
        counts: {
          holdings: nextHoldings.length,
          trades: nextTrades.length,
          dividends: nextDividends.length,
          symbolNotes: Object.keys(nextNotes).length,
        },
      };
    } catch {
      return {
        ok: false,
        error: "JSONの解析に失敗しました。ファイルが破損していないか確認してください。",
      };
    }
  }, []);

  const clearAllData = useCallback(() => {
    const current = readClientState();
    writeClientState({
      holdings: [],
      trades: [],
      dividends: [],
      dividendForecasts: {},
      symbolNotes: {},
      importHistory: [],
      lastImportUndo: null,
      usdJpyRate: current.usdJpyRate,
      lastQuotesUpdatedAt: null,
      privacyMode: current.privacyMode,
      themeMode: current.themeMode,
      dataMode: "empty",
    });
  }, []);

  const resetDemoData = useCallback(() => {
    const current = readClientState();
    writeClientState({
      ...DEFAULT_STATE,
      privacyMode: current.privacyMode,
      themeMode: current.themeMode,
    });
  }, []);

  const value = useMemo<PortfolioContextValue>(
    () => ({
      ...state,
      setUsdJpyRate,
      togglePrivacyMode,
      setThemeMode,
      updateHoldingAvgFxRate,
      applyLiveQuotes,
      addHolding,
      updateHolding,
      deleteHolding,
      addTrade,
      updateTrade,
      deleteTrade,
      upsertSymbolNote,
      deleteSymbolNote,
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
      clearAllData,
      resetDemoData,
    }),
    [
      state,
      setUsdJpyRate,
      togglePrivacyMode,
      setThemeMode,
      updateHoldingAvgFxRate,
      applyLiveQuotes,
      addHolding,
      updateHolding,
      deleteHolding,
      addTrade,
      updateTrade,
      deleteTrade,
      upsertSymbolNote,
      deleteSymbolNote,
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
