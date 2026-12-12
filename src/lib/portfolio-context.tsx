"use client";

import {
  createContext,
  useCallback,
  useContext,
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
  Trade,
} from "./types";

const STORAGE_KEY = "kabu-log-folio:poc:v2";

interface PortfolioState {
  holdings: Holding[];
  trades: Trade[];
  dividends: DividendRecord[];
  dividendForecasts: Record<string, DividendForecast>;
  importHistory: ImportHistoryItem[];
  lastImportUndo: LastImportUndo | null;
  usdJpyRate: number;
  dataMode: DataMode;
}

const DEFAULT_STATE: PortfolioState = {
  holdings: INITIAL_HOLDINGS,
  trades: INITIAL_TRADES,
  dividends: INITIAL_DIVIDENDS,
  dividendForecasts: INITIAL_DIVIDEND_FORECASTS,
  importHistory: INITIAL_IMPORT_HISTORY,
  lastImportUndo: null,
  usdJpyRate: DEFAULT_USD_JPY_RATE,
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

    const lastImportUndo =
      parsed.lastImportUndo &&
      typeof parsed.lastImportUndo === "object" &&
      typeof parsed.lastImportUndo.historyItemId === "string"
        ? parsed.lastImportUndo
        : null;

    cachedClientState = {
      holdings,
      trades,
      dividends,
      dividendForecasts,
      importHistory,
      lastImportUndo,
      usdJpyRate:
        typeof parsed.usdJpyRate === "number" && parsed.usdJpyRate > 0
          ? parsed.usdJpyRate
          : DEFAULT_USD_JPY_RATE,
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

interface PortfolioContextValue extends PortfolioState {
  setUsdJpyRate: (rate: number) => void;
  updateHoldingAvgFxRate: (holdingId: string, avgFxRate?: number) => void;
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

  const setUsdJpyRate = useCallback((rate: number) => {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const current = readClientState();
    writeClientState({ ...current, usdJpyRate: Number(rate.toFixed(2)) });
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
        // Preserve manually entered avgFxRate on matching keys when replacing real holdings
        const prevFxByKey = new Map<string, number>();
        if (!isFromSample) {
          for (const h of baseHoldings) {
            if (typeof h.avgFxRate === "number" && h.avgFxRate > 0) {
              prevFxByKey.set(getHoldingKey(h), h.avgFxRate);
            }
          }
        }
        nextHoldings = newHoldings.map((incoming) => {
          const preservedFx = prevFxByKey.get(getHoldingKey(incoming));
          return preservedFx && !incoming.avgFxRate
            ? { ...incoming, avgFxRate: preservedFx }
            : incoming;
        });
      } else {
        const byKey = new Map<string, Holding>();
        for (const h of baseHoldings) {
          byKey.set(getHoldingKey(h), h);
        }
        for (const incoming of newHoldings) {
          const key = getHoldingKey(incoming);
          const existing = byKey.get(key);
          byKey.set(
            key,
            existing?.avgFxRate && !incoming.avgFxRate
              ? { ...incoming, avgFxRate: existing.avgFxRate }
              : incoming,
          );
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

  const clearAllData = useCallback(() => {
    const current = readClientState();
    writeClientState({
      holdings: [],
      trades: [],
      dividends: [],
      dividendForecasts: {},
      importHistory: [],
      lastImportUndo: null,
      usdJpyRate: current.usdJpyRate,
      dataMode: "empty",
    });
  }, []);

  const resetDemoData = useCallback(() => {
    writeClientState(DEFAULT_STATE);
  }, []);

  const value = useMemo<PortfolioContextValue>(
    () => ({
      ...state,
      setUsdJpyRate,
      updateHoldingAvgFxRate,
      importTrades,
      importHoldings,
      importDividends,
      undoLastImport,
      addDividend,
      deleteDividend,
      upsertDividendForecast,
      mergeDividendForecasts,
      deleteDividendForecast,
      clearAllData,
      resetDemoData,
    }),
    [
      state,
      setUsdJpyRate,
      updateHoldingAvgFxRate,
      importTrades,
      importHoldings,
      importDividends,
      undoLastImport,
      addDividend,
      deleteDividend,
      upsertDividendForecast,
      mergeDividendForecasts,
      deleteDividendForecast,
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
