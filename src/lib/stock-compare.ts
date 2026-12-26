import {
  getDividendSymbolKey,
  getEstimatedDividendTaxRate,
} from "./format";
import type {
  Currency,
  DividendForecast,
  Holding,
  Market,
  PricePoint,
  ShareholderBenefit,
  SymbolNote,
  WatchlistItem,
} from "./types";

export const COMPARE_COLORS = [
  "#0f766e", // teal-700
  "#2563eb", // blue-600
  "#d97706", // amber-600
  "#7c3aed", // violet-600
] as const;

export const MAX_COMPARE_ITEMS = 4;

export interface CompareCandidate {
  symbolKey: string;
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  priceUnit: number;
  sector?: string;
  source: "holding" | "watchlist" | "both";
  currentPrice: number;
  prevClose?: number;
  dayChangeRatio: number | null;
  annualDividendPerShare: number;
  dividendYieldGross: number | null;
  dividendYieldNet: number | null;
  annualBenefitJpy: number;
  totalYieldNet: number | null;
  paymentMonths: number[];
  yutaiRightsMonths: number[];
  yutaiDescription?: string;
  yutaiMinShares?: number;
  targetBuyPrice?: number;
  targetPrice?: number;
  stopPrice?: number;
  updatedAt: string;
}

export interface BuildCompareCandidatesParams {
  holdings: Holding[];
  watchlist: WatchlistItem[];
  dividendForecasts: Record<string, DividendForecast>;
  shareholderBenefits: Record<string, ShareholderBenefit>;
  symbolNotes: Record<string, SymbolNote>;
  usdJpyRate: number;
}

/**
 * Merges holdings and watchlist items by `symbolKey` into deduplicated
 * comparison candidates enriched with dividend, yutai, and note targets.
 */
