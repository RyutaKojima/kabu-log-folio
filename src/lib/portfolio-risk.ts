import { estimateHoldingDividend, evaluateHolding, getDividendSymbolKey } from "./format";
import type { DividendForecast, Holding, Market } from "./types";

export interface RiskSeriesPoint {
  date: string;
  cumulativeReturnRatio: number; // e.g. 0.12 for +12%
}

export interface DrawdownPoint {
  date: string;
  drawdownRatio: number; // <= 0, e.g. -0.085 for -8.5%
}

export interface PortfolioRiskMetrics {
  pointCount: number;
  totalReturnRatio: number;
  maxDrawdownRatio: number; // <= 0
  peakDate: string;
  troughDate: string;
  recoveryDate: string | null;
  currentDrawdownRatio: number; // <= 0
  annualizedVolatility: number; // >= 0
  annualizedReturn: number | null; // null if span < 30 days
  sharpeRatio: number | null; // null if span < 30 days or vol ~ 0
  drawdownSeries: DrawdownPoint[];
}

function parseUtcDays(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1) / 86_400_000;
}

/**
 * Computes drawdown, annualized volatility, CAGR, and reference Sharpe ratio
 * from a cumulative return series. Returns null when fewer than 5 points exist.
 */
export function computeRiskMetrics(
  points: RiskSeriesPoint[],
  riskFreeRate = 0.005,
): PortfolioRiskMetrics | null {
  const valid = points.filter(
    (p) =>
      Boolean(p.date) &&
      typeof p.cumulativeReturnRatio === "number" &&
      Number.isFinite(p.cumulativeReturnRatio),
  );
  if (valid.length < 5) return null;

  const sorted = [...valid].sort((a, b) => a.date.localeCompare(b.date));
  const equity = sorted.map((p) => Math.max(1e-6, 1 + p.cumulativeReturnRatio));

  let runningPeak = equity[0];
  let runningPeakDate = sorted[0].date;
  let maxDrawdownRatio = 0;
  let peakDate = sorted[0].date;
  let troughDate = sorted[0].date;
  let troughIdx = 0;

  const drawdownSeries: DrawdownPoint[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (equity[i] >= runningPeak) {
      runningPeak = equity[i];
      runningPeakDate = sorted[i].date;
    }
    const dd = (equity[i] - runningPeak) / runningPeak; // <= 0
    drawdownSeries.push({ date: sorted[i].date, drawdownRatio: dd });
    if (dd < maxDrawdownRatio) {
      maxDrawdownRatio = dd;
      peakDate = runningPeakDate;
      troughDate = sorted[i].date;
      troughIdx = i;
    }
  }

  // Find first recovery back to the pre-MDD peak after the trough
  let recoveryDate: string | null = null;
  if (maxDrawdownRatio < 0) {
    const peakEquityAtMdd = equity[sorted.findIndex((p) => p.date === peakDate)];
    for (let i = troughIdx + 1; i < sorted.length; i += 1) {
      if (equity[i] >= peakEquityAtMdd) {
        recoveryDate = sorted[i].date;
        break;
      }
    }
  }

  const currentDrawdownRatio =
    drawdownSeries[drawdownSeries.length - 1]?.drawdownRatio ?? 0;

  // Step returns and average calendar-day interval
  const stepReturns: number[] = [];
  let totalGapDays = 0;
  let gapCount = 0;
  for (let i = 1; i < equity.length; i += 1) {
    const prev = equity[i - 1];
    if (prev > 0) {
      stepReturns.push(equity[i] / prev - 1);
    }
    const gap = parseUtcDays(sorted[i].date) - parseUtcDays(sorted[i - 1].date);
    if (gap > 0) {
      totalGapDays += gap;
      gapCount += 1;
    }
  }

  const avgDaysGap = gapCount > 0 ? totalGapDays / gapCount : 1;
  const periodsPerYear = Math.max(12, Math.min(252, 365 / Math.max(1, avgDaysGap)));

  let annualizedVolatility = 0;
  if (stepReturns.length >= 2) {
    const mean =
      stepReturns.reduce((sum, r) => sum + r, 0) / stepReturns.length;
    const variance =
      stepReturns.reduce((sum, r) => sum + (r - mean) ** 2, 0) /
      (stepReturns.length - 1);
    annualizedVolatility = Math.sqrt(Math.max(0, variance)) * Math.sqrt(periodsPerYear);
  }

  const firstEquity = equity[0];
  const lastEquity = equity[equity.length - 1];
  const totalReturnRatio = lastEquity / firstEquity - 1;
  const spanDays =
    parseUtcDays(sorted[sorted.length - 1].date) - parseUtcDays(sorted[0].date);

  let annualizedReturn: number | null = null;
  let sharpeRatio: number | null = null;
  if (spanDays >= 30 && firstEquity > 0 && lastEquity > 0) {
    annualizedReturn = Math.pow(lastEquity / firstEquity, 365 / spanDays) - 1;
    if (annualizedVolatility > 1e-6) {
      sharpeRatio = (annualizedReturn - riskFreeRate) / annualizedVolatility;
    }
  }

  return {
    pointCount: sorted.length,
    totalReturnRatio,
    maxDrawdownRatio,
    peakDate,
    troughDate,
    recoveryDate,
    currentDrawdownRatio,
    annualizedVolatility,
    annualizedReturn,
    sharpeRatio,
    drawdownSeries,
  };
}

