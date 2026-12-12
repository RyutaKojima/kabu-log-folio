"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  DEFAULT_USD_JPY_RATE,
  INITIAL_HOLDINGS,
  INITIAL_IMPORT_HISTORY,
  INITIAL_TRADES,
} from "./mock-data";
import type { DataMode, Holding, ImportHistoryItem, Trade } from "./types";

const STORAGE_KEY = "kabu-log-folio:poc:v2";

interface PortfolioState {
  holdings: Holding[];
  trades: Trade[];
  importHistory: ImportHistoryItem[];
  usdJpyRate: number;
  dataMode: DataMode;
}

const DEFAULT_STATE: PortfolioState = {
  holdings: INITIAL_HOLDINGS,
  trades: INITIAL_TRADES,
  importHistory: INITIAL_IMPORT_HISTORY,
  usdJpyRate: DEFAULT_USD_JPY_RATE,
  dataMode: "sample",
};

let cachedClientState: PortfolioState | null = null;
const listeners = new Set<() => void>();

function emitChange() {
  listeners.forEach((listener) => listener());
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

    cachedClientState = {
      holdings,
      trades,
      importHistory,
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
      // Ignore storage quota errors in browser-local mode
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
  importTrades: (newTrades: Trade[], historyItem: ImportHistoryItem) => void;
  importHoldings: (
    newHoldings: Holding[],
    mode: "merge" | "replace",
    historyItem: ImportHistoryItem,
  ) => void;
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

  const importTrades = useCallback(
    (newTrades: Trade[], historyItem: ImportHistoryItem) => {
      const current = readClientState();
      const baseTrades = current.dataMode === "sample" ? current.trades : current.trades;
      const mergedTrades = [...newTrades, ...baseTrades].sort((a, b) =>
        b.tradeDate.localeCompare(a.tradeDate),
      );
      const nextHistory =
        current.dataMode === "sample"
          ? [historyItem]
          : [historyItem, ...current.importHistory];
      writeClientState({
        ...current,
        trades: mergedTrades,
        importHistory: nextHistory,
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
      let nextHoldings: Holding[];

      if (mode === "replace") {
        nextHoldings = newHoldings;
      } else {
        const byKey = new Map<string, Holding>();
        for (const h of current.holdings) {
          byKey.set(`${h.symbol.toUpperCase()}|${h.accountType}`, h);
        }
        for (const incoming of newHoldings) {
          byKey.set(
            `${incoming.symbol.toUpperCase()}|${incoming.accountType}`,
            incoming,
          );
        }
        nextHoldings = Array.from(byKey.values());
      }

      const nextHistory =
        current.dataMode === "sample"
          ? [historyItem]
          : [historyItem, ...current.importHistory];

      writeClientState({
        ...current,
        holdings: nextHoldings,
        importHistory: nextHistory,
        dataMode: "real",
      });
    },
    [],
  );

  const clearAllData = useCallback(() => {
    const current = readClientState();
    writeClientState({
      holdings: [],
      trades: [],
      importHistory: [],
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
      importTrades,
      importHoldings,
      clearAllData,
      resetDemoData,
    }),
    [
      state,
      setUsdJpyRate,
      importTrades,
      importHoldings,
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
