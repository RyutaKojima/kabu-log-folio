"use client";

import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  deriveAcquisitionFxRates,
  evaluateHolding,
  formatCurrency,
  formatDateJP,
  formatJpyMasked,
  formatPercent,
  formatQuantity,
  getHoldingAcquisitionFxRate,
  isNisaAccount,
} from "@/lib/format";
import { resolveFundCode } from "@/lib/fund-nav";
import { usePortfolio } from "@/lib/portfolio-context";
import { usePersistentState } from "@/lib/use-persistent-state";
import type {
  BenchmarkId,
  Holding,
  Market,
  PortfolioHistoryApiResponse,
  PortfolioHistoryRange,
  PortfolioSnapshotPoint,
  SimpleClosePoint,
  Trade,
} from "@/lib/types";
import { EventsCalendarCard } from "./events-calendar-card";
import { PortfolioRiskSection } from "./portfolio-risk-section";
import { TradePerformanceCard } from "./trade-performance-card";

const CLIENT_BOOT_YEAR =
  typeof window !== "undefined" ? new Date().getFullYear() : 2026;
const noopSubscribe = () => () => {};

const TAX_RATE_JP = 0.20315;
const NISA_ANNUAL_GROWTH_LIMIT = 2_400_000;
const NISA_ANNUAL_TSUMITATE_LIMIT = 1_200_000;
const NISA_ANNUAL_TOTAL_LIMIT = 3_600_000;
const NISA_LIFETIME_TOTAL_LIMIT = 18_000_000;
const NISA_LIFETIME_GROWTH_LIMIT = 12_000_000;

type HistoryChartMetric = "return_pct" | "value_jpy";
type HistoryDataSourceMode = "hybrid" | "recorded";

const RANGE_OPTIONS: { value: PortfolioHistoryRange; label: string }[] = [
  { value: "3m", label: "3ヶ月" },
  { value: "6m", label: "6ヶ月" },
  { value: "1y", label: "1年" },
  { value: "3y", label: "3年" },
];

const BENCHMARK_META: Record<
  BenchmarkId,
  { label: string; color: string; dash?: string }
> = {
  SP500: { label: "S&P 500", color: "#2563eb" },
  NIKKEI225: { label: "日経平均", color: "#d97706" },
  TOPIX: { label: "TOPIX", color: "#7c3aed" },
};

interface ReconstructedPoint {
  date: string;
  valueJpy: number;
  costJpy: number;
  portfolioReturnRatio: number;
  benchmarks: Partial<Record<BenchmarkId, number>>;
}

function findCloseOnOrBefore(
  series: SimpleClosePoint[] | undefined,
  targetDate: string,
): number | null {
  if (!series || series.length === 0) return null;
  let lo = 0;
  let hi = series.length - 1;
  let bestIdx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= targetDate) {
      bestIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (bestIdx >= 0) return series[bestIdx].close;
  return series[0].close;
}

function buildHybridSeries(
  holdings: Holding[],
  trades: Trade[],
  dailySnapshots: PortfolioSnapshotPoint[],
  apiData: PortfolioHistoryApiResponse | null,
  fallbackUsdJpy: number,
): ReconstructedPoint[] {
  if (holdings.length === 0) return [];

  const dateSet = new Set<string>();
  if (apiData) {
    for (const pts of Object.values(apiData.stockSeries)) {
      for (const p of pts) dateSet.add(p.date);
    }
    for (const pts of Object.values(apiData.benchmarks)) {
      if (pts) {
        for (const p of pts) dateSet.add(p.date);
      }
    }
  }
  const allDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  if (allDates.length < 2) {
    // Fallback to recorded dailySnapshots if API series unavailable
    if (dailySnapshots.length < 2) return [];
    const sortedSnaps = [...dailySnapshots].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    let cumulativeFactor = 1;
    const result: ReconstructedPoint[] = [];
    for (let i = 0; i < sortedSnaps.length; i += 1) {
      const cur = sortedSnaps[i];
      if (i > 0) {
        const prev = sortedSnaps[i - 1];
        const deltaCost = cur.totalCostJpy - prev.totalCostJpy;
        const denom = prev.totalValueJpy + Math.max(0, deltaCost);
        if (denom > 0) {
          const stepRet =
            (cur.totalValueJpy - (prev.totalValueJpy + deltaCost)) / denom;
          cumulativeFactor *= 1 + stepRet;
        }
      }
      result.push({
        date: cur.date,
        valueJpy: cur.totalValueJpy,
        costJpy: cur.totalCostJpy,
        portfolioReturnRatio: cumulativeFactor - 1,
        benchmarks: {},
      });
    }
    return result;
  }

  const startDate = allDates[0];
  const endDate = allDates[allDates.length - 1];
  const derivedFxMap = deriveAcquisitionFxRates(trades);

  // Include recorded snapshots within [startDate, endDate]
  const snapshotByDate = new Map<string, PortfolioSnapshotPoint>();
  for (const s of dailySnapshots) {
    if (s.date >= startDate) {
      snapshotByDate.set(s.date, s);
      dateSet.add(s.date);
    }
  }
  const timeline = Array.from(dateSet).sort((a, b) => a.localeCompare(b));

  // Pre-group trades by holding match key (`market|SYMBOL|accountType` or `FUND|name|accountType`)
  const tradesByHoldingId = new Map<string, Trade[]>();
  for (const h of holdings) {
    const matching = trades.filter((t) => {
      if (t.accountType !== h.accountType || t.market !== h.market) {
        return false;
      }
      if (h.market === "FUND") {
        return t.name.trim() === h.name.trim();
      }
      return t.symbol.trim().toUpperCase() === h.symbol.trim().toUpperCase();
    });
    tradesByHoldingId.set(h.id, matching);
  }

  const rawPoints: Array<{ date: string; valueJpy: number; costJpy: number }> =
    [];

  for (let dIdx = 0; dIdx < timeline.length; dIdx += 1) {
    const date = timeline[dIdx];
    const progress =
      timeline.length > 1 ? dIdx / (timeline.length - 1) : 1;

    const recorded = snapshotByDate.get(date);
    if (recorded && date >= endDate) {
      rawPoints.push({
        date,
        valueJpy: recorded.totalValueJpy,
        costJpy: recorded.totalCostJpy,
      });
      continue;
    }

    const fxOnDate =
      findCloseOnOrBefore(apiData?.usdJpySeries, date) ?? fallbackUsdJpy;

    let dayValueJpy = 0;
    let dayCostJpy = 0;

    for (const h of holdings) {
      const hTrades = tradesByHoldingId.get(h.id) ?? [];
      let qtyOnDate = h.quantity;
      // Walk backward from current quantity for trades occurring strictly after `date`
      for (const t of hTrades) {
        const tDay = t.tradeDate.slice(0, 10);
        if (tDay > date) {
          if (t.side === "BUY") {
            qtyOnDate -= t.quantity;
          } else {
            qtyOnDate += t.quantity;
          }
        }
      }
      if (qtyOnDate <= 0) continue;

      const unitDivisor =
        h.priceUnit ?? (h.market === "FUND" ? 10000 : 1);

      let priceNative: number;
      if (h.market === "FUND") {
        const fundCode = resolveFundCode(h);
        const histClose = fundCode
          ? findCloseOnOrBefore(
              apiData?.stockSeries[`FUND|${fundCode}`],
              date,
            )
          : null;
        if (histClose !== null) {
          priceNative = histClose;
        } else {
          const startEst = h.avgCost > 0 ? h.avgCost : h.currentPrice;
          priceNative = startEst + (h.currentPrice - startEst) * progress;
        }
      } else {
        const sKey = `${h.market}|${h.symbol.trim().toUpperCase()}`;
        const histClose = findCloseOnOrBefore(
          apiData?.stockSeries[sKey],
          date,
        );
        priceNative =
          histClose !== null
            ? histClose
            : h.avgCost > 0
              ? h.avgCost + (h.currentPrice - h.avgCost) * progress
              : h.currentPrice;
      }

      const acqFxInfo = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const costFx =
        h.currency === "USD" ? (acqFxInfo?.rate ?? fxOnDate) : 1;
      const valFx = h.currency === "USD" ? fxOnDate : 1;

      dayValueJpy += ((priceNative * qtyOnDate) / unitDivisor) * valFx;
      dayCostJpy += ((h.avgCost * qtyOnDate) / unitDivisor) * costFx;
    }

    if (dayValueJpy > 0) {
      rawPoints.push({
        date,
        valueJpy: Math.round(dayValueJpy),
        costJpy: Math.round(dayCostJpy),
      });
    }
  }

  if (rawPoints.length < 2) return [];

  const anchorDate = rawPoints[0].date;
  const benchmarkAnchors: Partial<Record<BenchmarkId, number>> = {};
  for (const bId of ["SP500", "NIKKEI225", "TOPIX"] as const) {
    const bStart = findCloseOnOrBefore(apiData?.benchmarks[bId], anchorDate);
    if (bStart && bStart > 0) {
      benchmarkAnchors[bId] = bStart;
    }
  }

  let cumulativeFactor = 1;
  const finalSeries: ReconstructedPoint[] = [];

  for (let i = 0; i < rawPoints.length; i += 1) {
    const cur = rawPoints[i];
    if (i > 0) {
      const prev = rawPoints[i - 1];
      const deltaCost = cur.costJpy - prev.costJpy;
      const denom = prev.valueJpy + Math.max(0, deltaCost);
      if (denom > 0) {
        const stepRet = (cur.valueJpy - (prev.valueJpy + deltaCost)) / denom;
        // Guard extreme single-day artifact if CSV has partial trade history
        const clampedStep = Math.max(-0.35, Math.min(0.35, stepRet));
        cumulativeFactor *= 1 + clampedStep;
      }
    }

    const bRatios: Partial<Record<BenchmarkId, number>> = {};
    for (const bId of ["SP500", "NIKKEI225", "TOPIX"] as const) {
      const anchor = benchmarkAnchors[bId];
      const bVal = findCloseOnOrBefore(apiData?.benchmarks[bId], cur.date);
      if (anchor && bVal) {
        bRatios[bId] = (bVal - anchor) / anchor;
      }
    }

    finalSeries.push({
      date: cur.date,
      valueJpy: cur.valueJpy,
      costJpy: cur.costJpy,
      portfolioReturnRatio: cumulativeFactor - 1,
      benchmarks: bRatios,
    });
  }

  return finalSeries;
}