export interface StressTestScenario {
  jpEquityShockPct: number; // e.g. -20 for -20%
  usEquityShockPct: number;
  fundShockPct: number;
  fxDeltaJpy: number; // e.g. -15 for USD/JPY -15 yen
}

export interface StressPreset extends StressTestScenario {
  id: string;
  label: string;
}

export const STRESS_PRESETS: StressPreset[] = [
  {
    id: "reset",
    label: "基準（リセット）",
    jpEquityShockPct: 0,
    usEquityShockPct: 0,
    fundShockPct: 0,
    fxDeltaJpy: 0,
  },
  {
    id: "yen_appreciation",
    label: "円高ショック (-15円)",
    jpEquityShockPct: -5,
    usEquityShockPct: 0,
    fundShockPct: -5,
    fxDeltaJpy: -15,
  },
  {
    id: "yen_depreciation",
    label: "円安進行 (+15円)",
    jpEquityShockPct: 4,
    usEquityShockPct: 0,
    fundShockPct: 4,
    fxDeltaJpy: 15,
  },
  {
    id: "us_correction",
    label: "米国株調整 (-20%)",
    jpEquityShockPct: -8,
    usEquityShockPct: -20,
    fundShockPct: -15,
    fxDeltaJpy: -8,
  },
  {
    id: "jp_drop",
    label: "日本株急落 (-20%)",
    jpEquityShockPct: -20,
    usEquityShockPct: -3,
    fundShockPct: -5,
    fxDeltaJpy: 0,
  },
  {
    id: "global_crash",
    label: "世界同時株安 (-30% / -15円)",
    jpEquityShockPct: -30,
    usEquityShockPct: -30,
    fundShockPct: -30,
    fxDeltaJpy: -15,
  },
];

export interface StressMarketImpact {
  market: Market;
  baseValueJpy: number;
  stressedValueJpy: number;
  deltaValueJpy: number;
}

export interface StressSymbolImpact {
  id: string;
  symbol: string;
  name: string;
  market: Market;
  baseValueJpy: number;
  stressedValueJpy: number;
  deltaValueJpy: number;
  deltaRatio: number;
}

export interface StressTestResult {
  baseValueJpy: number;
  stressedValueJpy: number;
  deltaValueJpy: number;
  deltaValueRatio: number;
  baseCostJpy: number;
  basePnlJpy: number;
  stressedPnlJpy: number;
  staysInProfit: boolean;
  stressedUsdJpyRate: number;
  baseAnnualDividendNetJpy: number;
  stressedAnnualDividendNetJpy: number;
  deltaAnnualDividendNetJpy: number;
  byMarket: StressMarketImpact[];
  topImpacted: StressSymbolImpact[];
}