export function buildCompareCandidates(
  params: BuildCompareCandidatesParams,
): CompareCandidate[] {
  const {
    holdings,
    watchlist,
    dividendForecasts,
    shareholderBenefits,
    symbolNotes,
    usdJpyRate,
  } = params;

  const map = new Map<
    string,
    {
      symbolKey: string;
      symbol: string;
      name: string;
      market: Market;
      currency: Currency;
      priceUnit: number;
      sector?: string;
      hasHolding: boolean;
      hasWatchlist: boolean;
      currentPrice: number;
      prevClose?: number;
      watchAnnualDiv?: number;
      targetBuyPrice?: number;
      updatedAt: string;
    }
  >();

  for (const h of holdings) {
    const key = getDividendSymbolKey(h);
    const existing = map.get(key);
    if (existing) {
      existing.hasHolding = true;
      if (!existing.sector && h.sector) existing.sector = h.sector;
      if (h.currentPrice > 0 && h.updatedAt >= existing.updatedAt) {
        existing.currentPrice = h.currentPrice;
        existing.prevClose = h.prevClose ?? existing.prevClose;
        existing.updatedAt = h.updatedAt;
      }
    } else {
      map.set(key, {
        symbolKey: key,
        symbol: h.symbol,
        name: h.name,
        market: h.market,
        currency: h.currency,
        priceUnit: h.priceUnit ?? (h.market === "FUND" ? 10000 : 1),
        sector: h.sector,
        hasHolding: true,
        hasWatchlist: false,
        currentPrice: h.currentPrice,
        prevClose: h.prevClose,
        updatedAt: h.updatedAt,
      });
    }
  }

  for (const w of watchlist) {
    const key = getDividendSymbolKey(w);
    const existing = map.get(key);
    if (existing) {
      existing.hasWatchlist = true;
      if (!existing.sector && w.sector) existing.sector = w.sector;
      if (typeof w.targetBuyPrice === "number" && w.targetBuyPrice > 0) {
        existing.targetBuyPrice = w.targetBuyPrice;
      }
      if (
        typeof w.annualDividendPerShare === "number" &&
        w.annualDividendPerShare > 0
      ) {
        existing.watchAnnualDiv = w.annualDividendPerShare;
      }
      if (existing.currentPrice <= 0 && typeof w.currentPrice === "number") {
        existing.currentPrice = w.currentPrice;
        existing.prevClose = w.prevClose ?? existing.prevClose;
      }
    } else {
      map.set(key, {
        symbolKey: key,
        symbol: w.symbol,
        name: w.name,
        market: w.market,
        currency: w.currency,
        priceUnit: w.market === "FUND" ? 10000 : 1,
        sector: w.sector,
        hasHolding: false,
        hasWatchlist: true,
        currentPrice:
          typeof w.currentPrice === "number" && w.currentPrice > 0
            ? w.currentPrice
            : 0,
        prevClose: w.prevClose,
        watchAnnualDiv:
          typeof w.annualDividendPerShare === "number" &&
          w.annualDividendPerShare > 0
            ? w.annualDividendPerShare
            : undefined,
        targetBuyPrice: w.targetBuyPrice,
        updatedAt: w.updatedAt,
      });
    }
  }

  const fxFallback = usdJpyRate > 0 ? usdJpyRate : 150;
  const candidates: CompareCandidate[] = [];

  for (const entry of map.values()) {
    const forecast = dividendForecasts[entry.symbolKey];
    const benefit = shareholderBenefits[entry.symbolKey];
    const note = symbolNotes[entry.symbolKey];

    const annualDividendPerShare =
      forecast && !forecast.noDividend && forecast.annualDividendPerShare > 0
        ? forecast.annualDividendPerShare
        : (entry.watchAnnualDiv ?? 0);

    const taxRate = getEstimatedDividendTaxRate(entry.market, "SPECIFIC");
    const unitDivisor = entry.priceUnit > 0 ? entry.priceUnit : 1;
    const dayChangeRatio =
      entry.currentPrice > 0 &&
      typeof entry.prevClose === "number" &&
      entry.prevClose > 0
        ? (entry.currentPrice - entry.prevClose) / entry.prevClose
        : null;

    const dividendYieldGross =
      entry.currentPrice > 0 && annualDividendPerShare > 0
        ? annualDividendPerShare / entry.currentPrice
        : null;
    const dividendYieldNet =
      dividendYieldGross !== null ? dividendYieldGross * (1 - taxRate) : null;

    const annualBenefitJpy =
      entry.market === "JP" && benefit && benefit.annualValueJpy > 0
        ? benefit.annualValueJpy
        : 0;

    // For JP benefit comparison, standardize on minShares (default 100 shares)
    const refShares =
      entry.market === "JP"
        ? benefit?.minShares && benefit.minShares > 0
          ? benefit.minShares
          : 100
        : unitDivisor;
    const fx = entry.currency === "USD" ? fxFallback : 1;
    const refMarketValueJpy =
      entry.currentPrice > 0
        ? ((entry.currentPrice * refShares) / unitDivisor) * fx
        : 0;
    const benefitYield =
      refMarketValueJpy > 0 && annualBenefitJpy > 0
        ? annualBenefitJpy / refMarketValueJpy
        : 0;
    const totalYieldNet =
      dividendYieldNet !== null || benefitYield > 0
        ? (dividendYieldNet ?? 0) + benefitYield
        : null;

    candidates.push({
      symbolKey: entry.symbolKey,
      symbol: entry.symbol,
      name: entry.name,
      market: entry.market,
      currency: entry.currency,
      priceUnit: unitDivisor,
      sector: entry.sector,
      source:
        entry.hasHolding && entry.hasWatchlist
          ? "both"
          : entry.hasHolding
            ? "holding"
            : "watchlist",
      currentPrice: entry.currentPrice,
      prevClose: entry.prevClose,
      dayChangeRatio,
      annualDividendPerShare,
      dividendYieldGross,
      dividendYieldNet,
      annualBenefitJpy,
      totalYieldNet,
      paymentMonths:
        forecast && !forecast.noDividend ? (forecast.paymentMonths ?? []) : [],
      yutaiRightsMonths:
        entry.market === "JP" && benefit ? (benefit.rightsMonths ?? []) : [],
      yutaiDescription: entry.market === "JP" ? benefit?.description : undefined,
      yutaiMinShares: entry.market === "JP" ? benefit?.minShares : undefined,
      targetBuyPrice: entry.targetBuyPrice,
      targetPrice: note?.targetPrice,
      stopPrice: note?.stopPrice,
      updatedAt: entry.updatedAt,
    });
  }

  return candidates.sort((a, b) => {
    const rank = (s: CompareCandidate["source"]) =>
      s === "both" ? 0 : s === "holding" ? 1 : 2;
    if (rank(a.source) !== rank(b.source)) return rank(a.source) - rank(b.source);
    if (a.market !== b.market) return a.market.localeCompare(b.market);
    return a.symbolKey.localeCompare(b.symbolKey);
  });
}