export function AnalyticsView() {
  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    dailySnapshots,
    nisaConfig,
    usdJpyRate,
    privacyMode,
    recordTodaySnapshot,
    updateNisaConfig,
  } = usePortfolio();

  // --- Section 1 (②): Asset Trend & Index Comparison state ---
  const [range, setRange] = usePersistentState<PortfolioHistoryRange>(
    "analytics.range",
    "1y",
  );
  const [sourceMode, setSourceMode] =
    usePersistentState<HistoryDataSourceMode>("analytics.sourceMode", "hybrid");
  const [chartMetric, setChartMetric] =
    usePersistentState<HistoryChartMetric>(
      "analytics.chartMetric",
      "return_pct",
    );
  const [activeBenchmarks, setActiveBenchmarks] = usePersistentState<
    BenchmarkId[]
  >("analytics.activeBenchmarks", ["SP500", "NIKKEI225"]);
  const [historyApiData, setHistoryApiData] =
    useState<PortfolioHistoryApiResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const stockSymbolsKey = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ symbol: string; market: Market }> = [];
    for (const h of holdings) {
      if (h.market === "FUND") {
        const fundCode = resolveFundCode(h);
        if (!fundCode) continue;
        const k = `FUND|${fundCode}`;
        if (!seen.has(k)) {
          seen.add(k);
          list.push({ symbol: fundCode, market: "FUND" });
        }
      } else if ((h.market === "JP" || h.market === "US") && h.symbol.trim()) {
        const sym = h.symbol.trim().toUpperCase();
        const k = `${h.market}|${sym}`;
        if (!seen.has(k)) {
          seen.add(k);
          list.push({ symbol: sym, market: h.market });
        }
      }
    }
    return JSON.stringify(list);
  }, [holdings]);

  useEffect(() => {
    const parsedSymbols = JSON.parse(stockSymbolsKey) as Array<{
      symbol: string;
      market: Market;
    }>;
    let cancelled = false;

    const load = async () => {
      setHistoryLoading(true);
      try {
        const res = await fetch("/api/portfolio-history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            range,
            symbols: parsedSymbols,
            benchmarks: ["SP500", "NIKKEI225", "TOPIX"],
          }),
        });
        if (!res.ok) return;
        const json = (await res.json()) as PortfolioHistoryApiResponse;
        if (!cancelled) {
          setHistoryApiData(json);
          setHoverIdx(null);
        }
      } catch {
        // Fallback to local snapshots when offline
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [range, stockSymbolsKey]);

  const recordedOnlySeries = useMemo<ReconstructedPoint[]>(() => {
    if (dailySnapshots.length === 0) return [];
    const sorted = [...dailySnapshots].sort((a, b) =>
      a.date.localeCompare(b.date),
    );
    const anchorDate = sorted[0].date;
    const bAnchors: Partial<Record<BenchmarkId, number>> = {};
    for (const bId of ["SP500", "NIKKEI225", "TOPIX"] as const) {
      const startVal = findCloseOnOrBefore(
        historyApiData?.benchmarks[bId],
        anchorDate,
      );
      if (startVal && startVal > 0) bAnchors[bId] = startVal;
    }

    let cumulativeFactor = 1;
    const pts: ReconstructedPoint[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const cur = sorted[i];
      if (i > 0) {
        const prev = sorted[i - 1];
        const deltaCost = cur.totalCostJpy - prev.totalCostJpy;
        const denom = prev.totalValueJpy + Math.max(0, deltaCost);
        if (denom > 0) {
          const stepRet =
            (cur.totalValueJpy - (prev.totalValueJpy + deltaCost)) / denom;
          cumulativeFactor *= 1 + Math.max(-0.35, Math.min(0.35, stepRet));
        }
      }
      const bRatios: Partial<Record<BenchmarkId, number>> = {};
      for (const bId of ["SP500", "NIKKEI225", "TOPIX"] as const) {
        const anc = bAnchors[bId];
        const bVal = findCloseOnOrBefore(
          historyApiData?.benchmarks[bId],
          cur.date,
        );
        if (anc && bVal) bRatios[bId] = (bVal - anc) / anc;
      }
      pts.push({
        date: cur.date,
        valueJpy: cur.totalValueJpy,
        costJpy: cur.totalCostJpy,
        portfolioReturnRatio: cumulativeFactor - 1,
        benchmarks: bRatios,
      });
    }
    return pts;
  }, [dailySnapshots, historyApiData]);

  const hybridSeries = useMemo(
    () =>
      buildHybridSeries(
        holdings,
        trades,
        dailySnapshots,
        historyApiData,
        usdJpyRate,
      ),
    [holdings, trades, dailySnapshots, historyApiData, usdJpyRate],
  );

  const chartSeries =
    sourceMode === "recorded" ? recordedOnlySeries : hybridSeries;

  const activePoint =
    chartSeries.length > 0
      ? chartSeries[
          hoverIdx !== null && hoverIdx < chartSeries.length
            ? hoverIdx
            : chartSeries.length - 1
        ]
      : null;

  const toggleBenchmark = (id: BenchmarkId) => {
    setActiveBenchmarks((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // --- Section 2 (④): New NISA Quota Tracker ---
  const currentCalendarYear = useSyncExternalStore(
    noopSubscribe,
    () => CLIENT_BOOT_YEAR,
    () => 2026,
  );
  const nisaYears = useMemo(() => {
    const years = new Set<number>([2024, 2025, 2026, currentCalendarYear]);
    for (const t of trades) {
      const y = Number(t.tradeDate.slice(0, 4));
      if (Number.isInteger(y) && y >= 2024 && y <= 2035) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [trades, currentCalendarYear]);

  const selectedNisaYear = nisaConfig.targetYear ?? currentCalendarYear;
  const [nisaEditorOpen, setNisaEditorOpen] = useState(false);
  const [annualGrowthDraft, setAnnualGrowthDraft] = useState("");
  const [annualTsumitateDraft, setAnnualTsumitateDraft] = useState("");
  const [lifeGrowthAdjDraft, setLifeGrowthAdjDraft] = useState("");
  const [lifeTsumitateAdjDraft, setLifeTsumitateAdjDraft] = useState("");

  const derivedFxMap = useMemo(() => deriveAcquisitionFxRates(trades), [trades]);

  const nisaStats = useMemo(() => {
    const yearPrefix = String(selectedNisaYear);
    let tradesAnnualGrowthJpy = 0;
    let tradesAnnualTsumitateJpy = 0;

    for (const t of trades) {
      if (t.side !== "BUY" || !t.tradeDate.startsWith(yearPrefix)) continue;
      if (t.accountType === "NISA_GROWTH") {
        tradesAnnualGrowthJpy += t.settlementAmountJpy;
      } else if (t.accountType === "NISA_TSUMITATE") {
        tradesAnnualTsumitateJpy += t.settlementAmountJpy;
      }
    }

    let holdingsLifetimeGrowthBookJpy = 0;
    let holdingsLifetimeTsumitateBookJpy = 0;
    let legacyNisaCount = 0;

    for (const h of holdings) {
      if (h.accountType === "NISA_LEGACY") {
        legacyNisaCount += 1;
        continue;
      }
      if (
        h.accountType !== "NISA_GROWTH" &&
        h.accountType !== "NISA_TSUMITATE"
      ) {
        continue;
      }
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      if (h.accountType === "NISA_GROWTH") {
        holdingsLifetimeGrowthBookJpy += val.costJpy;
      } else {
        holdingsLifetimeTsumitateBookJpy += val.costJpy;
      }
    }

    const annualGrowthUsed =
      typeof nisaConfig.manualAnnualGrowthJpy === "number"
        ? nisaConfig.manualAnnualGrowthJpy
        : Math.round(tradesAnnualGrowthJpy);
    const annualTsumitateUsed =
      typeof nisaConfig.manualAnnualTsumitateJpy === "number"
        ? nisaConfig.manualAnnualTsumitateJpy
        : Math.round(tradesAnnualTsumitateJpy);
    const annualTotalUsed = annualGrowthUsed + annualTsumitateUsed;

    const lifetimeGrowthUsed = Math.max(
      0,
      Math.round(holdingsLifetimeGrowthBookJpy) +
        (nisaConfig.manualLifetimeGrowthAdjustmentJpy ?? 0),
    );
    const lifetimeTsumitateUsed = Math.max(
      0,
      Math.round(holdingsLifetimeTsumitateBookJpy) +
        (nisaConfig.manualLifetimeTsumitateAdjustmentJpy ?? 0),
    );
    const lifetimeTotalUsed = lifetimeGrowthUsed + lifetimeTsumitateUsed;

    return {
      annualGrowthUsed,
      annualTsumitateUsed,
      annualTotalUsed,
      annualGrowthRemaining: Math.max(
        0,
        NISA_ANNUAL_GROWTH_LIMIT - annualGrowthUsed,
      ),
      annualTsumitateRemaining: Math.max(
        0,
        NISA_ANNUAL_TSUMITATE_LIMIT - annualTsumitateUsed,
      ),
      annualTotalRemaining: Math.max(
        0,
        NISA_ANNUAL_TOTAL_LIMIT - annualTotalUsed,
      ),
      lifetimeGrowthUsed,
      lifetimeTsumitateUsed,
      lifetimeTotalUsed,
      lifetimeGrowthRemaining: Math.max(
        0,
        NISA_LIFETIME_GROWTH_LIMIT - lifetimeGrowthUsed,
      ),
      lifetimeTotalRemaining: Math.max(
        0,
        NISA_LIFETIME_TOTAL_LIMIT - lifetimeTotalUsed,
      ),
      hasManualAnnual:
        typeof nisaConfig.manualAnnualGrowthJpy === "number" ||
        typeof nisaConfig.manualAnnualTsumitateJpy === "number",
      hasManualLifetime:
        Boolean(nisaConfig.manualLifetimeGrowthAdjustmentJpy) ||
        Boolean(nisaConfig.manualLifetimeTsumitateAdjustmentJpy),
      legacyNisaCount,
    };
  }, [selectedNisaYear, trades, holdings, derivedFxMap, usdJpyRate, nisaConfig]);

  const openNisaEditor = () => {
    setAnnualGrowthDraft(
      typeof nisaConfig.manualAnnualGrowthJpy === "number"
        ? String(nisaConfig.manualAnnualGrowthJpy)
        : "",
    );
    setAnnualTsumitateDraft(
      typeof nisaConfig.manualAnnualTsumitateJpy === "number"
        ? String(nisaConfig.manualAnnualTsumitateJpy)
        : "",
    );
    setLifeGrowthAdjDraft(
      nisaConfig.manualLifetimeGrowthAdjustmentJpy
        ? String(nisaConfig.manualLifetimeGrowthAdjustmentJpy)
        : "",
    );
    setLifeTsumitateAdjDraft(
      nisaConfig.manualLifetimeTsumitateAdjustmentJpy
        ? String(nisaConfig.manualLifetimeTsumitateAdjustmentJpy)
        : "",
    );
    setNisaEditorOpen(true);
  };

  const handleSaveNisaAdjustments = (e: React.FormEvent) => {
    e.preventDefault();
    const parseOpt = (raw: string, allowNegative = false) => {
      const trimmed = raw.trim();
      if (!trimmed) return undefined;
      const n = Number(trimmed);
      if (!Number.isFinite(n)) return undefined;
      if (!allowNegative && n < 0) return 0;
      return Math.round(n);
    };
    updateNisaConfig({
      manualAnnualGrowthJpy: parseOpt(annualGrowthDraft),
      manualAnnualTsumitateJpy: parseOpt(annualTsumitateDraft),
      manualLifetimeGrowthAdjustmentJpy: parseOpt(lifeGrowthAdjDraft, true),
      manualLifetimeTsumitateAdjustmentJpy: parseOpt(
        lifeTsumitateAdjDraft,
        true,
      ),
    });
    setNisaEditorOpen(false);
  };

  // --- Section 3 (③): Annual Performance Report & Tax-Loss Harvesting Simulator ---
  const annualReports = useMemo(() => {
    const byYear = new Map<
      string,
      {
        year: string;
        realizedTaxableJpy: number;
        realizedNisaJpy: number;
        sellCount: number;
        buyTotalJpy: number;
        dividendNetJpy: number;
        dividendTaxableGrossJpy: number;
        dividendCount: number;
      }
    >();

    const ensure = (y: string) => {
      let row = byYear.get(y);
      if (!row) {
        row = {
          year: y,
          realizedTaxableJpy: 0,
          realizedNisaJpy: 0,
          sellCount: 0,
          buyTotalJpy: 0,
          dividendNetJpy: 0,
          dividendTaxableGrossJpy: 0,
          dividendCount: 0,
        };
        byYear.set(y, row);
      }
      return row;
    };

    for (const t of trades) {
      const y = t.tradeDate.slice(0, 4);
      if (!/^\d{4}$/.test(y)) continue;
      const row = ensure(y);
      if (t.side === "BUY") {
        row.buyTotalJpy += t.settlementAmountJpy;
      } else {
        row.sellCount += 1;
        if (typeof t.realizedPnlJpy === "number") {
          if (isNisaAccount(t.accountType)) {
            row.realizedNisaJpy += t.realizedPnlJpy;
          } else {
            row.realizedTaxableJpy += t.realizedPnlJpy;
          }
        }
      }
    }

    for (const d of dividends) {
      const y = d.paymentDate.slice(0, 4);
      if (!/^\d{4}$/.test(y)) continue;
      const row = ensure(y);
      row.dividendCount += 1;
      row.dividendNetJpy += d.netAmountJpy;
      if (!isNisaAccount(d.accountType)) {
        const fx = d.currency === "USD" ? (d.fxRate ?? usdJpyRate) : 1;
        row.dividendTaxableGrossJpy += Math.round(d.grossAmount * fx);
      }
    }

    return Array.from(byYear.values())
      .map((r) => {
        const realizedTotalJpy = r.realizedTaxableJpy + r.realizedNisaJpy;
        const confirmedTotalJpy = realizedTotalJpy + r.dividendNetJpy;
        return {
          ...r,
          realizedTotalJpy,
          confirmedTotalJpy,
        };
      })
      .sort((a, b) => b.year.localeCompare(a.year));
  }, [trades, dividends, usdJpyRate]);

  const [taxSimYear, setTaxSimYear] = usePersistentState<string>(
    "analytics.taxSimYear",
    () => String(currentCalendarYear),
  );
  const [includeTaxableDividends, setIncludeTaxableDividends] =
    usePersistentState("analytics.includeTaxableDividends", true);
  const [customTaxableGainOverride, setCustomTaxableGainOverride] =
    usePersistentState("analytics.customTaxableGainOverride", "");
  const [selectedHarvestMap, setSelectedHarvestMap] = usePersistentState<
    Record<string, { checked: boolean; quantity: number }>
  >("analytics.selectedHarvestMap", {});

  const lossCandidates = useMemo(() => {
    const taxableLosses: Array<{
      holding: Holding;
      costJpy: number;
      marketValueJpy: number;
      pnlJpy: number;
      pnlRatio: number;
    }> = [];
    let nisaLossExcludedCount = 0;

    for (const h of holdings) {
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      if (val.pnlJpy >= -1) continue;
      if (isNisaAccount(h.accountType)) {
        nisaLossExcludedCount += 1;
        continue;
      }
      taxableLosses.push({
        holding: h,
        costJpy: val.costJpy,
        marketValueJpy: val.marketValueJpy,
        pnlJpy: val.pnlJpy,
        pnlRatio: val.pnlRatio,
      });
    }

    taxableLosses.sort((a, b) => a.pnlJpy - b.pnlJpy);
    return { taxableLosses, nisaLossExcludedCount };
  }, [holdings, derivedFxMap, usdJpyRate]);

  const taxSimSummary = useMemo(() => {
    const matchedYearRow = annualReports.find((r) => r.year === taxSimYear);
    const autoRealizedGain = matchedYearRow?.realizedTaxableJpy ?? 0;
    const autoDividendGross = includeTaxableDividends
      ? (matchedYearRow?.dividendTaxableGrossJpy ?? 0)
      : 0;
    const autoTaxableProfit = autoRealizedGain + autoDividendGross;

    const overrideTrimmed = customTaxableGainOverride.trim();
    const overrideNum =
      overrideTrimmed !== "" && Number.isFinite(Number(overrideTrimmed))
        ? Math.round(Number(overrideTrimmed))
        : null;

    const baseTaxableProfitJpy = overrideNum ?? autoTaxableProfit;

    let selectedLossJpy = 0;
    let selectedPositionCount = 0;

    for (const cand of lossCandidates.taxableLosses) {
      const sel = selectedHarvestMap[cand.holding.id];
      const isChecked = sel ? sel.checked : true;
      if (!isChecked) continue;
      const qty = Math.min(
        cand.holding.quantity,
        Math.max(0, sel ? sel.quantity : cand.holding.quantity),
      );
      if (qty <= 0 || cand.holding.quantity <= 0) continue;
      const ratio = qty / cand.holding.quantity;
      selectedLossJpy += Math.round(cand.pnlJpy * ratio);
      selectedPositionCount += 1;
    }

    const absHarvestLoss = Math.abs(selectedLossJpy);
    const offsettableProfitJpy = Math.min(
      Math.max(0, baseTaxableProfitJpy),
      absHarvestLoss,
    );
    const estimatedTaxRefundJpy = Math.round(
      offsettableProfitJpy * TAX_RATE_JP,
    );
    const netProfitAfterOffsetJpy = baseTaxableProfitJpy + selectedLossJpy;
    const carryForwardLossJpy = Math.max(
      0,
      absHarvestLoss - Math.max(0, baseTaxableProfitJpy),
    );

    return {
      autoRealizedGain,
      autoDividendGross,
      autoTaxableProfit,
      isOverridden: overrideNum !== null,
      baseTaxableProfitJpy,
      selectedLossJpy,
      selectedPositionCount,
      offsettableProfitJpy,
      estimatedTaxRefundJpy,
      netProfitAfterOffsetJpy,
      carryForwardLossJpy,
    };
  }, [
    annualReports,
    taxSimYear,
    includeTaxableDividends,
    customTaxableGainOverride,
    lossCandidates.taxableLosses,
    selectedHarvestMap,
  ]);

  // --- SVG Geometry for Asset Trend Chart ---
  const svgW = 760;
  const svgH = 260;
  const padL = 58;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const chartGeometry = useMemo(() => {
    if (chartSeries.length < 2) return null;

    const values: number[] = [];
    if (chartMetric === "return_pct") {
      values.push(0);
      for (const p of chartSeries) {
        values.push(p.portfolioReturnRatio * 100);
        for (const bId of activeBenchmarks) {
          const bv = p.benchmarks[bId];
          if (typeof bv === "number") values.push(bv * 100);
        }
      }
    } else {
      for (const p of chartSeries) {
        values.push(p.valueJpy, p.costJpy);
      }
    }

    let minY = Math.min(...values);
    let maxY = Math.max(...values);
    if (minY === maxY) {
      minY -= 1;
      maxY += 1;
    }
    const span = maxY - minY;
    minY -= span * 0.08;
    maxY += span * 0.08;

    const xAt = (i: number) =>
      padL + (i / (chartSeries.length - 1)) * plotW;
    const yAt = (v: number) =>
      padT + (1 - (v - minY) / (maxY - minY)) * plotH;

    const buildPath = (getter: (p: ReconstructedPoint) => number | null) => {
      const cmds: string[] = [];
      let started = false;
      for (let i = 0; i < chartSeries.length; i += 1) {
        const val = getter(chartSeries[i]);
        if (val === null || !Number.isFinite(val)) continue;
        const x = xAt(i).toFixed(1);
        const y = yAt(val).toFixed(1);
        cmds.push(`${started ? "L" : "M"}${x},${y}`);
        started = true;
      }
      return cmds.join(" ");
    };

    const portfolioPath =
      chartMetric === "return_pct"
        ? buildPath((p) => p.portfolioReturnRatio * 100)
        : buildPath((p) => p.valueJpy);

    const costPath =
      chartMetric === "value_jpy" ? buildPath((p) => p.costJpy) : null;

    const benchmarkPaths: Array<{
      id: BenchmarkId;
      path: string;
      color: string;
    }> = [];
    if (chartMetric === "return_pct") {
      for (const bId of activeBenchmarks) {
        const d = buildPath((p) =>
          typeof p.benchmarks[bId] === "number"
            ? (p.benchmarks[bId] as number) * 100
            : null,
        );
        if (d) {
          benchmarkPaths.push({
            id: bId,
            path: d,
            color: BENCHMARK_META[bId].color,
          });
        }
      }
    }

    const ticksY: Array<{ y: number; label: string }> = [];
    for (let t = 0; t <= 4; t += 1) {
      const v = minY + ((maxY - minY) * t) / 4;
      const label =
        chartMetric === "return_pct"
          ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`
          : privacyMode
            ? "¥•••"
            : v >= 10000
              ? `¥${Math.round(v / 10000).toLocaleString()}万`
              : `¥${Math.round(v).toLocaleString()}`;
      ticksY.push({ y: yAt(v), label });
    }

    const zeroY =
      chartMetric === "return_pct" && minY <= 0 && maxY >= 0 ? yAt(0) : null;

    return {
      xAt,
      yAt,
      portfolioPath,
      costPath,
      benchmarkPaths,
      ticksY,
      zeroY,
    };
  }, [chartSeries, chartMetric, activeBenchmarks, plotW, plotH, privacyMode]);

  const handleChartPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || chartSeries.length < 2) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * svgW;
    const ratio = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    const idx = Math.round(ratio * (chartSeries.length - 1));
    setHoverIdx(idx);
  };

  const maxAnnualAbs = useMemo(() => {
    let m = 1;
    for (const r of annualReports) {
      m = Math.max(
        m,
        Math.abs(r.confirmedTotalJpy),
        Math.abs(r.realizedTotalJpy) + Math.abs(r.dividendNetJpy),
      );
    }
    return m;
  }, [annualReports]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            資産分析・NISA・損益レポート
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            資産推移と主要インデックス比較、新NISA非課税枠の消化状況、年次確定損益と損出し（損益通算）試算をローカルで確認できます。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <a
            href="#section-trend"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            資産推移・指数比較
          </a>
          <a
            href="#section-risk-stress"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            リスク・ストレステスト
          </a>
          <a
            href="#section-nisa"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            新NISA枠
          </a>
          <a
            href="#section-annual-tax"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            年次損益・損出し
          </a>
          <a
            href="#section-trade-stats"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            トレード成績・タグ
          </a>
          <a
            href="#section-events-calendar"
            className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
          >
            権利落ち・決算カレンダー
          </a>
        </div>
      </div>

      {/* SECTION 1 (②): Portfolio Trend & Benchmark Comparison */}
      <section
        id="section-trend"
        className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-ink">
                資産推移 ＆ インデックス比較
              </h2>
              {historyLoading && (
                <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  市場データ取得中...
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              日次ローカルスナップショット（現在 {dailySnapshots.length}日分記録）と過去株価からの遡及推定を組み合わせて推移を表示します。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Metric Toggle */}
            <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setChartMetric("return_pct")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  chartMetric === "return_pct"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                騰落率・指数比較 (%)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric("value_jpy")}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  chartMetric === "value_jpy"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                評価額・元本推移 (円)
              </button>
            </div>

            {/* Source Mode Toggle */}
            <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSourceMode("hybrid")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  sourceMode === "hybrid"
                    ? "bg-card text-ink shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                遡及推定＋記録
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("recorded")}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  sourceMode === "recorded"
                    ? "bg-card text-ink shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                記録のみ ({dailySnapshots.length})
              </button>
            </div>

            {/* Range Selector */}
            {sourceMode === "hybrid" && (
              <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRange(opt.value)}
                    className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                      range === opt.value
                        ? "bg-brand text-white"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Benchmark Selector & Active Readout Bar */}
        <div className="mt-4 flex flex-col gap-2.5 rounded-xl bg-subtle/60 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1">
            {activePoint ? (
              <>
                <span className="font-semibold text-ink-secondary">
                  {formatDateJP(activePoint.date)}
                </span>
                <span>
                  評価額{" "}
                  <strong className="text-ink">
                    {formatJpyMasked(activePoint.valueJpy, privacyMode)}
                  </strong>
                </span>
                <span>
                  元本{" "}
                  <strong className="text-ink-secondary">
                    {formatJpyMasked(activePoint.costJpy, privacyMode)}
                  </strong>
                </span>
                <span>
                  期間騰落率{" "}
                  <strong
                    className={
                      activePoint.portfolioReturnRatio >= 0
                        ? "text-gain"
                        : "text-loss"
                    }
                  >
                    {formatPercent(activePoint.portfolioReturnRatio)}
                  </strong>
                </span>
                {chartMetric === "return_pct" &&
                  activeBenchmarks.map((bId) => {
                    const bv = activePoint.benchmarks[bId];
                    if (typeof bv !== "number") return null;
                    return (
                      <span key={bId} className="flex items-center gap-1">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: BENCHMARK_META[bId].color }}
                        />
                        {BENCHMARK_META[bId].label}{" "}
                        <strong>{formatPercent(bv)}</strong>
                      </span>
                    );
                  })}
              </>
            ) : (
              <span className="text-ink-muted">表示データがありません</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {chartMetric === "return_pct" ? (
              (["SP500", "NIKKEI225", "TOPIX"] as const).map((bId) => {
                const active = activeBenchmarks.includes(bId);
                return (
                  <button
                    key={bId}
                    type="button"
                    onClick={() => toggleBenchmark(bId)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? "border-transparent bg-card text-ink shadow-2xs ring-1 ring-hairline"
                        : "border-hairline bg-transparent text-ink-muted opacity-65 hover:opacity-100"
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: BENCHMARK_META[bId].color }}
                    />
                    {BENCHMARK_META[bId].label}
                  </button>
                );
              })
            ) : (
              <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-teal-600" />
                  評価額合計
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-3 border-t-2 border-dashed border-slate-400" />
                  取得総額（元本）
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Chart Canvas */}
        {holdings.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-border-strong p-10 text-center text-xs text-ink-muted">
            保有銘柄を登録またはCSVインポートすると、資産推移とインデックス比較グラフが表示されます。
          </div>
        ) : !chartGeometry ? (
          <div className="mt-4 rounded-xl border border-hairline bg-canvas/40 p-8 text-center text-xs text-ink-secondary">
            <p className="font-semibold text-ink">
              {sourceMode === "recorded"
                ? `記録済みスナップショットが現在 ${dailySnapshots.length}日分のため、折れ線グラフの描画には2日以上の記録が必要です。`
                : "過去価格データを読み込んでいます..."}
            </p>
            {sourceMode === "recorded" && (
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={recordTodaySnapshot}
                  className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink hover:bg-subtle"
                >
                  本日の評価額を記録・更新
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode("hybrid")}
                  className="rounded-lg bg-brand px-3.5 py-1.5 font-semibold text-white hover:bg-brand-hover"
                >
                  遡及推定＋記録モードで見る
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="h-60 w-full touch-none select-none sm:h-64"
              onPointerMove={handleChartPointerMove}
              onPointerLeave={() => setHoverIdx(null)}
            >
              <rect
                x={padL}
                y={padT}
                width={plotW}
                height={plotH}
                fill="var(--chart-bg)"
                rx={6}
              />

              {chartGeometry.ticksY.map((t, idx) => (
                <g key={idx}>
                  <line
                    x1={padL}
                    x2={svgW - padR}
                    y1={t.y}
                    y2={t.y}
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL - 6}
                    y={t.y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--chart-axis)"
                  >
                    {t.label}
                  </text>
                </g>
              ))}

              {chartGeometry.zeroY !== null && (
                <line
                  x1={padL}
                  x2={svgW - padR}
                  y1={chartGeometry.zeroY}
                  y2={chartGeometry.zeroY}
                  stroke="var(--chart-axis)"
                  strokeWidth={1}
                  opacity={0.45}
                />
              )}

              {/* X-axis Start / Mid / End labels */}
              {[0, Math.floor((chartSeries.length - 1) / 2), chartSeries.length - 1].map(
                (i, idx) => (
                  <text
                    key={idx}
                    x={chartGeometry.xAt(i)}
                    y={svgH - 6}
                    textAnchor={
                      idx === 0 ? "start" : idx === 2 ? "end" : "middle"
                    }
                    fontSize="10"
                    fill="var(--chart-axis)"
                  >
                    {formatDateJP(chartSeries[i].date)}
                  </text>
                ),
              )}

              {/* Benchmark paths */}
              {chartGeometry.benchmarkPaths.map((bp) => (
                <path
                  key={bp.id}
                  d={bp.path}
                  fill="none"
                  stroke={bp.color}
                  strokeWidth={1.7}
                  opacity={0.85}
                />
              ))}

              {/* Cost basis dashed path in JPY view */}
              {chartGeometry.costPath && (
                <path
                  d={chartGeometry.costPath}
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth={1.8}
                  strokeDasharray="5 4"
                />
              )}

              {/* Primary Portfolio path */}
              <path
                d={chartGeometry.portfolioPath}
                fill="none"
                stroke="#0d9488"
                strokeWidth={2.5}
              />

              {/* Hover crosshair */}
              {hoverIdx !== null && hoverIdx < chartSeries.length && (
                <g>
                  <line
                    x1={chartGeometry.xAt(hoverIdx)}
                    x2={chartGeometry.xAt(hoverIdx)}
                    y1={padT}
                    y2={svgH - padB}
                    stroke="var(--chart-axis)"
                    strokeDasharray="3 3"
                  />
                  <circle
                    cx={chartGeometry.xAt(hoverIdx)}
                    cy={chartGeometry.yAt(
                      chartMetric === "return_pct"
                        ? chartSeries[hoverIdx].portfolioReturnRatio * 100
                        : chartSeries[hoverIdx].valueJpy,
                    )}
                    r={4.5}
                    fill="#0d9488"
                    stroke="var(--surface-card)"
                    strokeWidth={2}
                  />
                </g>
              )}
            </svg>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
              <span>
                ※ 騰落率比較（%）は追加買付・売却による元本増減を除いた時間加重リターン（TWR概算）で各指数と比較しています。
              </span>
              <button
                type="button"
                onClick={recordTodaySnapshot}
                className="font-semibold text-brand hover:underline"
              >
                本日の評価額スナップショットを更新
              </button>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 1.5: Risk Metrics, Drawdown & Stress Test */}
      <PortfolioRiskSection
        chartSeries={chartSeries}
        activeBenchmarks={activeBenchmarks}
        rangeLabel={
          sourceMode === "recorded"
            ? "記録全期間"
            : (RANGE_OPTIONS.find((o) => o.value === range)?.label ?? range)
        }
        holdings={holdings}
        dividendForecasts={dividendForecasts}
        derivedFxMap={derivedFxMap}
        usdJpyRate={usdJpyRate}
        privacyMode={privacyMode}
      />

      {/* SECTION 2 (④): New NISA Tax-Exempt Quota Tracker */}
      <section
        id="section-nisa"
        className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-ink">
                新NISA 非課税枠トラッカー
              </h2>
              <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand">
                年間 360万円 / 生涯 1,800万円
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              約定履歴（年間買付枠）と現在の新NISA保有銘柄の取得簿価（生涯投資枠）から残り非課税枠を集計します。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="新NISA対象年"
              value={selectedNisaYear}
              onChange={(e) =>
                updateNisaConfig({ targetYear: Number(e.target.value) })
              }
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
            >
              {nisaYears.map((y) => (
                <option key={y} value={y}>
                  {y}年 年間投資枠
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                nisaEditorOpen ? setNisaEditorOpen(false) : openNisaEditor()
              }
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
            >
              {nisaEditorOpen ? "補正を閉じる" : "他社分・手動補正"}
            </button>
          </div>
        </div>

        {/* Optional Manual Adjustment Drawer */}
        {nisaEditorOpen && (
          <form
            onSubmit={handleSaveNisaAdjustments}
            className="mt-4 rounded-xl border border-brand/25 bg-brand-soft/35 p-4 text-xs"
          >
            <div className="font-bold text-ink">
              新NISA 利用枠の手動補正（任意）
            </div>
            <p className="mt-0.5 text-[11px] text-ink-secondary">
              約定履歴CSVを取り込んでいない場合の年間利用額上書きや、他社NISA・未取込分の生涯簿価加算を設定できます（空欄で自動集計に戻ります）。
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block font-medium text-ink-secondary">
                  {selectedNisaYear}年 成長投資枠 利用額上書き (円)
                </label>
                <input
                  type="number"
                  step="1000"
                  min="0"
                  value={annualGrowthDraft}
                  onChange={(e) => setAnnualGrowthDraft(e.target.value)}
                  placeholder="空欄＝約定履歴から集計"
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-ink-secondary">
                  {selectedNisaYear}年 つみたて枠 利用額上書き (円)
                </label>
                <input
                  type="number"
                  step="1000"
                  min="0"
                  value={annualTsumitateDraft}
                  onChange={(e) => setAnnualTsumitateDraft(e.target.value)}
                  placeholder="空欄＝約定履歴から集計"
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-ink-secondary">
                  生涯 成長投資枠 加算補正 (円)
                </label>
                <input
                  type="number"
                  step="1000"
                  value={lifeGrowthAdjDraft}
                  onChange={(e) => setLifeGrowthAdjDraft(e.target.value)}
                  placeholder="例: 500000"
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-medium text-ink-secondary">
                  生涯 つみたて枠 加算補正 (円)
                </label>
                <input
                  type="number"
                  step="1000"
                  value={lifeTsumitateAdjDraft}
                  onChange={(e) => setLifeTsumitateAdjDraft(e.target.value)}
                  placeholder="例: 400000"
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  updateNisaConfig({
                    manualAnnualGrowthJpy: undefined,
                    manualAnnualTsumitateJpy: undefined,
                    manualLifetimeGrowthAdjustmentJpy: undefined,
                    manualLifetimeTsumitateAdjustmentJpy: undefined,
                  });
                  setNisaEditorOpen(false);
                }}
                className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary hover:bg-subtle"
              >
                補正をリセット
              </button>
              <button
                type="submit"
                className="rounded-lg bg-brand px-4 py-1.5 font-semibold text-white hover:bg-brand-hover"
              >
                保存する
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* Annual Quota Card */}
          <div className="rounded-xl border border-hairline bg-subtle/45 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">
                {selectedNisaYear}年 年間投資枠（上限 360万円）
              </span>
              <span className="rounded bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                {nisaStats.hasManualAnnual ? "手動補正あり" : "約定履歴より自動集計"}
              </span>
            </div>

            <div className="tabular-nums mt-2 flex items-baseline justify-between gap-2">
              <div>
                <span className="text-xl font-bold text-ink">
                  {formatJpyMasked(nisaStats.annualTotalUsed, privacyMode)}
                </span>
                <span className="ml-1.5 text-xs text-ink-muted">利用済</span>
              </div>
              <div className="text-right text-xs">
                <span className="text-ink-muted">残り </span>
                <strong className="text-brand">
                  {formatJpyMasked(nisaStats.annualTotalRemaining, privacyMode)}
                </strong>
                <span className="ml-1 text-ink-muted">
                  ({((nisaStats.annualTotalUsed / NISA_ANNUAL_TOTAL_LIMIT) * 100).toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-card">
              <div
                className="h-full rounded-full bg-brand transition-all"
                style={{
                  width: `${Math.min(100, (nisaStats.annualTotalUsed / NISA_ANNUAL_TOTAL_LIMIT) * 100)}%`,
                }}
              />
            </div>

            <div className="mt-4 space-y-2.5 border-t border-hairline pt-3 text-xs">
              <div>
                <div className="tabular-nums flex justify-between">
                  <span className="font-medium text-ink-secondary">
                    成長投資枠（年240万円）
                  </span>
                  <span>
                    <strong className="text-ink">
                      {formatJpyMasked(nisaStats.annualGrowthUsed, privacyMode)}
                    </strong>{" "}
                    <span className="text-ink-muted">
                      / 残 {formatJpyMasked(nisaStats.annualGrowthRemaining, privacyMode)}
                    </span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-card">
                  <div
                    className="h-full rounded-full bg-sky-500"
                    style={{
                      width: `${Math.min(100, (nisaStats.annualGrowthUsed / NISA_ANNUAL_GROWTH_LIMIT) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="tabular-nums flex justify-between">
                  <span className="font-medium text-ink-secondary">
                    つみたて投資枠（年120万円）
                  </span>
                  <span>
                    <strong className="text-ink">
                      {formatJpyMasked(nisaStats.annualTsumitateUsed, privacyMode)}
                    </strong>{" "}
                    <span className="text-ink-muted">
                      / 残 {formatJpyMasked(nisaStats.annualTsumitateRemaining, privacyMode)}
                    </span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-card">
                  <div
                    className="h-full rounded-full bg-teal-600"
                    style={{
                      width: `${Math.min(100, (nisaStats.annualTsumitateUsed / NISA_ANNUAL_TSUMITATE_LIMIT) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Lifetime Quota Card */}
          <div className="rounded-xl border border-hairline bg-subtle/45 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">
                生涯非課税保有限度額（総枠 1,800万円・簿価基準）
              </span>
              <span className="rounded bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                {nisaStats.hasManualLifetime ? "補正込み" : "保有取得額より算出"}
              </span>
            </div>

            <div className="tabular-nums mt-2 flex items-baseline justify-between gap-2">
              <div>
                <span className="text-xl font-bold text-ink">
                  {formatJpyMasked(nisaStats.lifetimeTotalUsed, privacyMode)}
                </span>
                <span className="ml-1.5 text-xs text-ink-muted">利用済（簿価）</span>
              </div>
              <div className="text-right text-xs">
                <span className="text-ink-muted">残り </span>
                <strong className="text-gain">
                  {formatJpyMasked(nisaStats.lifetimeTotalRemaining, privacyMode)}
                </strong>
                <span className="ml-1 text-ink-muted">
                  ({((nisaStats.lifetimeTotalUsed / NISA_LIFETIME_TOTAL_LIMIT) * 100).toFixed(1)}%)
                </span>
              </div>
            </div>

            <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-card">
              <div
                className="bg-sky-500 transition-all"
                style={{
                  width: `${Math.min(100, (nisaStats.lifetimeGrowthUsed / NISA_LIFETIME_TOTAL_LIMIT) * 100)}%`,
                }}
                title="成長投資枠"
              />
              <div
                className="bg-teal-600 transition-all"
                style={{
                  width: `${Math.min(100, (nisaStats.lifetimeTsumitateUsed / NISA_LIFETIME_TOTAL_LIMIT) * 100)}%`,
                }}
                title="つみたて投資枠"
              />
            </div>

            <div className="mt-4 space-y-2.5 border-t border-hairline pt-3 text-xs">
              <div>
                <div className="tabular-nums flex justify-between">
                  <span className="flex items-center gap-1.5 font-medium text-ink-secondary">
                    <span className="h-2 w-2 rounded-full bg-sky-500" />
                    成長投資枠（上限 1,200万円）
                  </span>
                  <span>
                    <strong className="text-ink">
                      {formatJpyMasked(nisaStats.lifetimeGrowthUsed, privacyMode)}
                    </strong>{" "}
                    <span className="text-ink-muted">
                      / 残 {formatJpyMasked(nisaStats.lifetimeGrowthRemaining, privacyMode)}
                    </span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-card">
                  <div
                    className="h-full rounded-full bg-sky-500"
                    style={{
                      width: `${Math.min(100, (nisaStats.lifetimeGrowthUsed / NISA_LIFETIME_GROWTH_LIMIT) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div className="tabular-nums flex justify-between pt-0.5">
                <span className="flex items-center gap-1.5 font-medium text-ink-secondary">
                  <span className="h-2 w-2 rounded-full bg-teal-600" />
                  つみたて投資枠（総枠1,800万円内）
                </span>
                <strong className="text-ink">
                  {formatJpyMasked(nisaStats.lifetimeTsumitateUsed, privacyMode)}
                </strong>
              </div>
            </div>
          </div>
        </div>

        {nisaStats.legacyNisaCount > 0 && (
          <p className="mt-2.5 text-[11px] text-ink-muted">
            ※ 旧NISA口座の保有ポジション（{nisaStats.legacyNisaCount}件）は新NISAの1,800万円枠とは別枠のため、上記の集計から自動的に除外しています。
          </p>
        )}
      </section>

      {/* SECTION 3 (③): Annual Performance Report & Tax-Loss Harvesting Simulator */}
      <section
        id="section-annual-tax"
        className="grid gap-5 lg:grid-cols-12"
      >
        {/* Left: Annual Confirmed Performance Report */}
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5 lg:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-ink">
                年次パフォーマンスレポート
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                年ごとの確定損益（実現損益＋税引後受取配当）の推移
              </p>
            </div>
            <Link
              href="/trades"
              className="text-xs font-semibold text-brand hover:underline"
            >
              売買記録へ →
            </Link>
          </div>

          {annualReports.length === 0 ? (
            <div className="mt-6 rounded-xl bg-subtle/50 p-8 text-center text-xs text-ink-muted">
              売却記録または配当受取履歴を登録すると、年次レポートが自動作成されます。
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {annualReports.map((row) => {
                const barWidth = Math.min(
                  100,
                  (Math.abs(row.confirmedTotalJpy) / maxAnnualAbs) * 100,
                );
                const positive = row.confirmedTotalJpy >= 0;
                return (
                  <div
                    key={row.year}
                    className="rounded-xl border border-hairline bg-subtle/35 p-3.5 text-xs"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-ink">
                          {row.year}年
                        </span>
                        <span className="text-[11px] text-ink-muted">
                          売却 {row.sellCount}件 / 配当 {row.dividendCount}件
                        </span>
                      </div>
                      <span
                        className={`tabular-nums text-base font-bold ${
                          positive ? "text-gain" : "text-loss"
                        }`}
                      >
                        {formatJpyMasked(
                          row.confirmedTotalJpy,
                          privacyMode,
                          true,
                        )}
                      </span>
                    </div>

                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-card">
                      <div
                        className={`h-full rounded-full ${
                          positive ? "bg-teal-600" : "bg-loss"
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>

                    <div className="tabular-nums mt-2.5 grid grid-cols-3 gap-2 border-t border-hairline pt-2 text-[11px]">
                      <div>
                        <span className="text-ink-muted">実現損益(課税)</span>
                        <div
                          className={`font-semibold ${
                            row.realizedTaxableJpy >= 0
                              ? "text-ink"
                              : "text-loss"
                          }`}
                        >
                          {formatJpyMasked(
                            row.realizedTaxableJpy,
                            privacyMode,
                            true,
                          )}
                        </div>
                      </div>
                      <div>
                        <span className="text-ink-muted">実現損益(NISA)</span>
                        <div
                          className={`font-semibold ${
                            row.realizedNisaJpy >= 0 ? "text-gain" : "text-loss"
                          }`}
                        >
                          {formatJpyMasked(
                            row.realizedNisaJpy,
                            privacyMode,
                            true,
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-ink-muted">受取配当(税引後)</span>
                        <div className="font-semibold text-gain">
                          {formatJpyMasked(
                            row.dividendNetJpy,
                            privacyMode,
                            true,
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Tax-Loss Harvesting (損出し) Simulator */}
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-ink">
                損出し（損益通算）シミュレーター
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                課税口座（特定・一般）の含み損ポジションを売却した場合の還付税額（20.315%）を試算
              </p>
            </div>
            <select
              aria-label="損益通算の対象年"
              value={taxSimYear}
              onChange={(e) => setTaxSimYear(e.target.value)}
              className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
            >
              {Array.from(
                new Set([
                  String(currentCalendarYear),
                  ...annualReports.map((r) => r.year),
                ]),
              )
                .sort((a, b) => b.localeCompare(a))
                .map((y) => (
                  <option key={y} value={y}>
                    {y}年分
                  </option>
                ))}
            </select>
          </div>

          {/* Taxable Gain Input / Summary Box */}
          <div className="mt-4 rounded-xl border border-hairline bg-subtle/45 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-ink-secondary">
                {taxSimYear}年 課税口座（特定・一般）の通算対象利益
              </span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-secondary">
                <input
                  type="checkbox"
                  checked={includeTaxableDividends}
                  onChange={(e) => setIncludeTaxableDividends(e.target.checked)}
                  className="accent-brand"
                />
                課税配当金（税引前）を含める
              </label>
            </div>

            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="tabular-nums">
                <div className="text-lg font-bold text-ink">
                  {formatJpyMasked(
                    taxSimSummary.baseTaxableProfitJpy,
                    privacyMode,
                    true,
                  )}
                </div>
                {!taxSimSummary.isOverridden && (
                  <div className="text-[11px] text-ink-muted">
                    譲渡損益{" "}
                    {formatJpyMasked(
                      taxSimSummary.autoRealizedGain,
                      privacyMode,
                      true,
                    )}{" "}
                    ＋ 課税配当{" "}
                    {formatJpyMasked(
                      taxSimSummary.autoDividendGross,
                      privacyMode,
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step="10000"
                  value={customTaxableGainOverride}
                  onChange={(e) => setCustomTaxableGainOverride(e.target.value)}
                  placeholder="利益額を手入力で試算..."
                  className="tabular-nums w-44 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
                />
                {customTaxableGainOverride && (
                  <button
                    type="button"
                    onClick={() => setCustomTaxableGainOverride("")}
                    className="rounded px-2 py-1 text-[11px] text-ink-muted hover:bg-card"
                  >
                    自動へ戻す
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Loss Candidate Holdings List */}
          <div className="mt-3">
            <div className="text-xs font-semibold text-ink-secondary">
              課税口座の含み損ポジション（売却シミュレーション選択）
            </div>

            {lossCandidates.taxableLosses.length === 0 ? (
              <div className="mt-2 rounded-xl border border-dashed border-border-strong p-5 text-center text-xs text-ink-muted">
                現在、特定口座・一般口座に含み損の保有銘柄はありません。
              </div>
            ) : (
              <ul className="mt-2 divide-y divide-hairline rounded-xl border border-hairline">
                {lossCandidates.taxableLosses.map((item) => {
                  const sel = selectedHarvestMap[item.holding.id];
                  const checked = sel ? sel.checked : true;
                  const qty = sel ? sel.quantity : item.holding.quantity;
                  const ratio =
                    item.holding.quantity > 0
                      ? Math.min(1, Math.max(0, qty / item.holding.quantity))
                      : 0;
                  const partialLossJpy = Math.round(item.pnlJpy * ratio);

                  return (
                    <li
                      key={item.holding.id}
                      className="flex flex-col gap-2 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <label className="flex min-w-0 cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedHarvestMap((prev) => ({
                              ...prev,
                              [item.holding.id]: {
                                checked: e.target.checked,
                                quantity: qty,
                              },
                            }))
                          }
                          className="mt-0.5 accent-brand"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.holding.market !== "FUND" && (
                              <span className="font-mono font-bold text-brand">
                                {item.holding.symbol}
                              </span>
                            )}
                            <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {ACCOUNT_LABELS[item.holding.accountType]}
                            </span>
                            <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-muted">
                              {MARKET_LABELS[item.holding.market]}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate font-semibold text-ink">
                            {item.holding.name}
                          </div>
                          <div className="tabular-nums text-[11px] text-ink-muted">
                            取得 {formatCurrency(item.holding.avgCost, item.holding.currency)} → 現在{" "}
                            {formatCurrency(item.holding.currentPrice, item.holding.currency)} (
                            {formatPercent(item.pnlRatio)})
                          </div>
                        </div>
                      </label>

                      <div className="tabular-nums flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max={item.holding.quantity}
                            step="any"
                            disabled={!checked}
                            value={qty}
                            onChange={(e) =>
                              setSelectedHarvestMap((prev) => ({
                                ...prev,
                                [item.holding.id]: {
                                  checked,
                                  quantity: Math.max(0, Number(e.target.value) || 0),
                                },
                              }))
                            }
                            aria-label={`${item.holding.name}の損出し数量`}
                            className="w-20 rounded border border-hairline bg-card px-2 py-1 text-right text-xs text-ink disabled:opacity-45"
                          />
                          <span className="text-[11px] text-ink-muted">
                            / {formatQuantity(item.holding.quantity, item.holding.market)}
                          </span>
                        </div>

                        <div className="w-24 text-right font-bold text-loss">
                          {checked
                            ? formatJpyMasked(partialLossJpy, privacyMode, true)
                            : "—"}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Simulation Result Summary */}
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-bold text-emerald-800">
                推定還付税額（税率 20.315% 概算）
              </span>
              <span className="tabular-nums text-xl font-bold text-gain">
                {formatJpyMasked(
                  taxSimSummary.estimatedTaxRefundJpy,
                  privacyMode,
                )}
              </span>
            </div>

            <div className="tabular-nums mt-2.5 grid grid-cols-2 gap-2 border-t border-emerald-200/70 pt-2.5 text-[11px] text-ink-secondary">
              <div>
                選択した損出し額:{" "}
                <strong className="text-loss">
                  {formatJpyMasked(
                    taxSimSummary.selectedLossJpy,
                    privacyMode,
                    true,
                  )}
                </strong>
              </div>
              <div className="text-right">
                通算後の課税利益:{" "}
                <strong className="text-ink">
                  {formatJpyMasked(
                    Math.max(0, taxSimSummary.netProfitAfterOffsetJpy),
                    privacyMode,
                  )}
                </strong>
              </div>
            </div>

            {taxSimSummary.carryForwardLossJpy > 0 && (
              <p className="mt-2 text-[11px] text-ink-secondary">
                ※ 今年の利益を上回る損失分（
                <strong>
                  {formatJpyMasked(
                    taxSimSummary.carryForwardLossJpy,
                    privacyMode,
                  )}
                </strong>
                ）は、確定申告により翌年以降3年間の譲渡損失繰越控除の対象となります。
              </p>
            )}
          </div>

          <p className="mt-2.5 text-[11px] leading-relaxed text-ink-muted">
            ※ 本試算は所得税15.315%＋住民税5%（計20.315%）の概算です。同日中の買い戻しは平均取得単価が再計算されるため、損出しクロスを行う場合は翌営業日以降の買い戻しや手数料・外国税額控除等にご注意ください。
            {lossCandidates.nisaLossExcludedCount > 0 &&
              `（NISA口座の含み損 ${lossCandidates.nisaLossExcludedCount}件は損益通算対象外のため除外しています）`}
          </p>
        </div>
      </section>

      {/* SECTION 4: Trade Win Rate, Profit Factor & Strategy Tag Analytics */}
      <div id="section-trade-stats">
        <TradePerformanceCard trades={trades} privacyMode={privacyMode} />
      </div>

      {/* SECTION 5: Earnings, Ex-Dividend & Shareholder Benefit Rights Calendar */}
      <div id="section-events-calendar">
        <EventsCalendarCard />
      </div>
    </div>
  );
}