export function simulateStressTest(params: {
  holdings: Holding[];
  dividendForecasts: Record<string, DividendForecast>;
  derivedFxMap: Map<string, number>;
  usdJpyRate: number;
  scenario: StressTestScenario;
}): StressTestResult {
  const { holdings, dividendForecasts, derivedFxMap, usdJpyRate, scenario } =
    params;

  const baseFx = usdJpyRate > 0 ? usdJpyRate : 150;
  const stressedFx = Math.max(1, baseFx + scenario.fxDeltaJpy);

  const shockFactorForMarket = (market: Market) => {
    const pct =
      market === "JP"
        ? scenario.jpEquityShockPct
        : market === "US"
          ? scenario.usEquityShockPct
          : scenario.fundShockPct;
    return Math.max(0, 1 + pct / 100);
  };

  let baseValueJpy = 0;
  let stressedValueJpy = 0;
  let baseCostJpy = 0;
  let baseAnnualDividendNetJpy = 0;
  let stressedAnnualDividendNetJpy = 0;

  const marketAccum: Record<Market, { base: number; stressed: number }> = {
    JP: { base: 0, stressed: 0 },
    US: { base: 0, stressed: 0 },
    FUND: { base: 0, stressed: 0 },
  };
  const symbolImpacts: StressSymbolImpact[] = [];

  for (const h of holdings) {
    const unitDivisor = h.priceUnit ?? (h.market === "FUND" ? 10000 : 1);
    const acqFx =
      h.currency === "USD"
        ? (typeof h.avgFxRate === "number" && h.avgFxRate > 0
            ? h.avgFxRate
            : derivedFxMap.get(`${h.symbol.trim().toUpperCase()}|${h.accountType}`) ??
              derivedFxMap.get(h.symbol.trim().toUpperCase()))
        : undefined;
    const baseVal = evaluateHolding(h, baseFx, acqFx);
    const factor = shockFactorForMarket(h.market);
    const stressedPrice = h.currentPrice * factor;
    const stressedValNative = (stressedPrice * h.quantity) / unitDivisor;
    const stressedValJpy =
      h.currency === "USD" ? stressedValNative * stressedFx : stressedValNative;

    baseValueJpy += baseVal.marketValueJpy;
    stressedValueJpy += stressedValJpy;
    baseCostJpy += baseVal.costJpy;

    marketAccum[h.market].base += baseVal.marketValueJpy;
    marketAccum[h.market].stressed += stressedValJpy;

    const delta = stressedValJpy - baseVal.marketValueJpy;
    symbolImpacts.push({
      id: h.id,
      symbol: h.symbol,
      name: h.name,
      market: h.market,
      baseValueJpy: baseVal.marketValueJpy,
      stressedValueJpy: stressedValJpy,
      deltaValueJpy: delta,
      deltaRatio: baseVal.marketValueJpy > 0 ? delta / baseVal.marketValueJpy : 0,
    });

    const fc = dividendForecasts[getDividendSymbolKey(h)];
    if (fc && !fc.noDividend && fc.annualDividendPerShare > 0) {
      const baseDiv = estimateHoldingDividend(
        h,
        fc.annualDividendPerShare,
        baseFx,
        acqFx,
      ).annualNetJpy;
      const stressedDiv = estimateHoldingDividend(
        h,
        fc.annualDividendPerShare,
        stressedFx,
        acqFx,
      ).annualNetJpy;
      baseAnnualDividendNetJpy += baseDiv;
      stressedAnnualDividendNetJpy += stressedDiv;
    }
  }

  const deltaValueJpy = stressedValueJpy - baseValueJpy;
  const deltaValueRatio = baseValueJpy > 0 ? deltaValueJpy / baseValueJpy : 0;
  const basePnlJpy = baseValueJpy - baseCostJpy;
  const stressedPnlJpy = stressedValueJpy - baseCostJpy;

  const byMarket: StressMarketImpact[] = (["JP", "US", "FUND"] as const).map(
    (market) => ({
      market,
      baseValueJpy: marketAccum[market].base,
      stressedValueJpy: marketAccum[market].stressed,
      deltaValueJpy: marketAccum[market].stressed - marketAccum[market].base,
    }),
  );

  const topImpacted = [...symbolImpacts]
    .sort((a, b) => Math.abs(b.deltaValueJpy) - Math.abs(a.deltaValueJpy))
    .slice(0, 5);

  return {
    baseValueJpy,
    stressedValueJpy,
    deltaValueJpy,
    deltaValueRatio,
    baseCostJpy,
    basePnlJpy,
    stressedPnlJpy,
    staysInProfit: stressedPnlJpy >= 0,
    stressedUsdJpyRate: stressedFx,
    baseAnnualDividendNetJpy,
    stressedAnnualDividendNetJpy,
    deltaAnnualDividendNetJpy:
      stressedAnnualDividendNetJpy - baseAnnualDividendNetJpy,
    byMarket,
    topImpacted,
  };
}