export interface NormalizedSeriesStats {
  symbolKey: string;
  values: Array<number | null>; // Base 100 on common timeline
  periodReturnRatio: number | null;
  high52w: number | null;
  low52w: number | null;
  latestClose: number | null;
  rangePosition52w: number | null; // 0..1
}

export interface NormalizedComparisonResult {
  dates: string[];
  series: Record<string, NormalizedSeriesStats>;
}

/**
 * Aligns multiple price histories onto a common date timeline and normalizes
 * each series so its first valid close equals 100.
 */
export function normalizeComparisonSeries(
  seriesByKey: Record<string, PricePoint[]>,
  keys: string[],
): NormalizedComparisonResult {
  const dateSet = new Set<string>();
  const cleanedByKey = new Map<string, PricePoint[]>();

  for (const key of keys) {
    const raw = seriesByKey[key] ?? [];
    const cleaned = raw
      .filter((p) => Number.isFinite(p.close) && p.close > 0)
      .sort((a, b) => a.date.localeCompare(b.date));
    cleanedByKey.set(key, cleaned);
    for (const p of cleaned) dateSet.add(p.date);
  }

  const dates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  const series: Record<string, NormalizedSeriesStats> = {};

  for (const key of keys) {
    const pts = cleanedByKey.get(key) ?? [];
    if (pts.length === 0) {
      series[key] = {
        symbolKey: key,
        values: dates.map(() => null),
        periodReturnRatio: null,
        high52w: null,
        low52w: null,
        latestClose: null,
        rangePosition52w: null,
      };
      continue;
    }

    const baseClose = pts[0].close;
    const latestPoint = pts[pts.length - 1];
    const latestClose = latestPoint.close;
    const periodReturnRatio =
      baseClose > 0 ? (latestClose - baseClose) / baseClose : null;

    // 52w high/low over trailing 365 days ending at the latest bar
    const latestMs = Date.parse(`${latestPoint.date.slice(0, 10)}T00:00:00Z`);
    const cutoffMs = latestMs - 365 * 86_400_000;
    const window52w = pts.filter((p) => {
      const t = Date.parse(`${p.date.slice(0, 10)}T00:00:00Z`);
      return Number.isFinite(t) && t >= cutoffMs;
    });
    const high52w = Math.max(
      ...window52w.map((p) => (typeof p.high === "number" ? p.high : p.close)),
    );
    const low52w = Math.min(
      ...window52w.map((p) => (typeof p.low === "number" ? p.low : p.close)),
    );
    const rangePosition52w =
      high52w > low52w
        ? Math.max(0, Math.min(1, (latestClose - low52w) / (high52w - low52w)))
        : null;

    // Carry forward last known close onto the shared timeline (before first bar = null)
    let cursor = -1;
    const values: Array<number | null> = [];
    for (const d of dates) {
      while (cursor + 1 < pts.length && pts[cursor + 1].date <= d) {
        cursor += 1;
      }
      if (cursor >= 0 && baseClose > 0) {
        values.push((pts[cursor].close / baseClose) * 100);
      } else {
        values.push(null);
      }
    }

    series[key] = {
      symbolKey: key,
      values,
      periodReturnRatio,
      high52w,
      low52w,
      latestClose,
      rangePosition52w,
    };
  }

  return { dates, series };
}

/**
 * Returns the indices holding the best numeric value (max or min) for
 * highlighting leading cells inside the comparison matrix.
 */
export function findBestIndices(
  values: Array<number | null | undefined>,
  mode: "max" | "min",
): Set<number> {
  const valid = values
    .map((v, idx) => ({ v, idx }))
    .filter(
      (item): item is { v: number; idx: number } =>
        typeof item.v === "number" && Number.isFinite(item.v),
    );
  if (valid.length < 2) return new Set();

  const best =
    mode === "max"
      ? Math.max(...valid.map((item) => item.v))
      : Math.min(...valid.map((item) => item.v));
  const result = new Set<number>();
  for (const item of valid) {
    if (Math.abs(item.v - best) < 1e-9) {
      result.add(item.idx);
    }
  }
  return result;
}
