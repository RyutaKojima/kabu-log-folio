"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  formatCurrencyMasked,
  formatDateJP,
  formatJpyMasked,
  formatPaymentMonths,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
  getEstimatedDividendTaxRate,
  getHoldingAcquisitionFxRate,
  isNisaAccount,
} from "@/lib/format";
import {
  DIVIDEND_CACHE_TTL_DAYS,
  buildAutoForecastFromApi,
  selectAutoFetchTargets,
} from "@/lib/dividend-cache";
import { usePortfolio } from "@/lib/portfolio-context";
import { usePersistentState } from "@/lib/use-persistent-state";
import type {
  AccountType,
  AutoDividendInfoItem,
  Currency,
  DividendForecast,
  DividendForecastSource,
  DividendRecord,
  Holding,
  Market,
} from "@/lib/types";
import {
  buildRightsMonthCalendar,
  detectThinMonths,
  findWatchlistCandidatesForMonth,
} from "@/lib/dividend-analytics";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { DividendCompositionSection } from "./dividend-composition-section";
import { DividendGoalSimulator } from "./dividend-goal-simulator";

type ActiveTab = "forecast" | "history";
type ChartMode = "forecast" | "actual";
type TaxDisplayMode = "net" | "gross";
type CalendarBasis = "payment" | "rights";

interface AutoFetchSummary {
  tone: "success" | "info" | "error";
  title: string;
  detail?: string;
}

const FORECAST_SOURCE_BADGE: Record<
  DividendForecastSource,
  { label: string; className: string }
