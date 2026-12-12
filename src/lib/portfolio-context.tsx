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
import type { Holding, ImportHistoryItem, Trade } from "./types";

const STORAGE_KEY = "kabu-log-folio:poc:v1";

interface PortfolioState {
  holdings: Holding[];
  trades: Trade[];
  importHistory: ImportHistoryItem[];
  usdJpyRate: number;
}

const DEFAULT_STATE: PortfolioState = {
  holdings: INITIAL_HOLDINGS,
  trades: INITIAL_TRADES,
  importHistory: INITIAL_IMPORT_HISTORY,
  usdJpyRate: DEFAULT_USD_JPY_RATE,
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
    cachedClientState = {
      holdings: Array.isArray(parsed.holdings)
        ? parsed.holdings
        : INITIAL_HOLDINGS,
      trades: Array.isArray(parsed.trades) ? parsed.trades : INITIAL_TRADES,
      importHistory: Array.isArray(parsed.importHistory)
        ? parsed.importHistory
        : INITIAL_IMPORT_HISTORY,
      usdJpyRate:
        typeof parsed.usdJpyRate === "number" && parsed.usdJpyRate > 0
          ? parsed.usdJpyRate
          : DEFAULT_USD_JPY_RATE,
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
      // Ignore storage quota errors in POC mode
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
    writeClientState({ ...current, usdJpyRate: rate });
  }, []);

  const importTrades = useCallback(
    (newTrades: Trade[], historyItem: ImportHistoryItem) => {
      const current = readClientState();
      const mergedTrades = [...newTrades, ...current.trades].sort((a, b) =>
        b.tradeDate.localeCompare(a.tradeDate),
      );
      writeClientState({
        ...current,
        trades: mergedTrades,
        importHistory: [historyItem, ...current.importHistory],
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

      writeClientState({
        ...current,
        holdings: nextHoldings,
        importHistory: [historyItem, ...current.importHistory],
      });
    },
    [],
  );

  const resetDemoData = useCallback(() => {
    writeClientState(DEFAULT_STATE);
  }, []);

  const value = useMemo<PortfolioContextValue>(
    () => ({
      ...state,
      setUsdJpyRate,
      importTrades,
      importHoldings,
      resetDemoData,
    }),
    [state, setUsdJpyRate, importTrades, importHoldings, resetDemoData],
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