> = {
  auto: {
    label: "自動取得",
    className: "bg-emerald-50 text-gain border-emerald-200",
  },
  manual: {
    label: "手動",
    className: "bg-brand-soft text-brand border-brand/20",
  },
  sample: {
    label: "サンプル",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
};

function getMonthlyWeights(
  paymentMonths: number[],
  monthlyAmounts?: Record<number, number>,
): Map<number, number> {
  const weights = new Map<number, number>();
  const validMonths = paymentMonths.filter(
    (m) => Number.isInteger(m) && m >= 1 && m <= 12,
  );
  if (validMonths.length === 0) return weights;

  if (monthlyAmounts) {
    let sum = 0;
    let allMatched = true;
    for (const m of validMonths) {
      const amt = monthlyAmounts[m];
      if (typeof amt === "number" && Number.isFinite(amt) && amt > 0) {
        sum += amt;
      } else {
        allMatched = false;
      }
    }
    if (allMatched && sum > 0) {
      for (const m of validMonths) {
        weights.set(m, monthlyAmounts[m] / sum);
      }
      return weights;
    }
  }

  const equal = 1 / validMonths.length;
  for (const m of validMonths) {
    weights.set(m, equal);
  }
  return weights;
}
interface ForecastRow {
  holding: Holding;
  symbolKey: string;
  forecast?: DividendForecast;
  annualPerShare: number;
  paymentMonths: number[];
  annualGrossJpy: number;
  annualNetJpy: number;
  annualGrossNative: number;
  annualNetNative: number;
  yieldOnCostGross: number;
  yieldOnCostNet: number;
  yieldOnMarketGross: number;
  yieldOnMarketNet: number;
  taxRate: number;
  actualTotalJpy: number;
}

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const MONTH_PRESETS: { label: string; months: number[] }[] = [
  { label: "6月・12月（日本株3月決算）", months: [6, 12] },
  { label: "3・6・9・12月（米国株/ETF）", months: [3, 6, 9, 12] },
  { label: "2・5・8・11月", months: [2, 5, 8, 11] },
  { label: "1・4・7・10月", months: [1, 4, 7, 10] },
];

export function DividendsView() {
  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    shareholderBenefits,
    watchlist,
    usdJpyRate,
    privacyMode,
    dataMode,
    dividendIncludeFunds,
    setDividendIncludeFunds,
    upsertDividendForecast,
    mergeDividendForecasts,
    deleteDividendForecast,
    addDividend,
    deleteDividend,
  } = usePortfolio();

  const [activeTab, setActiveTab] = usePersistentState<ActiveTab>(
    "dividends.activeTab",
    "forecast",
  );
  const [chartMode, setChartMode] = usePersistentState<ChartMode>(
    "dividends.chartMode",
    "forecast",
  );
  const [calendarBasis, setCalendarBasis] = usePersistentState<CalendarBasis>(
    "dividends.calendarBasis",
    "payment",
  );
  const [taxMode, setTaxMode] = usePersistentState<TaxDisplayMode>(
    "dividends.taxMode",
    "net",
  );
  const [selectedMonth, setSelectedMonth] = usePersistentState<number | null>(
    "dividends.selectedMonth",
    null,
  );
  const [query, setQuery] = usePersistentState("dividends.query", "");
  const [marketFilter, setMarketFilter] = usePersistentState<"ALL" | Market>(
    "dividends.marketFilter",
    "ALL",
  );

  // Mutual fund (FUND) inclusion scope: applies to KPIs, monthly chart, forecast list and history
  const includeFunds = dividendIncludeFunds;
  const scopedHoldings = useMemo(
    () =>
      includeFunds ? holdings : holdings.filter((h) => h.market !== "FUND"),
    [holdings, includeFunds],
  );
  const scopedDividends = useMemo(
    () =>
      includeFunds ? dividends : dividends.filter((d) => d.market !== "FUND"),
    [dividends, includeFunds],
  );
  const hiddenFundHoldingCount = holdings.length - scopedHoldings.length;
  const hiddenFundDividendCount = dividends.length - scopedDividends.length;
  const effectiveMarketFilter: "ALL" | Market =
    !includeFunds && marketFilter === "FUND" ? "ALL" : marketFilter;

  // Auto-fetch state
  const [autoFetching, setAutoFetching] = useState(false);
  const [autoFetchSummary, setAutoFetchSummary] =
    useState<AutoFetchSummary | null>(null);
  const autoSyncedSymbolsRef = useRef<Set<string>>(new Set());

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const d of scopedDividends) {
      const y = d.paymentDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [scopedDividends]);

  const [selectedYear, setSelectedYear] = usePersistentState<string>(
    "dividends.selectedYear",
    () => availableYears[0] ?? "ALL",
  );

  const effectiveYear =
    selectedYear === "ALL" || availableYears.includes(selectedYear)
      ? selectedYear
      : (availableYears[0] ?? "ALL");

  // Edit forecast modal state
  const [editingTarget, setEditingTarget] = useState<{
    symbolKey: string;
    name: string;
    market: Market;
    currency: Currency;
  } | null>(null);
  const [forecastPerShareDraft, setForecastPerShareDraft] = useState("");
  const [forecastMonthsDraft, setForecastMonthsDraft] = useState<number[]>([]);
  const [forecastMonthlyDraft, setForecastMonthlyDraft] = useState<
    Record<number, string>
  >({});
  const [useCustomMonthlySplit, setUseCustomMonthlySplit] = useState(false);
  const [forecastNoteDraft, setForecastNoteDraft] = useState("");
  const [draftSource, setDraftSource] =
    useState<DividendForecastSource>("manual");
  const [draftSourceLabel, setDraftSourceLabel] = useState<string | undefined>(
    undefined,
  );
  const [singleFetchLoading, setSingleFetchLoading] = useState(false);
  const [singleFetchResult, setSingleFetchResult] =
    useState<AutoDividendInfoItem | null>(null);

  // Add dividend record modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newPaymentDate, setNewPaymentDate] = useState("");
  const [newHoldingId, setNewHoldingId] = useState<string>("");
  const [newSymbol, setNewSymbol] = useState("");
  const [newName, setNewName] = useState("");
  const [newMarket, setNewMarket] = useState<Market>("JP");
  const [newCurrency, setNewCurrency] = useState<Currency>("JPY");
  const [newAccountType, setNewAccountType] =
    useState<AccountType>("SPECIFIC");
  const [newQuantity, setNewQuantity] = useState("");
  const [newGrossAmount, setNewGrossAmount] = useState("");
  const [newTaxAmount, setNewTaxAmount] = useState("");
  const [newFxRate, setNewFxRate] = useState(() => usdJpyRate.toFixed(2));
  const [newMemo, setNewMemo] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const closeActiveModal = useCallback(() => {
    setEditingTarget(null);
    setShowAddModal(false);
  }, []);
  useBodyScrollLock(editingTarget !== null || showAddModal, closeActiveModal);

  // Actual received totals by symbolKey
  const actualBySymbolKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const d of dividends) {
      const key = getDividendSymbolKey(d);
      map.set(key, (map.get(key) ?? 0) + d.netAmountJpy);
    }
    return map;
  }, [dividends]);

  const derivedFxMap = useMemo(
    () => deriveAcquisitionFxRates(trades),
    [trades],
  );

  // Enriched holding forecast rows
  const forecastRows = useMemo<ForecastRow[]>(() => {
    return scopedHoldings
      .map((holding) => {
        const symbolKey = getDividendSymbolKey(holding);
        const forecast = dividendForecasts[symbolKey];
        const annualPerShare = forecast?.annualDividendPerShare ?? 0;
        const paymentMonths = forecast?.paymentMonths ?? [];
        const acqFx = getHoldingAcquisitionFxRate(holding, derivedFxMap);
        const est = estimateHoldingDividend(
          holding,
          annualPerShare,
          usdJpyRate,
          acqFx?.rate,
        );
        return {
          holding,
          symbolKey,
          forecast,
          annualPerShare,
          paymentMonths,
          annualGrossJpy: est.annualGrossJpy,
          annualNetJpy: est.annualNetJpy,
          annualGrossNative: est.annualGrossNative,
          annualNetNative: est.annualNetNative,
          yieldOnCostGross: est.yieldOnCostGross,
          yieldOnCostNet: est.yieldOnCostNet,
          yieldOnMarketGross: est.yieldOnMarketGross,
          yieldOnMarketNet: est.yieldOnMarketNet,
          taxRate: est.taxRate,
          actualTotalJpy: actualBySymbolKey.get(symbolKey) ?? 0,
        };
      })
      .sort((a, b) => b.annualNetJpy - a.annualNetJpy);
  }, [
    scopedHoldings,
    dividendForecasts,
    usdJpyRate,
    derivedFxMap,
    actualBySymbolKey,
  ]);

  // Portfolio-wide dividend KPIs
  const kpis = useMemo(() => {
    let annualGrossJpy = 0;
    let annualNetJpy = 0;
    let totalCostJpy = 0;
    let totalMarketJpy = 0;
    let configuredCount = 0;

    for (const row of forecastRows) {
      annualGrossJpy += row.annualGrossJpy;
      annualNetJpy += row.annualNetJpy;
      const acqFx = getHoldingAcquisitionFxRate(row.holding, derivedFxMap);
      const val = evaluateHolding(row.holding, usdJpyRate, acqFx?.rate);
      totalCostJpy += val.costJpy;
      totalMarketJpy += val.marketValueJpy;
      if (row.annualPerShare > 0) configuredCount += 1;
    }

    const totalActualAllJpy = scopedDividends.reduce(
      (sum, d) => sum + d.netAmountJpy,
      0,
    );
    const latestYear = availableYears[0];
    const latestYearActualJpy = latestYear
      ? scopedDividends
          .filter((d) => d.paymentDate.startsWith(latestYear))
          .reduce((sum, d) => sum + d.netAmountJpy, 0)
      : 0;

    return {
      annualGrossJpy,
      annualNetJpy,
      monthlyNetJpy: annualNetJpy / 12,
      monthlyGrossJpy: annualGrossJpy / 12,
      yocNet: totalCostJpy > 0 ? annualNetJpy / totalCostJpy : 0,
      yocGross: totalCostJpy > 0 ? annualGrossJpy / totalCostJpy : 0,
      marketYieldNet: totalMarketJpy > 0 ? annualNetJpy / totalMarketJpy : 0,
      marketYieldGross:
        totalMarketJpy > 0 ? annualGrossJpy / totalMarketJpy : 0,
      configuredCount,
      totalActualAllJpy,
      latestYear,
      latestYearActualJpy,
    };
  }, [forecastRows, derivedFxMap, usdJpyRate, scopedDividends, availableYears]);

  // Deduplicated shareholder benefit (yutai) annual value across JP holdings
  const yutaiSummary = useMemo(() => {
    const seen = new Set<string>();
    let count = 0;
    let totalAnnualBenefitJpy = 0;
    for (const h of holdings) {
      if (h.market !== "JP") continue;
      const key = getDividendSymbolKey(h);
      if (seen.has(key)) continue;
      const benefit = shareholderBenefits[key];
      if (!benefit || !Number.isFinite(benefit.annualValueJpy) || benefit.annualValueJpy <= 0) {
        continue;
      }
      seen.add(key);
      count += 1;
      totalAnnualBenefitJpy += benefit.annualValueJpy;
    }
    return { count, totalAnnualBenefitJpy };
  }, [holdings, shareholderBenefits]);

  // Monthly breakdown for chart (1..12)
  const monthlyData = useMemo(() => {
    const buckets: {
      month: number;
      amountJpy: number;
      items: {
        key: string;
        symbol: string;
        name: string;
        accountType: AccountType;
        amountJpy: number;
      }[];
    }[] = MONTHS.map((month) => ({ month, amountJpy: 0, items: [] }));

    if (chartMode === "forecast") {
      for (const row of forecastRows) {
        const annual =
          taxMode === "net" ? row.annualNetJpy : row.annualGrossJpy;
        if (annual <= 0 || row.paymentMonths.length === 0) continue;
        const weights = getMonthlyWeights(
          row.paymentMonths,
          row.forecast?.monthlyAmounts,
        );
        for (const m of row.paymentMonths) {
          if (m < 1 || m > 12) continue;
          const weight = weights.get(m) ?? 1 / row.paymentMonths.length;
          const perPayment = annual * weight;
          const bucket = buckets[m - 1];
          bucket.amountJpy += perPayment;
          bucket.items.push({
            key: `${row.holding.id}-${m}`,
            symbol: row.holding.symbol || "投信",
            name: row.holding.name,
            accountType: row.holding.accountType,
            amountJpy: perPayment,
          });
        }
      }
    } else {
      for (const d of scopedDividends) {
        if (
          effectiveYear !== "ALL" &&
          !d.paymentDate.startsWith(effectiveYear)
        ) {
          continue;
        }
        const monthNum = Number(d.paymentDate.slice(5, 7));
        if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
          continue;
        }
        const bucket = buckets[monthNum - 1];
        bucket.amountJpy += d.netAmountJpy;
        bucket.items.push({
          key: d.id,
          symbol: d.symbol || "投信",
          name: d.name,
          accountType: d.accountType,
          amountJpy: d.netAmountJpy,
        });
      }
    }

    for (const b of buckets) {
      b.items.sort((aItem, bItem) => bItem.amountJpy - aItem.amountJpy);
    }

    const maxAmount = Math.max(...buckets.map((b) => b.amountJpy), 0);
    const totalAmount = buckets.reduce((sum, b) => sum + b.amountJpy, 0);
    return { buckets, maxAmount, totalAmount };
  }, [chartMode, forecastRows, taxMode, scopedDividends, effectiveYear]);

  const isRightsMode = chartMode === "forecast" && calendarBasis === "rights";

  const rightsCalendar = useMemo(
    () =>
      buildRightsMonthCalendar({
        rows: forecastRows,
        shareholderBenefits,
        taxMode,
      }),
    [forecastRows, shareholderBenefits, taxMode],
  );

  const activeCalendarMax = isRightsMode
    ? rightsCalendar.maxAmount
    : monthlyData.maxAmount;
  const activeCalendarTotal = isRightsMode
    ? rightsCalendar.totalAmount
    : monthlyData.totalAmount;

  const thinMonthsInfo = useMemo(
    () =>
      chartMode === "forecast"
        ? detectThinMonths(
            isRightsMode ? rightsCalendar.buckets : monthlyData.buckets,
          )
        : null,
    [chartMode, isRightsMode, rightsCalendar.buckets, monthlyData.buckets],
  );

  const heldSymbolKeys = useMemo(
    () => new Set(holdings.map((h) => getDividendSymbolKey(h))),
    [holdings],
  );

  const selectedMonthCandidates = useMemo(() => {
    if (selectedMonth === null || chartMode !== "forecast") return [];
    return findWatchlistCandidatesForMonth({
      month: selectedMonth,
      basis: calendarBasis,
      watchlist,
      dividendForecasts,
      shareholderBenefits,
      usdJpyRate,
      heldSymbolKeys,
    });
  }, [
    selectedMonth,
    chartMode,
    calendarBasis,
    watchlist,
    dividendForecasts,
    shareholderBenefits,
    usdJpyRate,
    heldSymbolKeys,
  ]);

  // Filtered forecast rows
  const filteredForecastRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return forecastRows.filter((row) => {
      if (
        effectiveMarketFilter !== "ALL" &&
        row.holding.market !== effectiveMarketFilter
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${row.holding.symbol} ${row.holding.name} ${row.forecast?.note ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [forecastRows, effectiveMarketFilter, query]);

  // Filtered actual history rows
  const filteredDividends = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scopedDividends
      .filter((d) => {
        if (
          effectiveYear !== "ALL" &&
          !d.paymentDate.startsWith(effectiveYear)
        ) {
          return false;
        }
        if (
          effectiveMarketFilter !== "ALL" &&
          d.market !== effectiveMarketFilter
        ) {
          return false;
        }
        if (q) {
          const hay =
            `${d.symbol} ${d.name} ${d.memo ?? ""} ${d.source}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
  }, [scopedDividends, effectiveYear, effectiveMarketFilter, query]);

  const filteredActualTotalJpy = useMemo(
    () => filteredDividends.reduce((sum, d) => sum + d.netAmountJpy, 0),
    [filteredDividends],
  );

  // Unique stock targets (JP & US) eligible for auto-fetching
  const fetchableStockTargets = useMemo(() => {
    const map = new Map<string, { symbol: string; market: Market }>();
    for (const h of holdings) {
      if (h.market === "FUND" || !h.symbol.trim()) continue;
      const key = getDividendSymbolKey(h);
      if (!map.has(key)) {
        map.set(key, { symbol: h.symbol.trim().toUpperCase(), market: h.market });
      }
    }
    return Array.from(map.values());
  }, [holdings]);

  const fundCount = useMemo(
    () =>
      new Set(
        holdings
          .filter((h) => h.market === "FUND")
          .map((h) => getDividendSymbolKey(h)),
      ).size,
    [holdings],
  );

  const runBulkAutoFetch = useCallback(
    async (
      targets: Array<{ symbol: string; market: Market }>,
      options: { silentIfEmpty?: boolean; autoTriggered?: boolean } = {},
    ) => {
      if (targets.length === 0) {
        if (!options.silentIfEmpty) {
          setAutoFetchSummary({
            tone: "info",
            title: "自動取得対象の日本株・米国株がありません。",
            detail:
              fundCount > 0
                ? "投資信託は外部APIの対象外のため、各行の「設定」から手動で入力してください。"
                : undefined,
          });
        }
        return;
      }

      setAutoFetching(true);
      try {
        const res = await fetch("/api/dividend-info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: targets }),
        });
        const body = (await res.json().catch(() => null)) as {
          results?: AutoDividendInfoItem[];
          error?: string;
        } | null;

        if (!res.ok || !body || !Array.isArray(body.results)) {
          throw new Error(
            body?.error ||
              `配当情報の自動取得に失敗しました (HTTP ${res.status})。`,
          );
        }

        const now = new Date();
        const incoming: DividendForecast[] = [];
        let okCount = 0;
        let noDivCount = 0;
        let errorCount = 0;

        for (const item of body.results) {
          if (item.status === "ok") {
            const fc = buildAutoForecastFromApi(item, now);
            if (fc) {
              incoming.push(fc);
              okCount += 1;
            }
          } else if (item.status === "no_dividend") {
            const fc = buildAutoForecastFromApi(item, now);
            if (fc) incoming.push(fc);
            noDivCount += 1;
          } else if (item.status === "error") {
            errorCount += 1;
          }
        }

        const { appliedCount, skippedManualCount } = mergeDividendForecasts(
          incoming,
          { overwriteManual: false },
        );

        const details: string[] = [];
        if (skippedManualCount > 0) {
          details.push(`手動設定を保護: ${skippedManualCount}銘柄`);
        }
        if (noDivCount > 0) {
          details.push(`直近1年無配（${DIVIDEND_CACHE_TTL_DAYS}日間キャッシュ）: ${noDivCount}銘柄`);
        }
        if (fundCount > 0) {
          details.push(`投資信託（対象外）: ${fundCount}銘柄`);
        }
        if (errorCount > 0) {
          details.push(`取得失敗: ${errorCount}銘柄`);
        }

        if (appliedCount > 0) {
          const updatedLabel =
            okCount > 0
              ? `${appliedCount}銘柄の配当情報を最新実績（Yahoo Finance 直近1年合計・有効期限 ${DIVIDEND_CACHE_TTL_DAYS}日間）で更新しました`
              : `${appliedCount}銘柄の無配状態を確認・キャッシュしました（${DIVIDEND_CACHE_TTL_DAYS}日間再取得を抑制）`;
          setAutoFetchSummary({
            tone: "success",
            title: updatedLabel,
            detail: details.length > 0 ? details.join(" / ") : undefined,
          });
        } else if (errorCount > 0 && errorCount === body.results.length) {
          setAutoFetchSummary({
            tone: "error",
            title: "市場データAPIから配当情報を取得できませんでした。",
            detail:
              "ネットワーク環境や一時的な制限の可能性があります。時間をおいて再試行するか、各銘柄の「編集」から手動で設定してください。",
          });
        } else {
          setAutoFetchSummary({
            tone: "info",
            title: "新しく更新された銘柄はありませんでした。",
            detail: details.length > 0 ? details.join(" / ") : undefined,
          });
        }
      } catch (err) {
        if (!options.autoTriggered) {
          setAutoFetchSummary({
            tone: "error",
            title:
              err instanceof Error
                ? err.message
                : "配当情報の自動取得に失敗しました。",
            detail:
              "時間をおいて再試行するか、各銘柄の「編集」から手動設定をご利用ください。",
          });
        }
      } finally {
        setAutoFetching(false);
      }
    },
    [fundCount, mergeDividendForecasts],
  );

  // In real-data mode, automatically fetch missing or expired (7-day TTL) JP/US stock dividend info once per mount
  useEffect(() => {
    if (dataMode !== "real" || fetchableStockTargets.length === 0) return;

    const { targetsToFetch, missingCount, expiredCount } =
      selectAutoFetchTargets(
        fetchableStockTargets,
        dividendForecasts,
        autoSyncedSymbolsRef.current,
      );

    if (targetsToFetch.length === 0) return;
    for (const t of targetsToFetch) {
      autoSyncedSymbolsRef.current.add(t.symbol.toUpperCase());
    }

    let cancelled = false;
    void fetch("/api/dividend-info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: targetsToFetch }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { results?: AutoDividendInfoItem[] } | null) => {
        if (cancelled || !body || !Array.isArray(body.results)) return;
        const now = new Date();
        const incoming: DividendForecast[] = [];
        let okCount = 0;
        let noDivCount = 0;

        for (const item of body.results) {
          if (item.status === "ok") {
            const fc = buildAutoForecastFromApi(item, now);
            if (fc) {
              incoming.push(fc);
              okCount += 1;
            }
          } else if (item.status === "no_dividend") {
            const fc = buildAutoForecastFromApi(item, now);
            if (fc) incoming.push(fc);
            noDivCount += 1;
          }
        }

        if (incoming.length > 0) {
          const { appliedCount } = mergeDividendForecasts(incoming, {
            overwriteManual: false,
          });
          if (appliedCount > 0 && okCount > 0) {
            const reasonLabel =
              missingCount > 0 && expiredCount > 0
                ? "未設定・7日経過の"
                : expiredCount > 0
                  ? `${DIVIDEND_CACHE_TTL_DAYS}日経過した`
                  : "未設定だった";
            const detailParts = [
              noDivCount > 0
                ? `無配確認（${DIVIDEND_CACHE_TTL_DAYS}日間キャッシュ）: ${noDivCount}銘柄`
                : null,
              fundCount > 0 ? "投資信託は手動設定" : null,
            ].filter(Boolean);
            setAutoFetchSummary({
              tone: "success",
              title: `${reasonLabel} ${appliedCount}銘柄の配当情報を自動取得しました（有効期限 ${DIVIDEND_CACHE_TTL_DAYS}日間）`,
              detail:
                detailParts.length > 0 ? detailParts.join(" / ") : undefined,
            });
          }
        }
      })
      .catch(() => {
        // Silent fallback on automatic background fetch; user can always click the manual button
      });

    return () => {
      cancelled = true;
    };
  }, [
    dataMode,
    fetchableStockTargets,
    dividendForecasts,
    mergeDividendForecasts,
    fundCount,
  ]);

  // Open forecast editor
  const openEditForecast = (row: ForecastRow) => {
    const months =
      row.paymentMonths.length > 0
        ? [...row.paymentMonths]
        : row.holding.market === "US"
          ? [3, 6, 9, 12]
          : [6, 12];
    setEditingTarget({
      symbolKey: row.symbolKey,
      name: row.holding.name,
      market: row.holding.market,
      currency: row.holding.currency,
    });
    setForecastPerShareDraft(
      row.annualPerShare > 0 ? String(row.annualPerShare) : "",
    );
    setForecastMonthsDraft(months);
    const existingMonthly = row.forecast?.monthlyAmounts;
    if (existingMonthly && Object.keys(existingMonthly).length > 0) {
      const draftMap: Record<number, string> = {};
      for (const m of months) {
        const val = existingMonthly[m];
        draftMap[m] =
          typeof val === "number" && val > 0 ? String(val) : "";
      }
      setForecastMonthlyDraft(draftMap);
      setUseCustomMonthlySplit(true);
    } else {
      setForecastMonthlyDraft({});
      setUseCustomMonthlySplit(false);
    }
    setForecastNoteDraft(row.forecast?.note ?? "");
    setDraftSource(row.forecast?.source ?? "manual");
    setDraftSourceLabel(row.forecast?.sourceLabel);
    setSingleFetchResult(null);
    setSingleFetchLoading(false);
  };

  const handleFetchSingleDividend = async () => {
    if (!editingTarget || editingTarget.market === "FUND") return;
    setSingleFetchLoading(true);
    setSingleFetchResult(null);
    try {
      const res = await fetch(
        `/api/dividend-info?symbol=${encodeURIComponent(
          editingTarget.symbolKey,
        )}&market=${encodeURIComponent(editingTarget.market)}`,
      );
      const item = (await res.json().catch(() => null)) as
        | AutoDividendInfoItem
        | null;
      if (!item) {
        setSingleFetchResult({
          symbol: editingTarget.symbolKey,
          market: editingTarget.market,
          status: "error",
          message: `市場データAPIから応答を取得できませんでした (HTTP ${res.status})。`,
        });
        return;
      }
      setSingleFetchResult(item);
      if (item.status === "ok" || item.status === "no_dividend") {
        const fc = buildAutoForecastFromApi(item, new Date());
        if (fc) {
          setForecastPerShareDraft(String(fc.annualDividendPerShare));
          setForecastMonthsDraft(fc.paymentMonths);
          if (fc.monthlyAmounts && Object.keys(fc.monthlyAmounts).length > 0) {
            const draftMap: Record<number, string> = {};
            for (const m of fc.paymentMonths) {
              const val = fc.monthlyAmounts[m];
              draftMap[m] = typeof val === "number" ? String(val) : "";
            }
            setForecastMonthlyDraft(draftMap);
            setUseCustomMonthlySplit(true);
          } else {
            setForecastMonthlyDraft({});
            setUseCustomMonthlySplit(false);
          }
          setForecastNoteDraft(fc.note ?? "");
          setDraftSource("auto");
          setDraftSourceLabel(fc.sourceLabel);
        }
      }
    } catch {
      setSingleFetchResult({
        symbol: editingTarget.symbolKey,
        market: editingTarget.market,
        status: "error",
        message: "市場データAPIへの接続に失敗しました。",
      });
    } finally {
      setSingleFetchLoading(false);
    }
  };

  const toggleDraftMonth = (m: number) => {
    setDraftSource("manual");
    setDraftSourceLabel(undefined);
    setForecastMonthsDraft((prev) =>
      prev.includes(m)
        ? prev.filter((x) => x !== m)
        : [...prev, m].sort((a, b) => a - b),
    );
  };

  const handleSaveForecast = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTarget) return;
    const perShare = Number(forecastPerShareDraft);
    if (!Number.isFinite(perShare) || perShare < 0) return;

    const now = new Date();
    const todayIso = now.toISOString().slice(0, 10);

    if (perShare === 0 && draftSource !== "auto") {
      deleteDividendForecast(editingTarget.symbolKey);
    } else {
      const finalMonths =
        forecastMonthsDraft.length > 0 ? forecastMonthsDraft : [6, 12];
      let monthlyAmounts: Record<number, number> | undefined;
      if (useCustomMonthlySplit) {
        const parsed: Record<number, number> = {};
        let allValid = true;
        for (const m of finalMonths) {
          const val = Number(forecastMonthlyDraft[m]);
          if (Number.isFinite(val) && val > 0) {
            parsed[m] = val;
          } else {
            allValid = false;
          }
        }
        if (allValid && Object.keys(parsed).length === finalMonths.length) {
          monthlyAmounts = parsed;
        }
      }

      const finalSource: DividendForecastSource =
        draftSource === "auto" ? "auto" : "manual";
      const isNoDividend = perShare === 0;
      upsertDividendForecast({
        symbol: editingTarget.symbolKey,
        annualDividendPerShare: perShare,
        currency: editingTarget.currency,
        paymentMonths: isNoDividend ? [] : finalMonths,
        monthlyAmounts: isNoDividend ? undefined : monthlyAmounts,
        note: forecastNoteDraft.trim() || undefined,
        source: finalSource,
        sourceLabel:
          finalSource === "auto" ? draftSourceLabel : "手動設定",
        noDividend: isNoDividend,
        fetchedAt: finalSource === "auto" ? now.toISOString() : undefined,
        updatedAt: todayIso,
      });
    }
    setEditingTarget(null);
  };

  // Open add dividend modal
  const openAddDividendModal = () => {
    setFormError(null);
    setNewPaymentDate(new Date().toISOString().slice(0, 10));
    setNewHoldingId("");
    setNewSymbol("");
    setNewName("");
    setNewMarket("JP");
    setNewCurrency("JPY");
    setNewAccountType("SPECIFIC");
    setNewQuantity("");
    setNewGrossAmount("");
    setNewTaxAmount("");
    setNewFxRate(usdJpyRate.toFixed(2));
    setNewMemo("");
    setShowAddModal(true);
  };

  const handleSelectHoldingForDividend = (holdingId: string) => {
    setNewHoldingId(holdingId);
    const found = holdings.find((h) => h.id === holdingId);
    if (!found) return;
    setNewSymbol(found.symbol);
    setNewName(found.name);
    setNewMarket(found.market);
    setNewCurrency(found.currency);
    setNewAccountType(found.accountType);
    setNewQuantity(String(found.quantity));
    const fc = dividendForecasts[getDividendSymbolKey(found)];
    if (fc && fc.annualDividendPerShare > 0 && fc.paymentMonths.length > 0) {
      const unitDivisor =
        found.priceUnit ?? (found.market === "FUND" ? 10000 : 1);
      const estGross =
        ((fc.annualDividendPerShare * found.quantity) / unitDivisor) /
        fc.paymentMonths.length;
      const taxRate = getEstimatedDividendTaxRate(
        found.market,
        found.accountType,
      );
      const estTax = estGross * taxRate;
      const decimals = found.currency === "USD" ? 2 : 0;
      setNewGrossAmount(estGross.toFixed(decimals));
      setNewTaxAmount(estTax.toFixed(decimals));
    }
  };

  const handleAutoCalcTax = () => {
    const gross = Number(newGrossAmount);
    if (!Number.isFinite(gross) || gross <= 0) return;
    const taxRate = getEstimatedDividendTaxRate(newMarket, newAccountType);
    const decimals = newCurrency === "USD" ? 2 : 0;
    setNewTaxAmount((gross * taxRate).toFixed(decimals));
  };

  const handleCreateDividend = (e: React.FormEvent) => {
    e.preventDefault();
    const gross = Number(newGrossAmount);
    const tax = newTaxAmount.trim() === "" ? 0 : Number(newTaxAmount);
    if (!newPaymentDate) {
      setFormError("入金日を入力してください。");
      return;
    }
    if (!newName.trim() && !newSymbol.trim()) {
      setFormError("銘柄名または銘柄コードを入力してください。");
      return;
    }
    if (!Number.isFinite(gross) || gross <= 0) {
      setFormError("税引前金額には正の数値を入力してください。");
      return;
    }
    if (!Number.isFinite(tax) || tax < 0 || tax > gross) {
      setFormError("税額は0以上かつ税引前金額以下で入力してください。");
      return;
    }
    const netAmount = Number((gross - tax).toFixed(4));
    const fx =
      newCurrency === "USD"
        ? Number(newFxRate) > 0
          ? Number(newFxRate)
          : usdJpyRate
        : undefined;
    const netAmountJpy =
      newCurrency === "USD"
        ? Math.round(netAmount * (fx ?? usdJpyRate))
        : Math.round(netAmount);
    const qty = Number(newQuantity);

    const record: DividendRecord = {
      id: `div-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      paymentDate: newPaymentDate,
      symbol: newMarket === "FUND" ? "" : newSymbol.trim().toUpperCase(),
      name: newName.trim() || newSymbol.trim().toUpperCase(),
      market: newMarket,
      currency: newCurrency,
      accountType: newAccountType,
      quantity: Number.isFinite(qty) && qty > 0 ? qty : undefined,
      grossAmount: gross,
      tax,
      netAmount,
      fxRate: fx,
      netAmountJpy,
      source: "手動登録",
      memo: newMemo.trim() || undefined,
    };

    addDividend(record);
    setShowAddModal(false);
  };

  const selectedMonthBucket =
    selectedMonth !== null ? monthlyData.buckets[selectedMonth - 1] : null;
  const selectedRightsMonthBucket =
    selectedMonth !== null ? rightsCalendar.buckets[selectedMonth - 1] : null;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            配当管理
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            保有銘柄の年間予想配当・月別カレンダーと、配当金・分配金の受取実績を確認できます。
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              id="dividend-fund-scope-label"
              className="text-xs font-semibold text-ink-secondary"
            >
              投資信託
            </span>
            <div
              role="radiogroup"
              aria-labelledby="dividend-fund-scope-label"
              className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs"
            >
              {(
                [
                  { value: true, label: "含める", id: "dividend-fund-include" },
                  { value: false, label: "含めない", id: "dividend-fund-exclude" },
                ] as const
              ).map((opt) => {
                const active = includeFunds === opt.value;
                return (
                  <button
                    key={opt.id}
                    id={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setDividendIncludeFunds(opt.value);
                      setSelectedMonth(null);
                    }}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      active
                        ? "bg-card text-brand shadow-2xs"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {!includeFunds &&
              (hiddenFundHoldingCount > 0 || hiddenFundDividendCount > 0) && (
                <span className="tabular-nums text-[11px] text-ink-muted">
                  投信 保有{hiddenFundHoldingCount}件・受取{hiddenFundDividendCount}件を集計から除外中
                </span>
              )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            id="auto-fetch-dividends-btn"
            disabled={autoFetching || fetchableStockTargets.length === 0}
            onClick={() => void runBulkAutoFetch(fetchableStockTargets)}
            title={`日本株・米国株の直近1年配当実績（Yahoo Finance）を一括取得します。自動取得・無配確認は${DIVIDEND_CACHE_TTL_DAYS}日間キャッシュされ、期限経過後に自動更新されます（手動設定済み銘柄は上書きしません）`}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-brand/30 bg-brand-soft px-3 py-2 text-xs font-semibold text-brand shadow-2xs transition-colors hover:bg-brand hover:text-white disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`h-4 w-4 ${autoFetching ? "animate-spin" : ""}`}
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            {autoFetching ? "配当を取得中..." : "配当を自動取得"}
          </button>
          <button
            type="button"
            id="open-add-dividend"
            onClick={openAddDividendModal}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-brand-hover sm:text-sm"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            配当受取を登録
          </button>
          <Link
            id="dividends-go-import"
            href="/import?kind=SBI_DIVIDENDS"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink-secondary shadow-2xs transition-colors hover:bg-subtle hover:text-ink sm:text-sm"
          >
            配当CSV取込
          </Link>
        </div>
      </div>

      {/* Auto-Fetch Result Banner */}
      {autoFetchSummary && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            autoFetchSummary.tone === "success"
              ? "border-emerald-200 bg-gain-bg text-gain"
              : autoFetchSummary.tone === "error"
                ? "border-rose-200 bg-loss-bg text-loss"
                : "border-hairline bg-brand-soft/60 text-ink-secondary"
          }`}
        >
          <div className="space-y-0.5">
            <div className="font-semibold">{autoFetchSummary.title}</div>
            {autoFetchSummary.detail && (
              <div className="text-[11px] opacity-90">
                {autoFetchSummary.detail}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAutoFetchSummary(null)}
            aria-label="通知を閉じる"
            className="shrink-0 rounded px-1.5 py-0.5 text-xs opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink-muted">
            <span className="truncate">年間予想配当（税引後）</span>
            <span className="shrink-0 whitespace-nowrap rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand">
              {kpis.configuredCount}/{scopedHoldings.length}銘柄
            </span>
          </div>
          <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink">
            {formatJpyMasked(kpis.annualNetJpy, privacyMode)}
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-secondary">
            税引前 {formatJpyMasked(kpis.annualGrossJpy, privacyMode)}
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            予想配当利回り（税引後）
          </div>
          <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-gain">
            {formatPercent(kpis.yocNet, false)}
            <span className="ml-1.5 text-xs font-medium text-ink-muted">
              YOC
            </span>
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-secondary">
            時価ベース {formatPercent(kpis.marketYieldNet, false)}（税引前{" "}
            {formatPercent(kpis.yocGross, false)}）
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            月平均の予想配当（税引後）
          </div>
          <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink">
            {formatJpyMasked(kpis.monthlyNetJpy, privacyMode)}
            <span className="ml-1 text-xs font-medium text-ink-muted">/月</span>
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-secondary">
            税引前 {formatJpyMasked(kpis.monthlyGrossJpy, privacyMode)}/月
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
            <span>受取配当累計（実績）</span>
            <span className="text-[11px]">{scopedDividends.length}件</span>
          </div>
          <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink">
            {formatJpyMasked(kpis.totalActualAllJpy, privacyMode)}
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-secondary">
            {kpis.latestYear
              ? `${kpis.latestYear}年計 ${formatJpyMasked(kpis.latestYearActualJpy, privacyMode)}`
              : "まだ受取履歴がありません"}
          </div>
        </div>
      </div>

      {/* Shareholder Benefit (Yutai) Summary Bar */}
      {yutaiSummary.count > 0 && (
        <div
          id="yutai-income-summary"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs text-ink"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              株主優待 {yutaiSummary.count}銘柄
            </span>
            <span className="tabular-nums text-ink-secondary">
              年間優待換算{" "}
              <strong className="font-semibold text-ink">
                {formatJpyMasked(yutaiSummary.totalAnnualBenefitJpy, privacyMode)}
              </strong>
              {" ＋ "}予想配当（税引後）{" "}
              <strong className="font-semibold text-ink">
                {formatJpyMasked(kpis.annualNetJpy, privacyMode)}
              </strong>
            </span>
          </div>
          <div className="tabular-nums font-bold text-amber-900">
            総合インカム{" "}
            {formatJpyMasked(
              kpis.annualNetJpy + yutaiSummary.totalAnnualBenefitJpy,
              privacyMode,
            )}
            <span className="ml-1 text-[11px] font-medium text-amber-700">
              /年
            </span>
          </div>
        </div>
      )}

      {/* Dividend Goal Milestone & Future DRIP Simulator */}
      <DividendGoalSimulator
        annualNetJpy={kpis.annualNetJpy}
        marketYieldNet={kpis.marketYieldNet}
        scopedDividends={scopedDividends}
        privacyMode={privacyMode}
      />

      {/* Monthly Bar Chart Card */}
      <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-ink sm:text-base">
              月別配当カレンダー
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              月をクリックすると、その月の銘柄別内訳を確認できます。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
              <button
                type="button"
                id="chart-mode-forecast"
                onClick={() => {
                  setChartMode("forecast");
                  setSelectedMonth(null);
                }}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  chartMode === "forecast"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                年間予想
              </button>
              <button
                type="button"
                id="chart-mode-actual"
                onClick={() => {
                  setChartMode("actual");
                  setSelectedMonth(null);
                }}
                className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                  chartMode === "actual"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                受取実績
              </button>
            </div>

            {chartMode === "forecast" ? (
              <>
                <div
                  role="group"
                  aria-label="月別集計基準"
                  className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs"
                >
                  <button
                    type="button"
                    id="calendar-basis-payment"
                    onClick={() => setCalendarBasis("payment")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      calendarBasis === "payment"
                        ? "bg-card text-brand shadow-2xs"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    支払月
                  </button>
                  <button
                    type="button"
                    id="calendar-basis-rights"
                    onClick={() => setCalendarBasis("rights")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      calendarBasis === "rights"
                        ? "bg-card text-brand shadow-2xs"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    権利月（配当＋優待）
                  </button>
                </div>

                <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setTaxMode("net")}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      taxMode === "net"
                        ? "bg-card text-ink shadow-2xs"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    税引後
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaxMode("gross")}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                      taxMode === "gross"
                        ? "bg-card text-ink shadow-2xs"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    税引前
                  </button>
                </div>
              </>
            ) : (
              <select
                aria-label="対象年"
                value={effectiveYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
              >
                <option value="ALL">全期間</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}年
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* 12-Month Bars */}
        <div className="mt-5">
          <div className="grid grid-cols-12 items-end gap-1 sm:gap-2.5">
            {(isRightsMode ? rightsCalendar.buckets : monthlyData.buckets).map(
              (bucket) => {
                const yutaiCount =
                  "yutaiCount" in bucket ? bucket.yutaiCount : 0;
                const heightPct =
                  activeCalendarMax > 0
                    ? Math.max(
                        bucket.amountJpy > 0 ? 8 : 0,
                        Math.round(
                          (bucket.amountJpy / activeCalendarMax) * 100,
                        ),
                      )
                    : 0;
                const isSelected = selectedMonth === bucket.month;
                const isThin = Boolean(
                  thinMonthsInfo?.thinMonths.includes(bucket.month),
                );
                return (
                  <button
                    key={bucket.month}
                    type="button"
                    onClick={() =>
                      setSelectedMonth((prev) =>
                        prev === bucket.month ? null : bucket.month,
                      )
                    }
                    className={`group flex min-w-0 flex-col items-center rounded-lg px-0.5 py-1.5 transition-colors ${
                      isSelected
                        ? "bg-brand-soft ring-1 ring-brand/30"
                        : "hover:bg-subtle/80"
                    }`}
                    title={`${bucket.month}月: ${formatJpyMasked(bucket.amountJpy, privacyMode)}${yutaiCount > 0 ? `（優待権利 ${yutaiCount}件）` : ""}`}
                  >
                    <span className="tabular-nums mb-1.5 hidden h-4 items-center justify-center whitespace-nowrap text-[10px] leading-none font-medium text-ink-secondary sm:flex">
                      {bucket.amountJpy > 0
                        ? privacyMode
                          ? "•••"
                          : bucket.amountJpy >= 10000
                            ? `${(bucket.amountJpy / 10000).toFixed(1)}万`
                            : `${Math.round(bucket.amountJpy).toLocaleString()}`
                        : "—"}
                    </span>
                    <div className="flex h-28 w-full items-end justify-center sm:h-36">
                      <div
                        className={`w-full max-w-[30px] rounded-t-md transition-all ${
                          bucket.amountJpy === 0
                            ? "h-0.5 bg-hairline"
                            : isSelected
                              ? "bg-brand"
                              : isRightsMode
                                ? "bg-amber-500/80 group-hover:bg-amber-500"
                                : chartMode === "forecast"
                                  ? "bg-brand/80 group-hover:bg-brand"
                                  : "bg-gain/80 group-hover:bg-gain"
                        }`}
                        style={
                          bucket.amountJpy > 0
                            ? { height: `${heightPct}%` }
                            : undefined
                        }
                      />
                    </div>
                    <span
                      className={`tabular-nums mt-1.5 flex h-4 items-center justify-center whitespace-nowrap text-[10px] leading-none font-medium tracking-tight sm:text-[11px] sm:tracking-normal ${
                        isSelected
                          ? "font-bold text-brand"
                          : isThin
                            ? "font-semibold text-amber-800"
                            : "text-ink-muted"
                      }`}
                    >
                      {bucket.month}月
                    </span>
                    {isRightsMode && yutaiCount > 0 && (
                      <span className="mt-0.5 hidden rounded bg-amber-50 px-1 py-0.25 text-[9px] font-bold text-amber-800 sm:inline">
                        優待{yutaiCount}
                      </span>
                    )}
                  </button>
                );
              },
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-xs text-ink-secondary">
            <span>
              {isRightsMode
                ? `権利ベース年間合計（${taxMode === "net" ? "税引後配当" : "税引前配当"}＋株主優待換算）`
                : chartMode === "forecast"
                  ? `年間予想合計（${taxMode === "net" ? "税引後概算" : "税引前"}）`
                  : `対象期間合計（${effectiveYear === "ALL" ? "全期間" : `${effectiveYear}年`}・税引後）`}
            </span>
            <span className="tabular-nums font-bold text-ink">
              {formatJpyMasked(activeCalendarTotal, privacyMode)}
            </span>
          </div>

          {isRightsMode && (
            <p className="mt-1.5 text-[10px] text-ink-muted">
              ※ 日本株の配当権利月は支払月の3ヶ月前で逆算推定しています（米国株・投資信託は支払月ベース、優待換算額は登録済み権利月で均等配分）。
            </p>
          )}

          {/* Thin Months Chips */}
          {thinMonthsInfo && thinMonthsInfo.thinMonths.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2 text-[11px]">
              <span className="font-semibold text-amber-900">
                手薄月（月平均50%未満）:
              </span>
              {thinMonthsInfo.thinMonths.map((m) => {
                const isZero = thinMonthsInfo.zeroMonths.includes(m);
                const active = selectedMonth === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedMonth(m)}
                    className={`rounded-full border px-2 py-0.5 font-semibold transition-colors ${
                      active
                        ? "border-brand bg-brand text-white"
                        : "border-amber-300 bg-card text-amber-900 hover:bg-amber-100"
                    }`}
                  >
                    {m}月{isZero ? " (0円)" : ""}
                  </button>
                );
              })}
              <span className="text-[10px] text-amber-800">
                ※ クリックするとウォッチリストから補強候補を確認できます
              </span>
            </div>
          )}

          {/* Selected Month Breakdown */}
          {selectedMonth !== null &&
            (isRightsMode ? selectedRightsMonthBucket : selectedMonthBucket) && (
              <div className="mt-3 rounded-xl border border-hairline bg-subtle/60 p-3.5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-ink">
                    {selectedMonth}月の{isRightsMode ? "権利確定" : ""}内訳（
                    {formatJpyMasked(
                      isRightsMode
                        ? (selectedRightsMonthBucket?.amountJpy ?? 0)
                        : (selectedMonthBucket?.amountJpy ?? 0),
                      privacyMode,
                    )}
                    ）
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedMonth(null)}
                    className="text-xs font-medium text-ink-muted hover:text-ink"
                  >
                    閉じる
                  </button>
                </div>

                {isRightsMode ? (
                  (selectedRightsMonthBucket?.items.length ?? 0) === 0 ? (
                    <p className="mt-2 text-xs text-ink-muted">
                      この月に権利確定する配当・株主優待予定はありません。
                    </p>
                  ) : (
                    <ul className="mt-2.5 divide-y divide-hairline">
                      {selectedRightsMonthBucket?.items.map((item) => (
                        <li
                          key={item.key}
                          className="flex items-center justify-between gap-2 py-1.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                item.kind === "yutai"
                                  ? "border border-amber-200 bg-amber-50 text-amber-800"
                                  : "bg-brand-soft text-brand"
                              }`}
                            >
                              {item.kind === "yutai" ? "優待" : "配当"}
                            </span>
                            <span className="font-mono font-bold text-brand">
                              {item.symbol}
                            </span>
                            <span className="truncate text-ink">{item.name}</span>
                            {item.accountType && (
                              <span className="shrink-0 rounded bg-card px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                                {ACCOUNT_LABELS[item.accountType]}
                              </span>
                            )}
                          </div>
                          <span className="tabular-nums shrink-0 font-semibold text-ink">
                            {item.amountJpy > 0
                              ? formatJpyMasked(item.amountJpy, privacyMode)
                              : item.detail || "優待権利"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : (selectedMonthBucket?.items.length ?? 0) === 0 ? (
                  <p className="mt-2 text-xs text-ink-muted">
                    この月の配当予定・受取記録はありません。
                  </p>
                ) : (
                  <ul className="mt-2.5 divide-y divide-hairline">
                    {selectedMonthBucket?.items.map((item) => (
                      <li
                        key={item.key}
                        className="flex items-center justify-between gap-2 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="font-mono font-bold text-brand">
                            {item.symbol}
                          </span>
                          <span className="truncate text-ink">{item.name}</span>
                          <span className="shrink-0 rounded bg-card px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                            {ACCOUNT_LABELS[item.accountType]}
                          </span>
                        </div>
                        <span className="tabular-nums shrink-0 font-semibold text-ink">
                          {formatJpyMasked(item.amountJpy, privacyMode)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Watchlist Supplement Candidates for Selected Month */}
                {chartMode === "forecast" && (
                  <div className="mt-3 border-t border-hairline pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[11px] font-bold text-ink-secondary">
                        この月の補強候補（ウォッチリスト）
                      </h3>
                      <Link
                        href="/?tab=watchlist"
                        className="text-[11px] font-semibold text-brand hover:underline"
                      >
                        ウォッチリストで見る →
                      </Link>
                    </div>
                    {selectedMonthCandidates.length === 0 ? (
                      <p className="mt-1.5 text-[11px] text-ink-muted">
                        ウォッチリストに{selectedMonth}月
                        {isRightsMode ? "権利" : "支払"}の候補銘柄はありません。
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {selectedMonthCandidates.map((cand) => (
                          <li
                            key={cand.symbolKey}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              {cand.market !== "FUND" && cand.symbol && (
                                <span className="font-mono font-bold text-brand">
                                  {cand.symbol}
                                </span>
                              )}
                              <span className="truncate font-medium text-ink">
                                {cand.name}
                              </span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  cand.matchReason === "yutai"
                                    ? "bg-amber-50 text-amber-800"
                                    : cand.matchReason === "both"
                                      ? "bg-emerald-50 text-emerald-800"
                                      : "bg-brand-soft text-brand"
                                }`}
                              >
                                {cand.matchReason === "both"
                                  ? "配当＋優待"
                                  : cand.matchReason === "yutai"
                                    ? "優待"
                                    : "配当"}
                              </span>
                              {cand.alreadyHeld && (
                                <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                                  保有済
                                </span>
                              )}
                            </div>
                            <div className="tabular-nums shrink-0 text-[11px]">
                              {cand.totalYieldNet !== null ? (
                                <span className="font-bold text-gain">
                                  総合 {formatPercent(cand.totalYieldNet, false)}
                                </span>
                              ) : cand.dividendYieldNet !== null ? (
                                <span className="font-bold text-gain">
                                  配当 {formatPercent(cand.dividendYieldNet, false)}
                                </span>
                              ) : (
                                <span className="text-ink-muted">利回り未設定</span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
        </div>
      </section>

      {/* Dividend Composition & Concentration Risk Diagnosis */}
      <DividendCompositionSection
        rows={forecastRows}
        privacyMode={privacyMode}
      />

      {/* Main Content Tabs & Filters */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex rounded-lg border border-hairline bg-card p-1 shadow-2xs">
            <button
              type="button"
              id="tab-dividend-forecast"
              onClick={() => setActiveTab("forecast")}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                activeTab === "forecast"
                  ? "bg-brand text-white"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              保有銘柄の予想配当 ({scopedHoldings.length})
            </button>
            <button
              type="button"
              id="tab-dividend-history"
              onClick={() => setActiveTab("history")}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
                activeTab === "history"
                  ? "bg-brand text-white"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              受取履歴 ({scopedDividends.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="市場フィルタ"
              value={effectiveMarketFilter}
              onChange={(e) =>
                setMarketFilter(e.target.value as "ALL" | Market)
              }
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての市場</option>
              <option value="JP">日本株</option>
              <option value="US">米国株</option>
              {includeFunds && <option value="FUND">投資信託</option>}
            </select>
            {activeTab === "history" && (
              <select
                aria-label="年フィルタ"
                value={effectiveYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
              >
                <option value="ALL">すべての年</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}年
                  </option>
                ))}
              </select>
            )}
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="コード・銘柄名で検索..."
              className="w-48 rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none sm:w-56"
            />
          </div>
        </div>

        {/* Tab 1: Holding Dividend Forecasts */}
        {activeTab === "forecast" ? (
          filteredForecastRows.length === 0 ? (
            <div className="rounded-xl border border-hairline bg-card p-10 text-center">
              <p className="text-sm font-medium text-ink">
                該当する保有銘柄がありません。
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                CSVインポートで保有銘柄を取り込むと、銘柄ごとの予想配当と利回りを設定できます。
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[740px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-hairline bg-subtle/70 text-[11px] font-semibold text-ink-muted">
                      <th className="px-4 py-3">銘柄 / 口座</th>
                      <th className="px-3 py-3 text-right">保有数</th>
                      <th className="px-3 py-3 text-right">1株年間予想配当</th>
                      <th className="px-3 py-3">支払月</th>
                      <th className="px-3 py-3 text-right">
                        年間予想（税引後）
                      </th>
                      <th className="px-3 py-3 text-right">利回り (YOC)</th>
                      <th className="px-3 py-3 text-right">受取累計</th>
                      <th className="px-4 py-3 text-right">設定</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {filteredForecastRows.map((row) => (
                      <tr
                        key={row.holding.id}
                        className="transition-colors hover:bg-subtle/40"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            {row.holding.market !== "FUND" && (
                              <span className="font-mono text-xs font-bold text-brand">
                                {row.holding.symbol}
                              </span>
                            )}
                            <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                              {ACCOUNT_LABELS[row.holding.accountType]}
                            </span>
                            {isNisaAccount(row.holding.accountType) && (
                              <span className="rounded bg-gain-bg px-1.5 py-0.5 text-[10px] font-semibold text-gain">
                                {row.holding.market === "US"
                                  ? "国内非課税"
                                  : "非課税"}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 max-w-[220px] truncate text-sm font-medium text-ink">
                            {row.holding.name}
                          </div>
                          {row.forecast?.note && (
                            <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-ink-muted">
                              {row.forecast.note}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right text-xs text-ink-secondary">
                          {formatQuantity(
                            row.holding.quantity,
                            row.holding.market,
                          )}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right">
                          {row.annualPerShare > 0 ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="font-semibold text-ink">
                                {row.holding.currency === "USD"
                                  ? `$${row.annualPerShare.toFixed(2)}`
                                  : `¥${row.annualPerShare.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}`}
                              </span>
                              {row.forecast?.source && (
                                <span
                                  title={
                                    row.forecast.source === "auto"
                                      ? `${row.forecast.sourceLabel ?? FORECAST_SOURCE_BADGE.auto.label}（最終確認: ${formatDateJP(row.forecast.updatedAt)} / ${DIVIDEND_CACHE_TTL_DAYS}日ごとに自動更新）`
                                      : (row.forecast.sourceLabel ??
                                        FORECAST_SOURCE_BADGE[
                                          row.forecast.source
                                        ].label)
                                  }
                                  className={`inline-flex rounded border px-1 py-0.25 text-[9.5px] font-semibold ${
                                    FORECAST_SOURCE_BADGE[row.forecast.source]
                                      .className
                                  }`}
                                >
                                  {
                                    FORECAST_SOURCE_BADGE[row.forecast.source]
                                      .label
                                  }
                                </span>
                              )}
                            </div>
                          ) : row.forecast?.noDividend ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <span className="text-xs font-semibold text-ink-secondary">
                                無配
                              </span>
                              <span
                                title={`${row.forecast.sourceLabel ?? "Yahoo Finance (無配確認)"}（最終確認: ${formatDateJP(row.forecast.updatedAt)} / ${DIVIDEND_CACHE_TTL_DAYS}日ごとに自動更新）`}
                                className="inline-flex rounded border border-hairline bg-subtle px-1 py-0.25 text-[9.5px] font-semibold text-ink-secondary"
                              >
                                自動確認
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-ink-muted">未設定</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-xs text-ink-secondary">
                          {row.forecast?.noDividend
                            ? "—"
                            : formatPaymentMonths(row.paymentMonths)}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right">
                          <div className="font-bold text-ink">
                            {formatJpyMasked(row.annualNetJpy, privacyMode)}
                          </div>
                          {row.annualGrossJpy > 0 && (
                            <div className="text-[11px] text-ink-muted">
                              税引前{" "}
                              {formatJpyMasked(row.annualGrossJpy, privacyMode)}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right">
                          {row.annualPerShare > 0 ? (
                            <>
                              <div className="font-semibold text-gain">
                                {formatPercent(row.yieldOnCostNet, false)}
                              </div>
                              <div className="text-[11px] text-ink-muted">
                                時価 {formatPercent(row.yieldOnMarketNet, false)}
                              </div>
                            </>
                          ) : (
                            <span className="text-xs text-ink-muted">—</span>
                          )}
                        </td>
                        <td className="tabular-nums px-3 py-3 text-right text-xs font-medium text-ink-secondary">
                          {row.actualTotalJpy > 0
                            ? formatJpyMasked(row.actualTotalJpy, privacyMode)
                            : "—"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEditForecast(row)}
                            className="rounded-md border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-brand transition-colors hover:border-brand hover:bg-brand-soft"
                          >
                            {row.annualPerShare > 0 ? "編集" : "設定"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="space-y-1 border-t border-hairline bg-subtle/50 px-4 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                <p>
                  ※ 自動取得は Yahoo Finance の直近1年間の配当実績（TTM）を集計しています（日本株の支払月は権利落ち月から3ヶ月後で推定）。自動取得および無配確認の結果はブラウザに{DIVIDEND_CACHE_TTL_DAYS}日間キャッシュされ、期限経過後に配当管理画面を開いたタイミングで自動更新されます。
                </p>
                <p>
                  ※ 手動で保存した銘柄は一括自動取得・期限切れ更新の対象外となり上書きされません。税引後概算は、日本株NISA 0%・日本株特定 20.315%・米国株NISA 10%・米国株特定 約28.28%（外国税額控除前）で試算しています。
                </p>
              </div>
            </div>
          )
        ) : (
          /* Tab 2: Dividend Payment History */
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-card px-4 py-3 text-xs">
              <span className="text-ink-secondary">
                表示中:{" "}
                <strong className="tabular-nums text-ink">
                  {filteredDividends.length}件
                </strong>
              </span>
              <span className="text-ink-secondary">
                受取合計（税引後・円換算）:{" "}
                <strong className="tabular-nums text-sm text-gain">
                  {formatJpyMasked(filteredActualTotalJpy, privacyMode)}
                </strong>
              </span>
            </div>

            {filteredDividends.length === 0 ? (
              <div className="rounded-xl border border-hairline bg-card p-10 text-center">
                <p className="text-sm font-medium text-ink">
                  該当する配当受取履歴がありません。
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  「配当受取を登録」または「配当CSV取込」から記録を追加できます。
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-hairline bg-subtle/70 text-[11px] font-semibold text-ink-muted">
                        <th className="px-4 py-3">入金日</th>
                        <th className="px-3 py-3">銘柄 / 口座</th>
                        <th className="px-3 py-3 text-right">税引前</th>
                        <th className="px-3 py-3 text-right">税額</th>
                        <th className="px-3 py-3 text-right">
                          受取額（円換算）
                        </th>
                        <th className="px-3 py-3">メモ / ソース</th>
                        <th className="px-4 py-3 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline">
                      {filteredDividends.map((d) => (
                        <tr
                          key={d.id}
                          className="transition-colors hover:bg-subtle/40"
                        >
                          <td className="tabular-nums px-4 py-3 text-xs font-medium text-ink-secondary">
                            {formatDateJP(d.paymentDate)}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-1.5">
                              {d.market !== "FUND" && d.symbol && (
                                <span className="font-mono text-xs font-bold text-brand">
                                  {d.symbol}
                                </span>
                              )}
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                                {MARKET_LABELS[d.market]}
                              </span>
                              <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                                {ACCOUNT_LABELS[d.accountType]}
                              </span>
                            </div>
                            <div className="mt-0.5 max-w-[220px] truncate text-sm font-medium text-ink">
                              {d.name}
                            </div>
                          </td>
                          <td className="tabular-nums px-3 py-3 text-right text-xs text-ink-secondary">
                            {formatCurrencyMasked(
                              d.grossAmount,
                              d.currency,
                              privacyMode,
                            )}
                          </td>
                          <td className="tabular-nums px-3 py-3 text-right text-xs text-ink-muted">
                            {d.tax > 0
                              ? formatCurrencyMasked(
                                  d.tax,
                                  d.currency,
                                  privacyMode,
                                )
                              : privacyMode
                                ? "•••"
                                : "¥0"}
                          </td>
                          <td className="tabular-nums px-3 py-3 text-right">
                            <div className="font-bold text-gain">
                              {formatJpyMasked(d.netAmountJpy, privacyMode)}
                            </div>
                            {d.currency === "USD" && (
                              <div className="text-[11px] text-ink-muted">
                                {formatCurrencyMasked(
                                  d.netAmount,
                                  "USD",
                                  privacyMode,
                                )}
                                {d.fxRate ? ` (@¥${d.fxRate.toFixed(1)})` : ""}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs text-ink-secondary">
                            {d.memo && (
                              <div className="max-w-[200px] truncate text-ink">
                                {d.memo}
                              </div>
                            )}
                            <div className="max-w-[200px] truncate text-[11px] text-ink-muted">
                              {d.source}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => deleteDividend(d.id)}
                              className="rounded px-2 py-1 text-xs font-medium text-ink-muted hover:bg-loss-bg hover:text-loss"
                            >
                              削除
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Forecast Edit Modal */}
      {editingTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="forecast-modal-title"
          className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain bg-ink/35 pt-[calc(env(safe-area-inset-top,0px)+1rem)] backdrop-blur-[1px] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
          onClick={() => setEditingTarget(null)}
        >
          <div
            className="max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-md sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-brand">
                  {editingTarget.market !== "FUND"
                    ? editingTarget.symbolKey
                    : "投資信託"}
                </div>
                <h3
                  id="forecast-modal-title"
                  className="mt-0.5 text-base font-bold text-ink"
                >
                  予想配当の設定: {editingTarget.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTarget(null)}
                aria-label="閉じる"
                className="rounded-lg p-1 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveForecast} className="mt-4 space-y-4">
              {editingTarget.market !== "FUND" && (
                <div className="rounded-xl border border-hairline bg-subtle/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-ink-secondary">
                      Yahoo Finance（直近1年実績）から入力補助
                    </span>
                    <button
                      type="button"
                      id="fetch-single-dividend-btn"
                      disabled={singleFetchLoading}
                      onClick={() => void handleFetchSingleDividend()}
                      className="shrink-0 rounded-md border border-brand/30 bg-card px-2.5 py-1 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
                    >
                      {singleFetchLoading ? "取得中..." : "最新実績を取得"}
                    </button>
                  </div>

                  {singleFetchResult && (
                    <div className="mt-2 border-t border-hairline pt-2 text-[11px]">
                      {singleFetchResult.status === "ok" ? (
                        <div className="space-y-1 text-gain">
                          <div className="font-semibold">
                            直近1年合計:{" "}
                            {editingTarget.currency === "USD"
                              ? `$${singleFetchResult.annualDividendPerShare?.toFixed(2)}`
                              : `¥${singleFetchResult.annualDividendPerShare?.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}`}
                            （{singleFetchResult.paymentCount}回）を入力欄に反映しました
                          </div>
                          {singleFetchResult.recentEvents &&
                            singleFetchResult.recentEvents.length > 0 && (
                              <div className="tabular-nums flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-ink-secondary">
                                {singleFetchResult.recentEvents.map((ev) => (
                                  <span key={ev.date}>
                                    {formatDateJP(ev.date)}:{" "}
                                    {editingTarget.currency === "USD"
                                      ? `$${ev.amount}`
                                      : `¥${ev.amount}`}
                                  </span>
                                ))}
                              </div>
                            )}
                        </div>
                      ) : (
                        <div
                          className={
                            singleFetchResult.status === "error"
                              ? "text-loss"
                              : "text-ink-secondary"
                          }
                        >
                          {singleFetchResult.message ??
                            "配当実績が見つかりませんでした。"}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label
                  htmlFor="forecast-per-share"
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  {editingTarget.market === "FUND"
                    ? "1万口あたり年間予想分配金"
                    : "1株あたり年間予想配当"}{" "}
                  （{editingTarget.currency}）
                </label>
                <input
                  id="forecast-per-share"
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={forecastPerShareDraft}
                  onChange={(e) => {
                    setForecastPerShareDraft(e.target.value);
                    setDraftSource("manual");
                    setDraftSourceLabel(undefined);
                  }}
                  placeholder={editingTarget.currency === "USD" ? "6.90" : "90"}
                  className="tabular-nums mt-1.5 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-sm font-semibold text-ink focus:border-brand focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-ink-muted">
                  0 を保存すると予想配当設定をクリアします。手動で変更して保存すると、以降の一括自動取得では上書きされません。
                </p>
              </div>

              <div>
                <div className="text-xs font-semibold text-ink-secondary">
                  支払月（複数選択可）
                </div>
                <div className="mt-2 grid grid-cols-6 gap-1.5">
                  {MONTHS.map((m) => {
                    const active = forecastMonthsDraft.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleDraftMonth(m)}
                        className={`tabular-nums rounded-md border py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? "border-brand bg-brand text-white"
                            : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
                        }`}
                      >
                        {m}月
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {MONTH_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setForecastMonthsDraft(preset.months);
                        setDraftSource("manual");
                        setDraftSourceLabel(undefined);
                      }}
                      className="rounded-md bg-subtle px-2 py-1 text-[10px] font-medium text-ink-secondary hover:bg-brand-soft hover:text-brand"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {forecastMonthsDraft.length > 1 && (
                  <div className="mt-3 rounded-lg border border-hairline bg-subtle/50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-ink-secondary select-none">
                        <input
                          type="checkbox"
                          checked={useCustomMonthlySplit}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setUseCustomMonthlySplit(checked);
                            if (checked) {
                              const annual = Number(forecastPerShareDraft);
                              const each =
                                Number.isFinite(annual) && annual > 0
                                  ? Number(
                                      (
                                        annual / forecastMonthsDraft.length
                                      ).toFixed(
                                        editingTarget.currency === "USD"
                                          ? 3
                                          : 2,
                                      ),
                                    )
                                  : "";
                              setForecastMonthlyDraft((prev) => {
                                const next: Record<number, string> = {};
                                for (const m of forecastMonthsDraft) {
                                  next[m] = prev[m] || String(each);
                                }
                                return next;
                              });
                            }
                            setDraftSource("manual");
                            setDraftSourceLabel(undefined);
                          }}
                          className="h-3.5 w-3.5 rounded accent-brand"
                        />
                        <span>月別の配当比率を指定（中間・期末など）</span>
                      </label>
                      {useCustomMonthlySplit && (
                        <span className="text-[10px] text-ink-muted">
                          月別グラフに比率反映
                        </span>
                      )}
                    </div>

                    {useCustomMonthlySplit && (
                      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {forecastMonthsDraft.map((m) => (
                          <label key={m} className="flex items-center gap-1.5">
                            <span className="tabular-nums w-8 shrink-0 text-[11px] font-semibold text-ink-secondary">
                              {m}月
                            </span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={forecastMonthlyDraft[m] ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setForecastMonthlyDraft((prev) => {
                                  const next = { ...prev, [m]: val };
                                  // Auto-sync annual total when all selected months have valid numbers
                                  let sum = 0;
                                  let allOk = true;
                                  for (const month of forecastMonthsDraft) {
                                    const num = Number(next[month]);
                                    if (Number.isFinite(num) && num > 0) {
                                      sum += num;
                                    } else {
                                      allOk = false;
                                    }
                                  }
                                  if (allOk && sum > 0) {
                                    const dec =
                                      editingTarget.currency === "USD" ? 3 : 2;
                                    setForecastPerShareDraft(
                                      String(Number(sum.toFixed(dec))),
                                    );
                                  }
                                  return next;
                                });
                                setDraftSource("manual");
                                setDraftSourceLabel(undefined);
                              }}
                              className="tabular-nums min-w-0 flex-1 rounded border border-hairline bg-card px-2 py-1 text-right text-xs font-medium text-ink focus:border-brand focus:outline-none"
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="forecast-note"
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  メモ（任意）
                </label>
                <input
                  id="forecast-note"
                  type="text"
                  value={forecastNoteDraft}
                  onChange={(e) => {
                    setForecastNoteDraft(e.target.value);
                    setDraftSource("manual");
                    setDraftSourceLabel(undefined);
                  }}
                  placeholder="例: 中間45円・期末45円予想"
                  className="mt-1.5 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-4">
                <button
                  type="button"
                  onClick={() => setEditingTarget(null)}
                  className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  id="save-forecast-btn"
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  保存する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Dividend Record Modal */}
      {showAddModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-dividend-title"
          className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain bg-ink/35 pt-[calc(env(safe-area-inset-top,0px)+1rem)] backdrop-blur-[1px] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-lg sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3
                  id="add-dividend-title"
                  className="text-base font-bold text-ink"
                >
                  配当金・分配金の受取を登録
                </h3>
                <p className="mt-0.5 text-xs text-ink-muted">
                  保有銘柄から選ぶと市場・口座・概算金額を自動入力できます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="閉じる"
                className="rounded-lg p-1 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateDividend} className="mt-4 space-y-3.5">
              {holdings.length > 0 && (
                <div>
                  <label
                    htmlFor="div-select-holding"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    保有銘柄から入力補助（任意）
                  </label>
                  <select
                    id="div-select-holding"
                    value={newHoldingId}
                    onChange={(e) =>
                      handleSelectHoldingForDividend(e.target.value)
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="">選択すると自動入力されます...</option>
                    {holdings.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.market !== "FUND" ? `${h.symbol} ` : ""}
                        {h.name}（{ACCOUNT_LABELS[h.accountType]}）
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="div-date"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    入金日 *
                  </label>
                  <input
                    id="div-date"
                    type="date"
                    required
                    value={newPaymentDate}
                    onChange={(e) => setNewPaymentDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="div-account"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    口座区分
                  </label>
                  <select
                    id="div-account"
                    value={newAccountType}
                    onChange={(e) =>
                      setNewAccountType(e.target.value as AccountType)
                    }
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    {(Object.keys(ACCOUNT_LABELS) as AccountType[]).map(
                      (key) => (
                        <option key={key} value={key}>
                          {ACCOUNT_LABELS[key]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="div-market"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    市場
                  </label>
                  <select
                    id="div-market"
                    value={newMarket}
                    onChange={(e) => {
                      const m = e.target.value as Market;
                      setNewMarket(m);
                      setNewCurrency(m === "US" ? "USD" : "JPY");
                    }}
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="JP">日本株</option>
                    <option value="US">米国株</option>
                    <option value="FUND">投資信託</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="div-symbol"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    コード/ティッカー
                  </label>
                  <input
                    id="div-symbol"
                    type="text"
                    value={newSymbol}
                    onChange={(e) => setNewSymbol(e.target.value)}
                    placeholder="7203 / VOO"
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 font-mono text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="div-currency"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    通貨
                  </label>
                  <select
                    id="div-currency"
                    value={newCurrency}
                    onChange={(e) => setNewCurrency(e.target.value as Currency)}
                    className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    <option value="JPY">JPY（円）</option>
                    <option value="USD">USD（米ドル）</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="div-name"
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  銘柄名 *
                </label>
                <input
                  id="div-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例: トヨタ自動車"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="div-gross"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    税引前金額（{newCurrency}）*
                  </label>
                  <input
                    id="div-gross"
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={newGrossAmount}
                    onChange={(e) => setNewGrossAmount(e.target.value)}
                    placeholder={newCurrency === "USD" ? "17.40" : "9600"}
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="div-tax"
                      className="text-xs font-semibold text-ink-secondary"
                    >
                      税額（{newCurrency}）
                    </label>
                    <button
                      type="button"
                      onClick={handleAutoCalcTax}
                      className="text-[10px] font-semibold text-brand hover:underline"
                    >
                      自動概算
                    </button>
                  </div>
                  <input
                    id="div-tax"
                    type="number"
                    step="any"
                    min="0"
                    value={newTaxAmount}
                    onChange={(e) => setNewTaxAmount(e.target.value)}
                    placeholder="0"
                    className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              </div>

              {newCurrency === "USD" && (
                <div>
                  <label
                    htmlFor="div-fx"
                    className="block text-xs font-semibold text-ink-secondary"
                  >
                    換算レート（USD/JPY）
                  </label>
                  <input
                    id="div-fx"
                    type="number"
                    step="0.01"
                    min="50"
                    value={newFxRate}
                    onChange={(e) => setNewFxRate(e.target.value)}
                    className="tabular-nums mt-1 w-32 rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="div-memo"
                  className="block text-xs font-semibold text-ink-secondary"
                >
                  メモ（任意）
                </label>
                <input
                  id="div-memo"
                  type="text"
                  value={newMemo}
                  onChange={(e) => setNewMemo(e.target.value)}
                  placeholder="例: 中間配当"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>

              {formError && (
                <p className="rounded-lg bg-loss-bg px-3 py-2 text-xs font-medium text-loss">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-hairline pt-4">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  id="submit-dividend-btn"
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  登録する
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
