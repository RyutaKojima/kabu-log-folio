"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  evaluateHoldingDayChange,
  formatCurrency,
  formatCurrencyMasked,
  formatDateJP,
  formatDateTimeJP,
  formatJpyMasked,
  formatPaymentMonths,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import { resolveFundCode } from "@/lib/fund-nav";
import { usePortfolio } from "@/lib/portfolio-context";
import { usePersistentState } from "@/lib/use-persistent-state";
import {
  YIELD_DISPLAY_STATE_KEY,
  resolveHoldingYieldDisplay,
  type YieldDisplayMode,
} from "@/lib/yield-display";
import { resolveYutaiForShares } from "@/lib/yutai-parser";
import type {
  AccountType,
  Holding,
  LiveQuotesResponse,
  Market,
  SectorLookupResponse,
  ShareholderBenefit,
  WatchlistItem,
  YutaiLookupResponse,
} from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { PullToCloseHandle, usePullToClose } from "@/lib/use-pull-to-close";
import { ExternalStockLinks } from "./external-stock-links";
import {
  EMPTY_HOLDING_FORM,
  HoldingFormModal,
  type HoldingFormState,
} from "./holding-form-modal";
import { PortfolioAnalytics } from "./portfolio-analytics";
import {
  StockDetailHeader,
  StockIdentityBadges,
  StockRecentTradesSection,
  YieldDisplayToggle,
} from "./stock-detail-parts";
import { StockPriceChart } from "./stock-price-chart";
import { SymbolNoteSection } from "./symbol-note-section";
import {
  WatchlistPanel,
  computeWatchlistReachedCount,
} from "./watchlist-panel";
import { BuySimulatorSection } from "./buy-simulator-section";
import { DividendSafetySection } from "./dividend-safety-section";
import { StockCompareModal } from "./stock-compare-modal";
import { YutaiSection } from "./yutai-section";
import {
  MAX_COMPARE_ITEMS,
  buildCompareCandidates,
} from "@/lib/stock-compare";

type HoldingsSectionTab = "holdings" | "watchlist";

type SortField =
  | "value"
  | "pnl_rate"
  | "pnl"
  | "day_change"
  | "dividend_yield"
  | "total_yield"
  | "weight"
  | "symbol";
type SortDir = "desc" | "asc";
type GroupMode = "account" | "symbol";

interface EnrichedHolding {
  holding: Holding;
  costNative: number;
  marketValueNative: number;
  costJpy: number;
  marketValueJpy: number;
  pnlJpy: number;
  pnlRatio: number;
  pricePnlJpy: number;
  fxPnlJpy: number;
  dayPnlJpy: number | null;
  dayChangeRatio: number | null;
  effectiveAvgFxRate?: number;
  fxSource?: "manual" | "trades";
  hasFxBreakdown: boolean;
  weight: number;
  annualDividendNetJpy: number;
  dividendYieldNet: number;
  annualBenefitJpy: number;
  totalYieldNet: number;
}

interface DisplayHoldingRow {
  rowKey: string;
  primaryHolding: Holding;
  constituents: EnrichedHolding[];
  accountTypes: AccountType[];
  quantity: number;
  avgCost: number;
  currentPrice: number;
  costNative: number;
  marketValueNative: number;
  costJpy: number;
  marketValueJpy: number;
  pnlJpy: number;
  pnlRatio: number;
  pricePnlJpy: number;
  fxPnlJpy: number;
  dayPnlJpy: number | null;
  dayChangeRatio: number | null;
  effectiveAvgFxRate?: number;
  fxSource?: "manual" | "trades";
  hasFxBreakdown: boolean;
  weight: number;
  annualDividendNetJpy: number;
  dividendYieldNet: number;
  annualBenefitJpy: number;
  totalYieldNet: number;
  isAggregated: boolean;
}

export function HoldingsView() {
  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    symbolNotes,
    shareholderBenefits,
    watchlist,
    usdJpyRate,
    usdJpyPrevClose,
    lastQuotesUpdatedAt,
    privacyMode,
    dataMode,
    updateHoldingAvgFxRate,
    applyLiveQuotes,
    applySectorUpdates,
    addHolding,
    updateHolding,
    deleteHolding,
    upsertSymbolNote,
    upsertShareholderBenefit,
    mergeShareholderBenefits,
    deleteShareholderBenefit,
  } = usePortfolio();

  const searchParams = useSearchParams();
  const urlTabParam = searchParams.get("tab");
  const [persistedSectionTab, setPersistedSectionTab] =
    usePersistentState<HoldingsSectionTab>("holdings.sectionTab", "holdings");
  const [dismissedUrlTab, setDismissedUrlTab] = useState<string | null>(null);
  const sectionTab: HoldingsSectionTab =
    urlTabParam === "watchlist" && dismissedUrlTab !== urlTabParam
      ? "watchlist"
      : urlTabParam === "holdings" && dismissedUrlTab !== urlTabParam
        ? "holdings"
        : persistedSectionTab;
  const setSectionTab = useCallback(
    (next: HoldingsSectionTab) => {
      setDismissedUrlTab(urlTabParam);
      setPersistedSectionTab(next);
    },
    [urlTabParam, setPersistedSectionTab],
  );

  const [compareMode, setCompareMode] = useState(false);
  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);

  const toggleCompareKey = useCallback((symbolKey: string) => {
    setCompareKeys((prev) => {
      if (prev.includes(symbolKey)) {
        return prev.filter((k) => k !== symbolKey);
      }
      if (prev.length >= MAX_COMPARE_ITEMS) {
        return prev;
      }
      return [...prev, symbolKey];
    });
  }, []);

  const compareCandidates = useMemo(
    () =>
      buildCompareCandidates({
        holdings,
        watchlist,
        dividendForecasts,
        shareholderBenefits,
        symbolNotes,
        usdJpyRate,
      }),
    [
      holdings,
      watchlist,
      dividendForecasts,
      shareholderBenefits,
      symbolNotes,
      usdJpyRate,
    ],
  );

  const [groupMode, setGroupMode] = usePersistentState<GroupMode>(
    "holdings.groupMode",
    "account",
  );
  const [marketFilter, setMarketFilter] = usePersistentState<"ALL" | Market>(
    "holdings.marketFilter",
    "ALL",
  );
  const [accountFilter, setAccountFilter] = usePersistentState<
    "ALL" | AccountType
  >("holdings.accountFilter", "ALL");
  const [query, setQuery] = usePersistentState("holdings.query", "");
  const [sortField, setSortField] = usePersistentState<SortField>(
    "holdings.sortField",
    "value",
  );
  const [sortDir, setSortDir] = usePersistentState<SortDir>(
    "holdings.sortDir",
    "desc",
  );
  const [yieldDisplayMode, setYieldDisplayMode] =
    usePersistentState<YieldDisplayMode>(YIELD_DISPLAY_STATE_KEY, "total");
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [editingAcqFxId, setEditingAcqFxId] = useState<string | null>(null);
  const [acqFxDraft, setAcqFxDraft] = useState("");
  const [alertsDismissed, setAlertsDismissed] = useState(false);

  // B1 & #8: Live Quotes & Sector Auto-fill state
  const [isUpdatingQuotes, setIsUpdatingQuotes] = useState(false);
  const [isAutoFillingSectors, setIsAutoFillingSectors] = useState(false);
  const [isAutoFillingYutai, setIsAutoFillingYutai] = useState(false);
  const [quoteStatusMsg, setQuoteStatusMsg] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
  } | null>(null);

  // A2: Manual Holding Add/Edit Modal state
  const [holdingModalOpen, setHoldingModalOpen] = useState(false);
  const [holdingForm, setHoldingForm] =
    useState<HoldingFormState>(EMPTY_HOLDING_FORM);
  const [holdingFormError, setHoldingFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const closeDetail = useCallback(() => {
    setSelectedRowKey(null);
    setEditingAcqFxId(null);
    setConfirmDeleteId(null);
  }, []);

  const closeHoldingModal = useCallback(() => {
    setHoldingModalOpen(false);
    setHoldingFormError(null);
  }, []);

  const closeCompareModal = useCallback(() => {
    setCompareModalOpen(false);
  }, []);

  useBodyScrollLock(selectedRowKey !== null, closeDetail);
  useBodyScrollLock(holdingModalOpen, closeHoldingModal);

  const {
    scrollRef: detailScrollRef,
    backdropRef: detailBackdropRef,
    progressRef: detailPullProgressRef,
    pullState: detailPullState,
  } = usePullToClose({
    enabled: selectedRowKey !== null && !holdingModalOpen,
    onClose: closeDetail,
  });

  const derivedFxMap = useMemo(() => deriveAcquisitionFxRates(trades), [trades]);

  const enrichedAll = useMemo<EnrichedHolding[]>(() => {
    const raw = holdings.map((holding) => {
      const acqFxInfo = getHoldingAcquisitionFxRate(holding, derivedFxMap);
      const valuation = evaluateHolding(
        holding,
        usdJpyRate,
        acqFxInfo?.rate,
      );
      const dayChange = evaluateHoldingDayChange(
        holding,
        usdJpyRate,
        usdJpyPrevClose,
      );
      const key = getDividendSymbolKey(holding);
      const forecast = dividendForecasts[key];
      const divEst =
        forecast && forecast.annualDividendPerShare > 0
          ? estimateHoldingDividend(
              holding,
              forecast.annualDividendPerShare,
              usdJpyRate,
              acqFxInfo?.rate,
            )
          : null;
      const benefit = shareholderBenefits[key];
      const annualBenefitJpy =
        benefit && benefit.annualValueJpy > 0 ? benefit.annualValueJpy : 0;
      const annualDividendNetJpy = divEst?.annualNetJpy ?? 0;
      const dividendYieldNet = divEst?.yieldOnMarketNet ?? 0;
      const totalYieldNet =
        valuation.marketValueJpy > 0
          ? (annualDividendNetJpy + annualBenefitJpy) / valuation.marketValueJpy
          : 0;
      return {
        holding,
        ...valuation,
        dayPnlJpy: dayChange?.dayPnlJpy ?? null,
        dayChangeRatio: dayChange?.changeRatio ?? null,
        fxSource: acqFxInfo?.source,
        annualDividendNetJpy,
        dividendYieldNet,
        annualBenefitJpy,
        totalYieldNet,
      };
    });
    const grandTotal = raw.reduce((sum, item) => sum + item.marketValueJpy, 0);
    return raw.map((item) => ({
      ...item,
      weight: grandTotal > 0 ? item.marketValueJpy / grandTotal : 0,
    }));
  }, [
    holdings,
    derivedFxMap,
    usdJpyRate,
    usdJpyPrevClose,
    dividendForecasts,
    shareholderBenefits,
  ]);

  const portfolioTotals = useMemo(() => {
    let totalValueJpy = 0;
    let totalCostJpy = 0;
    let totalPricePnlJpy = 0;
    let totalFxPnlJpy = 0;
    let totalDayPnlJpy = 0;
    let totalPriceDayPnlJpy = 0;
    let totalFxDayPnlJpy = 0;
    let hasAnyFxDayChange = false;
    let dayTrackedValuePrevJpy = 0;
    let dayTrackedCount = 0;
    let hasAnyFxBreakdown = false;
    let jpValueJpy = 0;
    let usValueJpy = 0;
    let fundValueJpy = 0;
    let jpCount = 0;
    let usCount = 0;
    let fundCount = 0;
    const uniqueSymbols = new Set<string>();

    for (const item of enrichedAll) {
      totalValueJpy += item.marketValueJpy;
      totalCostJpy += item.costJpy;
      totalPricePnlJpy += item.pricePnlJpy;
      totalFxPnlJpy += item.fxPnlJpy;
      const dc = evaluateHoldingDayChange(
        item.holding,
        usdJpyRate,
        usdJpyPrevClose,
      );
      if (dc !== null) {
        totalDayPnlJpy += dc.dayPnlJpy;
        totalPriceDayPnlJpy += dc.priceDayPnlJpy;
        totalFxDayPnlJpy += dc.fxDayPnlJpy;
        if (dc.hasFxDayChange) hasAnyFxDayChange = true;
        dayTrackedValuePrevJpy += item.marketValueJpy - dc.dayPnlJpy;
        dayTrackedCount += 1;
      }
      if (item.hasFxBreakdown) hasAnyFxBreakdown = true;
      uniqueSymbols.add(getDividendSymbolKey(item.holding));
      if (item.holding.market === "JP") {
        jpValueJpy += item.marketValueJpy;
        jpCount += 1;
      } else if (item.holding.market === "US") {
        usValueJpy += item.marketValueJpy;
        usCount += 1;
      } else {
        fundValueJpy += item.marketValueJpy;
        fundCount += 1;
      }
    }

    const totalPnlJpy = totalValueJpy - totalCostJpy;
    const totalPnlRatio = totalCostJpy > 0 ? totalPnlJpy / totalCostJpy : 0;
    const totalDayPnlRatio =
      dayTrackedValuePrevJpy > 0 ? totalDayPnlJpy / dayTrackedValuePrevJpy : 0;
    const jpRatio = totalValueJpy > 0 ? jpValueJpy / totalValueJpy : 0;
    const usRatio = totalValueJpy > 0 ? usValueJpy / totalValueJpy : 0;
    const fundRatio = totalValueJpy > 0 ? fundValueJpy / totalValueJpy : 0;

    return {
      totalValueJpy,
      totalCostJpy,
      totalPnlJpy,
      totalPnlRatio,
      totalPricePnlJpy,
      totalFxPnlJpy,
      totalDayPnlJpy,
      totalPriceDayPnlJpy,
      totalFxDayPnlJpy,
      hasAnyFxDayChange,
      totalDayPnlRatio,
      dayTrackedCount,
      hasAnyFxBreakdown,
      jpRatio,
      usRatio,
      fundRatio,
      jpCount,
      usCount,
      fundCount,
      uniqueSymbolCount: uniqueSymbols.size,
    };
  }, [enrichedAll, usdJpyRate, usdJpyPrevClose]);

  const displayRows = useMemo<DisplayHoldingRow[]>(() => {
    const q = query.trim().toLowerCase();
    const baseFiltered = enrichedAll.filter((item) => {
      if (marketFilter !== "ALL" && item.holding.market !== marketFilter) {
        return false;
      }
      if (
        accountFilter !== "ALL" &&
        item.holding.accountType !== accountFilter
      ) {
        return false;
      }
      if (q) {
        const hay =
          `${item.holding.symbol} ${item.holding.name} ${item.holding.sector ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    let rows: DisplayHoldingRow[];

    if (groupMode === "account") {
      rows = baseFiltered.map((item) => ({
        rowKey: item.holding.id,
        primaryHolding: item.holding,
        constituents: [item],
        accountTypes: [item.holding.accountType],
        quantity: item.holding.quantity,
        avgCost: item.holding.avgCost,
        currentPrice: item.holding.currentPrice,
        costNative: item.costNative,
        marketValueNative: item.marketValueNative,
        costJpy: item.costJpy,
        marketValueJpy: item.marketValueJpy,
        pnlJpy: item.pnlJpy,
        pnlRatio: item.pnlRatio,
        pricePnlJpy: item.pricePnlJpy,
        fxPnlJpy: item.fxPnlJpy,
        dayPnlJpy: item.dayPnlJpy,
        dayChangeRatio: item.dayChangeRatio,
        effectiveAvgFxRate: item.effectiveAvgFxRate,
        fxSource: item.fxSource,
        hasFxBreakdown: item.hasFxBreakdown,
        weight: item.weight,
        annualDividendNetJpy: item.annualDividendNetJpy,
        dividendYieldNet: item.dividendYieldNet,
        annualBenefitJpy: item.annualBenefitJpy,
        totalYieldNet: item.totalYieldNet,
        isAggregated: false,
      }));
    } else {
      const grouped = new Map<string, EnrichedHolding[]>();
      for (const item of baseFiltered) {
        const key = getDividendSymbolKey(item.holding);
        const list = grouped.get(key);
        if (list) {
          list.push(item);
        } else {
          grouped.set(key, [item]);
        }
      }

      rows = Array.from(grouped.entries()).map(([symKey, items]) => {
        const primary = items[0].holding;
        const unitDivisor =
          primary.priceUnit ?? (primary.market === "FUND" ? 10000 : 1);
        let quantity = 0;
        let costNative = 0;
        let marketValueNative = 0;
        let costJpy = 0;
        let marketValueJpy = 0;
        let pricePnlJpy = 0;
        let fxPnlJpy = 0;
        let dayPnlAccum = 0;
        let hasDayChange = false;
        let dayChangeRatio: number | null = null;
        let weight = 0;
        let annualDividendNetJpy = 0;
        let hasFxBreakdown = false;
        let latestUpdated = primary.updatedAt;
        let latestPrice = primary.currentPrice;
        const accountSet = new Set<AccountType>();

        for (const it of items) {
          quantity += it.holding.quantity;
          costNative += it.costNative;
          marketValueNative += it.marketValueNative;
          costJpy += it.costJpy;
          marketValueJpy += it.marketValueJpy;
          pricePnlJpy += it.pricePnlJpy;
          fxPnlJpy += it.fxPnlJpy;
          if (it.dayPnlJpy !== null) {
            dayPnlAccum += it.dayPnlJpy;
            hasDayChange = true;
            if (dayChangeRatio === null && it.dayChangeRatio !== null) {
              dayChangeRatio = it.dayChangeRatio;
            }
          }
          weight += it.weight;
          annualDividendNetJpy += it.annualDividendNetJpy;
          if (it.hasFxBreakdown) hasFxBreakdown = true;
          accountSet.add(it.holding.accountType);
          if (it.holding.updatedAt > latestUpdated) {
            latestUpdated = it.holding.updatedAt;
            latestPrice = it.holding.currentPrice;
          }
        }

        const avgCost =
          quantity > 0 ? (costNative * unitDivisor) / quantity : primary.avgCost;
        const pnlJpy = marketValueJpy - costJpy;
        const pnlRatio = costJpy > 0 ? pnlJpy / costJpy : 0;
        const dividendYieldNet =
          marketValueJpy > 0 ? annualDividendNetJpy / marketValueJpy : 0;
        // Count shareholder benefit once per symbol even across multiple accounts
        const benefit = shareholderBenefits[symKey];
        const annualBenefitJpy =
          benefit && benefit.annualValueJpy > 0 ? benefit.annualValueJpy : 0;
        const totalYieldNet =
          marketValueJpy > 0
            ? (annualDividendNetJpy + annualBenefitJpy) / marketValueJpy
            : 0;
        const effectiveAvgFxRate =
          primary.currency === "USD" && hasFxBreakdown && costNative > 0
            ? Number((costJpy / costNative).toFixed(2))
            : undefined;

        return {
          rowKey: `sym:${symKey}`,
          primaryHolding: {
            ...primary,
            quantity,
            avgCost,
            currentPrice: latestPrice,
            updatedAt: latestUpdated,
          },
          constituents: items,
          accountTypes: Array.from(accountSet),
          quantity,
          avgCost,
          currentPrice: latestPrice,
          costNative,
          marketValueNative,
          costJpy,
          marketValueJpy,
          pnlJpy,
          pnlRatio,
          pricePnlJpy,
          fxPnlJpy,
          dayPnlJpy: hasDayChange ? dayPnlAccum : null,
          dayChangeRatio,
          effectiveAvgFxRate,
          fxSource: items.length === 1 ? items[0].fxSource : undefined,
          hasFxBreakdown,
          weight,
          annualDividendNetJpy,
          dividendYieldNet,
          annualBenefitJpy,
          totalYieldNet,
          isAggregated: items.length > 1,
        };
      });
    }

    const dirSign = sortDir === "asc" ? 1 : -1;
    return rows.sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case "pnl_rate":
          cmp = a.pnlRatio - b.pnlRatio;
          break;
        case "pnl":
          cmp = a.pnlJpy - b.pnlJpy;
          break;
        case "day_change":
          cmp = (a.dayChangeRatio ?? -999) - (b.dayChangeRatio ?? -999);
          break;
        case "dividend_yield":
          cmp = a.dividendYieldNet - b.dividendYieldNet;
          break;
        case "total_yield":
          cmp = a.totalYieldNet - b.totalYieldNet;
          break;
        case "weight":
          cmp = a.weight - b.weight;
          break;
        case "symbol":
          cmp = (a.primaryHolding.symbol || a.primaryHolding.name).localeCompare(
            b.primaryHolding.symbol || b.primaryHolding.name,
            "ja",
          );
          break;
        case "value":
        default:
          cmp = a.marketValueJpy - b.marketValueJpy;
          break;
      }
      return cmp * dirSign;
    });
  }, [
    enrichedAll,
    groupMode,
    marketFilter,
    accountFilter,
    query,
    sortField,
    sortDir,
    shareholderBenefits,
  ]);

  const selectedRow = useMemo(
    () => displayRows.find((row) => row.rowKey === selectedRowKey) ?? null,
    [displayRows, selectedRowKey],
  );

  const selectedAllTrades = useMemo(() => {
    if (!selectedRow) return [];
    const target = selectedRow.primaryHolding;
    if (target.market === "FUND") {
      return trades.filter((t) => t.name === target.name);
    }
    return trades.filter(
      (t) => t.symbol.toUpperCase() === target.symbol.toUpperCase(),
    );
  }, [selectedRow, trades]);

  const selectedTrades = useMemo(
    () => selectedAllTrades.slice(0, 4),
    [selectedAllTrades],
  );

  const selectedDividendInfo = useMemo(() => {
    if (!selectedRow) return null;
    const key = getDividendSymbolKey(selectedRow.primaryHolding);
    const forecast = dividendForecasts[key];
    let annualNetJpy = 0;
    if (forecast && forecast.annualDividendPerShare > 0) {
      for (const c of selectedRow.constituents) {
        annualNetJpy += estimateHoldingDividend(
          c.holding,
          forecast.annualDividendPerShare,
          usdJpyRate,
          c.effectiveAvgFxRate,
        ).annualNetJpy;
      }
    }
    const yieldOnCostNet =
      selectedRow.costJpy > 0 ? annualNetJpy / selectedRow.costJpy : 0;
    const yieldOnMarketNet =
      selectedRow.marketValueJpy > 0
        ? annualNetJpy / selectedRow.marketValueJpy
        : 0;
    const receivedJpy = dividends
      .filter((d) => getDividendSymbolKey(d) === key)
      .reduce((sum, d) => sum + d.netAmountJpy, 0);
    return {
      forecast,
      hasEstimate: Boolean(forecast && forecast.annualDividendPerShare > 0),
      annualNetJpy,
      yieldOnCostNet,
      yieldOnMarketNet,
      receivedJpy,
    };
  }, [selectedRow, dividendForecasts, usdJpyRate, dividends]);

  const handleOpenSymbolDetail = useCallback(
    (symbolKey: string) => {
      setSectionTab("holdings");
      const inCurrent = displayRows.find(
        (r) =>
          getDividendSymbolKey(r.primaryHolding) === symbolKey ||
          r.rowKey === `sym:${symbolKey}`,
      );
      if (inCurrent) {
        setSelectedRowKey(inCurrent.rowKey);
        return;
      }
      // If current filters hid the symbol, reset filters and open it
      setMarketFilter("ALL");
      setAccountFilter("ALL");
      setQuery("");
      if (groupMode === "symbol") {
        setSelectedRowKey(`sym:${symbolKey}`);
      } else {
        const firstMatch = holdings.find(
          (h) => getDividendSymbolKey(h) === symbolKey,
        );
        if (firstMatch) {
          setSelectedRowKey(firstMatch.id);
        }
      }
    },
    [
      displayRows,
      groupMode,
      holdings,
      setAccountFilter,
      setMarketFilter,
      setQuery,
      setSectionTab,
    ],
  );

  const priceAlerts = useMemo(() => {
    const items: Array<{
      id: string;
      kind: "target_reached" | "stop_breached" | "watchlist_buy";
      symbolKey: string;
      symbol: string;
      name: string;
      currentPrice: number;
      thresholdPrice: number;
      currency: Holding["currency"];
    }> = [];

    const seenHoldingKeys = new Set<string>();
    for (const h of holdings) {
      const symKey = getDividendSymbolKey(h);
      if (seenHoldingKeys.has(symKey)) continue;
      seenHoldingKeys.add(symKey);
      const note = symbolNotes[symKey];
      if (!note || h.currentPrice <= 0) continue;

      if (
        typeof note.targetPrice === "number" &&
        note.targetPrice > 0 &&
        h.currentPrice >= note.targetPrice
      ) {
        items.push({
          id: `target:${symKey}`,
          kind: "target_reached",
          symbolKey: symKey,
          symbol: h.market === "FUND" ? "" : h.symbol,
          name: h.name,
          currentPrice: h.currentPrice,
          thresholdPrice: note.targetPrice,
          currency: h.currency,
        });
      }

      if (
        typeof note.stopPrice === "number" &&
        note.stopPrice > 0 &&
        h.currentPrice <= note.stopPrice
      ) {
        items.push({
          id: `stop:${symKey}`,
          kind: "stop_breached",
          symbolKey: symKey,
          symbol: h.market === "FUND" ? "" : h.symbol,
          name: h.name,
          currentPrice: h.currentPrice,
          thresholdPrice: note.stopPrice,
          currency: h.currency,
        });
      }
    }

    for (const w of watchlist) {
      if (
        typeof w.currentPrice === "number" &&
        w.currentPrice > 0 &&
        typeof w.targetBuyPrice === "number" &&
        w.targetBuyPrice > 0 &&
        w.currentPrice <= w.targetBuyPrice
      ) {
        items.push({
          id: `watch:${w.id}`,
          kind: "watchlist_buy",
          symbolKey: getDividendSymbolKey(w),
          symbol: w.market === "FUND" ? "" : w.symbol,
          name: w.name,
          currentPrice: w.currentPrice,
          thresholdPrice: w.targetBuyPrice,
          currency: w.currency,
        });
      }
    }

    return items;
  }, [holdings, symbolNotes, watchlist]);

  const handleYieldDisplayModeChange = (nextMode: YieldDisplayMode) => {
    setYieldDisplayMode(nextMode);
    if (nextMode === "dividend" && sortField === "total_yield") {
      setSortField("dividend_yield");
    } else if (nextMode === "total" && sortField === "dividend_yield") {
      setSortField("total_yield");
    }
  };

  const handleSortFieldChange = (nextField: SortField) => {
    setSortField(nextField);
    setSortDir(nextField === "symbol" ? "asc" : "desc");
    if (nextField === "dividend_yield") {
      setYieldDisplayMode("dividend");
    } else if (nextField === "total_yield") {
      setYieldDisplayMode("total");
    }
  };

  const handleSaveAcqFx = (holdingId: string) => {
    const trimmed = acqFxDraft.trim();
    if (trimmed === "") {
      updateHoldingAvgFxRate(holdingId, undefined);
      setEditingAcqFxId(null);
      return;
    }
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0 && num < 1000) {
      updateHoldingAvgFxRate(holdingId, num);
    }
    setEditingAcqFxId(null);
  };

  const unclassifiedSectorCount = useMemo(
    () => holdings.filter((h) => !h.sector?.trim()).length,
    [holdings],
  );

  const watchlistReachedCount = useMemo(
    () => computeWatchlistReachedCount(watchlist),
    [watchlist],
  );

  const handleRefreshQuotes = async () => {
    if (isUpdatingQuotes) return;
    setIsUpdatingQuotes(true);
    setQuoteStatusMsg(null);
    try {
      const seen = new Set<string>();
      const items: { symbol: string; market: Market }[] = [];
      let unresolvedFundCount = 0;
      for (const h of holdings) {
        if (h.market === "FUND") {
          const code = resolveFundCode(h);
          if (code) {
            const key = `FUND|${code}`;
            if (!seen.has(key)) {
              seen.add(key);
              items.push({ symbol: code, market: "FUND" });
            }
          } else {
            unresolvedFundCount += 1;
          }
        } else if (h.symbol.trim()) {
          const sym = h.symbol.trim().toUpperCase();
          const key = `${h.market}|${sym}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({ symbol: sym, market: h.market });
          }
        }
      }
      for (const w of watchlist) {
        if (w.market === "FUND") {
          const code = resolveFundCode(w);
          if (code) {
            const key = `FUND|${code}`;
            if (!seen.has(key)) {
              seen.add(key);
              items.push({ symbol: code, market: "FUND" });
            }
          }
        } else if (w.symbol.trim()) {
          const sym = w.symbol.trim().toUpperCase();
          const key = `${w.market}|${sym}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push({ symbol: sym, market: w.market });
          }
        }
      }

      const res = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, includeUsdJpy: true }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as LiveQuotesResponse;
      const { updatedHoldingsCount, updatedWatchlistCount, updatedFx } =
        applyLiveQuotes(
          data.quotes ?? [],
          data.usdJpy?.rate,
          data.fetchedAt,
          data.usdJpy?.prevClose,
        );
      setAlertsDismissed(false);

      const failedCount = (data.quotes ?? []).filter(
        (q) => q.status === "error",
      ).length;

      if (
        updatedHoldingsCount === 0 &&
        updatedWatchlistCount === 0 &&
        !updatedFx
      ) {
        setQuoteStatusMsg({
          tone: "warn",
          text:
            items.length === 0
              ? "更新対象の銘柄がありません（投信は8桁の投信協会コード設定済みまたは主要ファンドが自動更新対応）。"
              : "株価・為替の取得に失敗しました。しばらく経ってから再度お試しください。",
        });
      } else {
        const parts: string[] = [];
        if (updatedHoldingsCount > 0) {
          parts.push(`保有 ${updatedHoldingsCount}件`);
        }
        if (updatedWatchlistCount > 0) {
          parts.push(`ウォッチ ${updatedWatchlistCount}件`);
        }
        if (updatedFx && data.usdJpy) {
          parts.push(`USD/JPY ¥${data.usdJpy.rate.toFixed(2)}`);
        }
        if (failedCount > 0) {
          parts.push(`取得失敗 ${failedCount}銘柄`);
        }
        setQuoteStatusMsg({
          tone: failedCount > 0 ? "warn" : "ok",
          text: `${parts.join("・")}を最新値に更新しました${
            unresolvedFundCount > 0
              ? `（コード未設定の投信${unresolvedFundCount}件は編集から8桁コードを設定可）`
              : ""
          }。`,
        });
      }
    } catch {
      setQuoteStatusMsg({
        tone: "error",
        text: "株価・為替の取得中にネットワークエラーが発生しました。",
      });
    } finally {
      setIsUpdatingQuotes(false);
    }
  };

  const handleAutoFillSectors = async () => {
    if (isAutoFillingSectors) return;
    const targets: Array<{
      key: string;
      symbol: string;
      market: Market;
      name: string;
    }> = [];
    const seen = new Set<string>();

    for (const h of holdings) {
      if (h.sector?.trim()) continue;
      const key = getDividendSymbolKey(h);
      if (!key || seen.has(`${h.market}|${key}`)) continue;
      seen.add(`${h.market}|${key}`);
      targets.push({ key, symbol: h.symbol, market: h.market, name: h.name });
    }
    for (const w of watchlist) {
      if (w.sector?.trim()) continue;
      const key = getDividendSymbolKey(w);
      if (!key || seen.has(`${w.market}|${key}`)) continue;
      seen.add(`${w.market}|${key}`);
      targets.push({ key, symbol: w.symbol, market: w.market, name: w.name });
    }

    if (targets.length === 0) {
      setQuoteStatusMsg({
        tone: "ok",
        text: "すべての保有・ウォッチ銘柄にセクターが設定済みです（個別に変更する場合は各銘柄の「編集」から修正できます）。",
      });
      return;
    }

    setIsAutoFillingSectors(true);
    setQuoteStatusMsg(null);
    try {
      const res = await fetch("/api/sector-info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: targets }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as SectorLookupResponse;
      const updates = (data.results ?? [])
        .filter((r) => r.status === "ok" && r.sector)
        .map((r) => ({ key: r.key, sector: r.sector as string }));

      const { updatedHoldingsCount, updatedWatchlistCount } =
        applySectorUpdates(updates, { overwriteExisting: false });

      if (updatedHoldingsCount === 0 && updatedWatchlistCount === 0) {
        setQuoteStatusMsg({
          tone: "warn",
          text: "セクター情報を自動判別できる銘柄がありませんでした。必要に応じて各銘柄の編集から設定してください。",
        });
      } else {
        const parts: string[] = [];
        if (updatedHoldingsCount > 0) {
          parts.push(`保有 ${updatedHoldingsCount}件`);
        }
        if (updatedWatchlistCount > 0) {
          parts.push(`ウォッチ ${updatedWatchlistCount}件`);
        }
        setQuoteStatusMsg({
          tone: "ok",
          text: `${parts.join("・")}のセクター（業種）を自動補完しました。構成比グラフの「セクター」タブで確認できます。`,
        });
      }
    } catch {
      setQuoteStatusMsg({
        tone: "error",
        text: "セクター情報の取得中にエラーが発生しました。",
      });
    } finally {
      setIsAutoFillingSectors(false);
    }
  };

  const jpHoldingCount = useMemo(
    () =>
      new Set(
        holdings
          .filter((h) => h.market === "JP" && h.symbol.trim())
          .map((h) => getDividendSymbolKey(h)),
      ).size,
    [holdings],
  );

  const handleAutoFillYutai = async () => {
    if (isAutoFillingYutai) return;
    const byKey = new Map<string, { symbolKey: string; symbol: string }>();
    const sharesByKey = new Map<string, number>();
    for (const h of holdings) {
      if (h.market !== "JP" || !h.symbol.trim()) continue;
      const key = getDividendSymbolKey(h);
      if (byKey.has(key)) {
        sharesByKey.set(key, (sharesByKey.get(key) ?? 0) + h.quantity);
      } else {
        byKey.set(key, {
          symbolKey: key,
          symbol: h.symbol.trim().toUpperCase(),
        });
        sharesByKey.set(key, h.quantity);
      }
    }
    const targets = Array.from(byKey.values());
    if (targets.length === 0) {
      setQuoteStatusMsg({
        tone: "warn",
        text: "優待自動取得の対象となる日本株がありません。",
      });
      return;
    }

    setIsAutoFillingYutai(true);
    setQuoteStatusMsg(null);
    try {
      const res = await fetch("/api/yutai-info", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: targets }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as YutaiLookupResponse;
      const todayIso = new Date().toISOString().slice(0, 10);
      const toMerge: ShareholderBenefit[] = [];
      let noBenefitCount = 0;

      for (const item of data.results) {
        if (item.status === "ok") {
          const resolved = resolveYutaiForShares(
            item,
            sharesByKey.get(item.symbolKey),
          );
          toMerge.push({
            symbolKey: item.symbolKey,
            annualValueJpy: resolved.annualValueJpy,
            rightsMonths: resolved.rightsMonths,
            description: resolved.description,
            minShares: resolved.minShares,
            longTermCondition: resolved.longTermCondition,
            source: "auto",
            updatedAt: todayIso,
          });
        } else if (item.status === "no_benefit") {
          noBenefitCount += 1;
        }
      }

      const { appliedCount, skippedManualCount } = mergeShareholderBenefits(
        toMerge,
        { overwriteManual: false },
      );

      if (appliedCount === 0 && skippedManualCount === 0) {
        setQuoteStatusMsg({
          tone: "warn",
          text:
            noBenefitCount > 0
              ? `保有日本株 ${targets.length}銘柄を確認しましたが、新規の優待情報はありませんでした（優待なし ${noBenefitCount}件）。`
              : "優待情報を取得できませんでした。各銘柄の詳細モーダルから個別取得または手入力できます。",
        });
      } else {
        const parts: string[] = [];
        if (appliedCount > 0) parts.push(`${appliedCount}銘柄を更新`);
        if (noBenefitCount > 0) parts.push(`優待なし ${noBenefitCount}件`);
        if (skippedManualCount > 0) {
          parts.push(`手動設定を保護 ${skippedManualCount}件`);
        }
        setQuoteStatusMsg({
          tone: "ok",
          text: `株主優待情報を自動取得しました（${parts.join("・")}）。`,
        });
      }
    } catch {
      setQuoteStatusMsg({
        tone: "error",
        text: "株主優待情報の取得中にエラーが発生しました。",
      });
    } finally {
      setIsAutoFillingYutai(false);
    }
  };

  const handleConvertWatchlistToHolding = (item: WatchlistItem) => {
    const priceStr =
      typeof item.currentPrice === "number"
        ? String(item.currentPrice)
        : typeof item.targetBuyPrice === "number"
          ? String(item.targetBuyPrice)
          : "";
    setHoldingForm({
      editingId: null,
      market: item.market,
      accountType: "NISA_GROWTH",
      symbol: item.symbol,
      name: item.name,
      quantity: "",
      avgCost: priceStr,
      currentPrice: priceStr,
      avgFxRate: "",
      sector: item.sector ?? "",
      dividendMethod: "",
    });
    if (item.memo?.trim()) {
      const symKey = getDividendSymbolKey(item);
      if (!symbolNotes[symKey]) {
        upsertSymbolNote({
          symbolKey: symKey,
          thesis: item.memo.trim(),
          updatedAt: new Date().toISOString().slice(0, 10),
        });
      }
    }
    setSectionTab("holdings");
    setHoldingFormError(null);
    setHoldingModalOpen(true);
  };

  const openCreateHoldingModal = () => {
    setHoldingForm({
      ...EMPTY_HOLDING_FORM,
      avgFxRate: "",
    });
    setHoldingFormError(null);
    setHoldingModalOpen(true);
  };

  const openEditHoldingModal = (holding: Holding) => {
    setHoldingForm({
      editingId: holding.id,
      market: holding.market,
      accountType: holding.accountType,
      symbol: holding.symbol,
      name: holding.name,
      quantity: String(holding.quantity),
      avgCost: String(holding.avgCost),
      currentPrice: String(holding.currentPrice),
      avgFxRate:
        typeof holding.avgFxRate === "number" ? String(holding.avgFxRate) : "",
      sector: holding.sector ?? "",
      dividendMethod: holding.dividendMethod ?? "",
    });
    setHoldingFormError(null);
    setHoldingModalOpen(true);
  };

  const handleSaveHoldingForm = (e: React.FormEvent) => {
    e.preventDefault();
    const name = holdingForm.name.trim();
    const symbol = holdingForm.symbol.trim().toUpperCase();
    const quantity = Number(holdingForm.quantity);
    const avgCost = Number(holdingForm.avgCost);
    const currentPrice = Number(holdingForm.currentPrice);
    const avgFxNum = holdingForm.avgFxRate.trim()
      ? Number(holdingForm.avgFxRate)
      : undefined;

    if (!name) {
      setHoldingFormError("銘柄名 / ファンド名を入力してください。");
      return;
    }
    if (holdingForm.market !== "FUND" && !symbol) {
      setHoldingFormError(
        "日本株・米国株は証券コードまたはティッカーを入力してください。",
      );
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setHoldingFormError("保有数量は 0 より大きい数値を入力してください。");
      return;
    }
    if (!Number.isFinite(avgCost) || avgCost < 0) {
      setHoldingFormError("平均取得単価は 0 以上の数値を入力してください。");
      return;
    }
    if (!Number.isFinite(currentPrice) || currentPrice < 0) {
      setHoldingFormError("現在値 / 基準価額は 0 以上の数値を入力してください。");
      return;
    }
    if (
      avgFxNum !== undefined &&
      (!Number.isFinite(avgFxNum) || avgFxNum <= 0 || avgFxNum >= 1000)
    ) {
      setHoldingFormError("取得為替レートは妥当な正の数値を入力してください。");
      return;
    }

    const currency = holdingForm.market === "US" ? "USD" : "JPY";
    const priceUnit = holdingForm.market === "FUND" ? 10000 : 1;
    const todayIso = new Date().toISOString().slice(0, 10);

    const existing = holdingForm.editingId
      ? holdings.find((h) => h.id === holdingForm.editingId)
      : undefined;

    const nextHolding: Holding = {
      id:
        holdingForm.editingId ??
        `manual-h-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol: holdingForm.market === "FUND" ? symbol : symbol,
      name,
      market: holdingForm.market,
      currency,
      accountType: holdingForm.accountType,
      quantity,
      avgCost,
      currentPrice,
      prevClose: existing?.prevClose,
      priceUpdatedAt: existing?.priceUpdatedAt,
      avgFxRate: holdingForm.market === "US" ? avgFxNum : undefined,
      priceUnit,
      sector: holdingForm.sector.trim() || undefined,
      dividendMethod: holdingForm.dividendMethod.trim() || undefined,
      updatedAt: todayIso,
    };

    if (holdingForm.editingId) {
      updateHolding(nextHolding);
    } else {
      addHolding(nextHolding);
    }
    setHoldingModalOpen(false);
    setHoldingFormError(null);
  };

  const handleDeleteHolding = (holdingId: string) => {
    deleteHolding(holdingId);
    setConfirmDeleteId(null);
    if (selectedRowKey === holdingId) {
      setSelectedRowKey(null);
    }
  };

  const isTotalPositive = portfolioTotals.totalPnlJpy >= 0;

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            {sectionTab === "holdings" ? "保有銘柄一覧" : "ウォッチリスト"}
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            {sectionTab === "holdings"
              ? "日本株・米国株・投資信託の保有残高と評価損益を口座区分ごと・銘柄合算で確認できます。"
              : "購入を検討している注目銘柄の現在値・想定利回りと目標買値（指値目安）を管理できます。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            id="holdings-refresh-quotes"
            onClick={() => void handleRefreshQuotes()}
            disabled={isUpdatingQuotes}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink shadow-2xs transition-colors hover:bg-subtle disabled:opacity-60 sm:text-sm"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`h-4 w-4 ${isUpdatingQuotes ? "animate-spin" : ""}`}
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
              <path d="M16 16h5v5" />
            </svg>
            {isUpdatingQuotes ? "更新中..." : "株価・為替を更新"}
          </button>
          {sectionTab === "holdings" && (
            <>
              <button
                type="button"
                id="holdings-autofill-sectors"
                onClick={() => void handleAutoFillSectors()}
                disabled={isAutoFillingSectors}
                title="未設定のセクター（業種）を市場データから一括で自動補完します"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink-secondary shadow-2xs transition-colors hover:bg-subtle hover:text-ink disabled:opacity-60 sm:text-sm"
              >
                {isAutoFillingSectors
                  ? "セクター取得中..."
                  : unclassifiedSectorCount > 0
                    ? `セクター自動補完 (${unclassifiedSectorCount})`
                    : "セクター自動補完"}
              </button>
              {jpHoldingCount > 0 && (
                <button
                  type="button"
                  id="holdings-autofill-yutai"
                  onClick={() => void handleAutoFillYutai()}
                  disabled={isAutoFillingYutai}
                  title="保有する日本株の株主優待情報をYahoo!ファイナンスJPから一括取得します（手動設定済みは保護）"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink-secondary shadow-2xs transition-colors hover:bg-subtle hover:text-ink disabled:opacity-60 sm:text-sm"
                >
                  {isAutoFillingYutai ? "優待取得中..." : "優待自動取得"}
                </button>
              )}
              <button
                type="button"
                id="holdings-add-manual"
                onClick={openCreateHoldingModal}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink shadow-2xs transition-colors hover:bg-subtle sm:text-sm"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                手動追加
              </button>
              <Link
                id="holdings-go-import"
                href="/import"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-brand-hover sm:text-sm"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                CSV取込
              </Link>
            </>
          )}
        </div>
      </div>

      {/* Section Switcher: Holdings vs Watchlist */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="保有銘柄とウォッチリストの切り替え"
          className="inline-flex rounded-xl border border-hairline bg-card p-1 shadow-2xs"
        >
          <button
            type="button"
            role="tab"
            id="tab-holdings-main"
            aria-selected={sectionTab === "holdings"}
            onClick={() => setSectionTab("holdings")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
              sectionTab === "holdings"
                ? "bg-brand text-white"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            <span>保有中</span>
            <span
              className={`tabular-nums rounded-full px-1.5 py-0.25 text-[11px] ${
                sectionTab === "holdings"
                  ? "bg-white/20 text-white"
                  : "bg-subtle text-ink-muted"
              }`}
            >
              {holdings.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-watchlist-main"
            aria-selected={sectionTab === "watchlist"}
            onClick={() => setSectionTab("watchlist")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm ${
              sectionTab === "watchlist"
                ? "bg-brand text-white"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            <span>ウォッチリスト</span>
            <span
              className={`tabular-nums rounded-full px-1.5 py-0.25 text-[11px] ${
                sectionTab === "watchlist"
                  ? "bg-white/20 text-white"
                  : "bg-subtle text-ink-muted"
              }`}
            >
              {watchlist.length}
            </span>
            {watchlistReachedCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.25 text-[10px] font-bold ${
                  sectionTab === "watchlist"
                    ? "bg-emerald-300 text-slate-900"
                    : "bg-emerald-50 text-emerald-800"
                }`}
              >
                目標到達 {watchlistReachedCount}
              </span>
            )}
          </button>
        </div>

        <Link
          href="/analytics"
          className="text-xs font-semibold text-brand hover:underline"
        >
          資産推移・新NISA枠・損出し試算を見る →
        </Link>
      </div>

      {/* Live Quote / Sector Refresh Feedback Banner */}
      {quoteStatusMsg && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
            quoteStatusMsg.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : quoteStatusMsg.tone === "warn"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : "border-rose-200 bg-loss-bg text-loss"
          }`}
        >
          <span>{quoteStatusMsg.text}</span>
          <button
            type="button"
            onClick={() => setQuoteStatusMsg(null)}
            aria-label="通知を閉じる"
            className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Consolidated Price Alerts Bar (Target / Stop / Watchlist Buy) */}
      {priceAlerts.length > 0 && !alertsDismissed && (
        <section
          aria-label="価格アラート通知"
          className="rounded-xl border border-hairline bg-card p-3.5 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-ink">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-brand-soft text-[11px] text-brand">
                !
              </span>
              <span>価格ライン到達アラート（{priceAlerts.length}件）</span>
            </div>
            <button
              type="button"
              onClick={() => setAlertsDismissed(true)}
              aria-label="アラートバーを一時非表示"
              className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-subtle hover:text-ink"
            >
              閉じる
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-2">
            {priceAlerts.map((alert) => {
              const badgeStyle =
                alert.kind === "target_reached"
                  ? "border-emerald-200 bg-gain-bg text-gain hover:brightness-95"
                  : alert.kind === "stop_breached"
                    ? "border-rose-200 bg-loss-bg text-loss hover:brightness-95"
                    : "border-amber-200 bg-amber-50 text-amber-800 hover:brightness-95";
              const label =
                alert.kind === "target_reached"
                  ? "目標株価到達"
                  : alert.kind === "stop_breached"
                    ? "見直しライン割れ"
                    : "目標買値到達";

              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => {
                    if (alert.kind === "watchlist_buy") {
                      setSectionTab("watchlist");
                    } else {
                      handleOpenSymbolDetail(alert.symbolKey);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-all ${badgeStyle}`}
                >
                  <span className="font-bold">{label}</span>
                  <span className="opacity-50">|</span>
                  {alert.symbol && (
                    <span className="font-mono font-bold">{alert.symbol}</span>
                  )}
                  <span className="max-w-[140px] truncate font-medium">
                    {alert.name}
                  </span>
                  <span className="tabular-nums text-[11px] opacity-90">
                    ({formatCurrency(alert.currentPrice, alert.currency)} / 設定{" "}
                    {formatCurrency(alert.thresholdPrice, alert.currency)})
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {sectionTab === "watchlist" ? (
        <WatchlistPanel
          onConvertToHolding={handleConvertWatchlistToHolding}
          onRefreshAllQuotes={() => void handleRefreshQuotes()}
          isUpdatingQuotes={isUpdatingQuotes}
          compareMode={compareMode}
          compareKeys={compareKeys}
          onToggleCompareMode={() => setCompareMode((prev) => !prev)}
          onToggleCompareKey={toggleCompareKey}
          onOpenCompare={() => setCompareModalOpen(true)}
        />
      ) : (
        <>
          {/* Portfolio Summary */}
          <section
            aria-label="ポートフォリオサマリー"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div className="rounded-xl border border-hairline bg-card p-5 shadow-2xs sm:col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
                <span>評価額合計（円換算）</span>
                <span className="tabular-nums">
                  1 USD = ¥{usdJpyRate.toFixed(2)}
                </span>
              </div>
              <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                {formatJpyMasked(portfolioTotals.totalValueJpy, privacyMode)}
              </div>
              {portfolioTotals.dayTrackedCount > 0 && (
                <div className="tabular-nums mt-1.5 space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-ink-muted">前日比</span>
                    <span
                      className={`font-semibold ${
                        portfolioTotals.totalDayPnlJpy >= 0
                          ? "text-gain"
                          : "text-loss"
                      }`}
                    >
                      {formatJpyMasked(
                        portfolioTotals.totalDayPnlJpy,
                        privacyMode,
                        true,
                      )}{" "}
                      ({formatPercent(portfolioTotals.totalDayPnlRatio)})
                    </span>
                    {lastQuotesUpdatedAt && (
                      <span className="text-[10px] text-ink-muted">
                        ・{formatDateTimeJP(lastQuotesUpdatedAt)}
                      </span>
                    )}
                  </div>
                  {portfolioTotals.hasAnyFxDayChange && (
                    <div className="text-[11px] text-ink-muted">
                      うち株価{" "}
                      <span
                        className={
                          portfolioTotals.totalPriceDayPnlJpy >= 0
                            ? "text-gain"
                            : "text-loss"
                        }
                      >
                        {formatJpyMasked(
                          portfolioTotals.totalPriceDayPnlJpy,
                          privacyMode,
                          true,
                        )}
                      </span>{" "}
                      / 為替{" "}
                      <span
                        className={
                          portfolioTotals.totalFxDayPnlJpy >= 0
                            ? "text-gain"
                            : "text-loss"
                        }
                      >
                        {formatJpyMasked(
                          portfolioTotals.totalFxDayPnlJpy,
                          privacyMode,
                          true,
                        )}
                      </span>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4">
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="bg-brand transition-all"
                    style={{ width: `${portfolioTotals.jpRatio * 100}%` }}
                    title="日本株"
                  />
                  <div
                    className="bg-sky-500 transition-all"
                    style={{ width: `${portfolioTotals.usRatio * 100}%` }}
                    title="米国株"
                  />
                  <div
                    className="bg-teal-600 transition-all"
                    style={{ width: `${portfolioTotals.fundRatio * 100}%` }}
                    title="投資信託"
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                  {portfolioTotals.jpCount > 0 && (
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-brand" />
                      日本株{" "}
                      <strong className="tabular-nums font-semibold text-ink">
                        {(portfolioTotals.jpRatio * 100).toFixed(1)}%
                      </strong>
                    </span>
                  )}
                  {portfolioTotals.usCount > 0 && (
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-sky-500" />
                      米国株{" "}
                      <strong className="tabular-nums font-semibold text-ink">
                        {(portfolioTotals.usRatio * 100).toFixed(1)}%
                      </strong>
                    </span>
                  )}
                  {portfolioTotals.fundCount > 0 && (
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-teal-600" />
                      投資信託{" "}
                      <strong className="tabular-nums font-semibold text-ink">
                        {(portfolioTotals.fundRatio * 100).toFixed(1)}%
                      </strong>
                    </span>
                  )}
                  {holdings.length === 0 && (
                    <span className="text-ink-muted">保有データなし</span>
                  )}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
              <div className="text-xs font-medium text-ink-muted">
                評価損益合計（円換算）
              </div>
              <div
                className={`tabular-nums mt-2 text-2xl font-bold tracking-tight ${
                  isTotalPositive ? "text-gain" : "text-loss"
                }`}
              >
                {formatJpyMasked(
                  portfolioTotals.totalPnlJpy,
                  privacyMode,
                  true,
                )}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={`tabular-nums inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
                    isTotalPositive
                      ? "bg-gain-bg text-gain"
                      : "bg-loss-bg text-loss"
                  }`}
                >
                  {formatPercent(portfolioTotals.totalPnlRatio)}
                </span>
                <span className="text-xs text-ink-muted">取得総額比</span>
              </div>
              {portfolioTotals.hasAnyFxBreakdown && (
                <div className="tabular-nums mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-hairline pt-2 text-[11px] text-ink-secondary">
                  <span>
                    株価損益{" "}
                    <strong
                      className={
                        portfolioTotals.totalPricePnlJpy >= 0
                          ? "text-gain"
                          : "text-loss"
                      }
                    >
                      {formatJpyMasked(
                        portfolioTotals.totalPricePnlJpy,
                        privacyMode,
                        true,
                      )}
                    </strong>
                  </span>
                  <span>
                    為替損益{" "}
                    <strong
                      className={
                        portfolioTotals.totalFxPnlJpy >= 0
                          ? "text-gain"
                          : "text-loss"
                      }
                    >
                      {formatJpyMasked(
                        portfolioTotals.totalFxPnlJpy,
                        privacyMode,
                        true,
                      )}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-hairline bg-card p-5 shadow-2xs">
              <div className="text-xs font-medium text-ink-muted">
                取得総額・保有内訳
              </div>
              <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink">
                {formatJpyMasked(portfolioTotals.totalCostJpy, privacyMode)}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
                <span className="tabular-nums font-medium text-ink">
                  {groupMode === "symbol"
                    ? `全 ${portfolioTotals.uniqueSymbolCount} 銘柄（${holdings.length}口座）`
                    : `全 ${holdings.length} ポジション`}
                </span>
                <span className="tabular-nums text-ink-muted">
                  日本株 {portfolioTotals.jpCount} / 米国株{" "}
                  {portfolioTotals.usCount} / 投信 {portfolioTotals.fundCount}
                </span>
              </div>
            </div>
          </section>

          {/* Portfolio Analytics (Total Return + Allocation Donut / Heatmap) */}
          <PortfolioAnalytics
            holdings={holdings}
            trades={trades}
            dividends={dividends}
            dividendForecasts={dividendForecasts}
            usdJpyRate={usdJpyRate}
            usdJpyPrevClose={usdJpyPrevClose}
            derivedFxMap={derivedFxMap}
            totalCostJpy={portfolioTotals.totalCostJpy}
            totalValueJpy={portfolioTotals.totalValueJpy}
            totalPnlJpy={portfolioTotals.totalPnlJpy}
            privacyMode={privacyMode}
            unclassifiedSectorCount={unclassifiedSectorCount}
            onAutoFillSectors={() => void handleAutoFillSectors()}
            isAutoFillingSectors={isAutoFillingSectors}
            onSelectSymbol={handleOpenSymbolDetail}
          />

      {/* Filter & Search Bar */}
      <section
        aria-label="絞り込み条件"
        className="rounded-xl border border-hairline bg-card p-3.5 shadow-2xs sm:p-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {/* Group mode toggle */}
            <div
              role="group"
              aria-label="表示単位切替"
              className="inline-flex rounded-lg bg-subtle p-1"
            >
              <button
                type="button"
                id="holdings-group-account"
                onClick={() => {
                  setGroupMode("account");
                  setSelectedRowKey(null);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  groupMode === "account"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                口座別
              </button>
              <button
                type="button"
                id="holdings-group-symbol"
                onClick={() => {
                  setGroupMode("symbol");
                  setSelectedRowKey(null);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  groupMode === "symbol"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                銘柄合算
              </button>
            </div>

            {/* Market segmented control */}
            <div
              role="group"
              aria-label="資産区分フィルタ"
              className="inline-flex rounded-lg bg-subtle p-1"
            >
              {(["ALL", "JP", "US", "FUND"] as const).map((m) => (
                <button
                  key={m}
                  id={`filter-market-${m.toLowerCase()}`}
                  type="button"
                  onClick={() => setMarketFilter(m)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${
                    marketFilter === m
                      ? "bg-card text-ink shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {m === "ALL" ? "すべて" : MARKET_LABELS[m]}
                </button>
              ))}
            </div>

            {/* Account select */}
            <select
              id="filter-account"
              aria-label="口座区分"
              value={accountFilter}
              onChange={(e) =>
                setAccountFilter(e.target.value as "ALL" | AccountType)
              }
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての口座</option>
              <option value="SPECIFIC">特定口座</option>
              <option value="NISA_GROWTH">NISA（成長投資枠）</option>
              <option value="NISA_TSUMITATE">NISA（つみたて）</option>
              <option value="NISA_LEGACY">旧NISA・旧つみたてNISA</option>
              <option value="GENERAL">一般口座</option>
            </select>

            {/* Sort select + asc/desc toggle */}
            <div className="inline-flex items-center gap-1">
              <select
                id="sort-holdings"
                aria-label="並び替え項目"
                value={sortField}
                onChange={(e) =>
                  handleSortFieldChange(e.target.value as SortField)
                }
                className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
              >
                <option value="value">評価額順</option>
                <option value="pnl">評価損益順</option>
                <option value="pnl_rate">損益率順</option>
                <option value="day_change">前日比順</option>
                <option value="dividend_yield">予想配当利回り順</option>
                <option value="total_yield">総合利回り順（配当＋優待）</option>
                <option value="weight">構成比順</option>
                <option value="symbol">銘柄コード順</option>
              </select>
              <button
                type="button"
                id="sort-holdings-dir"
                onClick={() =>
                  setSortDir((prev) => (prev === "desc" ? "asc" : "desc"))
                }
                title={
                  sortDir === "desc"
                    ? "降順（クリックで昇順に切替）"
                    : "昇順（クリックで降順に切替）"
                }
                aria-label={
                  sortDir === "desc"
                    ? "現在降順・昇順に切り替え"
                    : "現在昇順・降順に切り替え"
                }
                className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
              >
                <span>{sortDir === "desc" ? "↓" : "↑"}</span>
                <span className="hidden sm:inline">
                  {sortDir === "desc" ? "降順" : "昇順"}
                </span>
              </button>
            </div>

            <YieldDisplayToggle
              value={yieldDisplayMode}
              onChange={handleYieldDisplayModeChange}
              idPrefix="holdings"
            />

            <button
              type="button"
              id="holdings-toggle-compare"
              aria-pressed={compareMode}
              onClick={() => setCompareMode((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                compareMode
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-hairline bg-card text-ink-secondary hover:bg-subtle hover:text-ink"
              }`}
            >
              <span>{compareMode ? "比較選択中" : "銘柄比較"}</span>
              {compareKeys.length > 0 && (
                <span className="tabular-nums rounded-full bg-brand px-1.5 py-0.25 text-[10px] font-bold text-white">
                  {compareKeys.length}
                </span>
              )}
            </button>
            {compareMode && (
              <button
                type="button"
                id="holdings-open-compare-toolbar"
                onClick={() => setCompareModalOpen(true)}
                className="rounded-lg bg-brand px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                比較画面を開く
              </button>
            )}
          </div>

          <div className="relative w-full lg:w-60">
            <input
              id="search-holdings"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="コード・銘柄名で検索..."
              className="w-full rounded-lg border border-hairline bg-canvas/60 py-1.5 pr-3 pl-8 text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none"
            />
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </div>
        </div>
      </section>

      {/* Holdings List */}
      {holdings.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-card px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">
            保有銘柄データがまだ登録されていません
          </p>
          <p className="mt-1.5 text-xs text-ink-secondary">
            SBI証券からダウンロードした保有証券CSV（SaveFile_*.csv）を読み込むか、手動で保有銘柄を登録できます。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={openCreateHoldingModal}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-card px-4 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
            >
              ＋ 手動で保有を追加
            </button>
            <Link
              href="/import"
              className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              CSVインポート画面へ進む →
            </Link>
          </div>
        </div>
      ) : displayRows.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card px-6 py-12 text-center">
          <p className="text-sm font-medium text-ink">
            条件に一致する保有銘柄がありません。
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            絞り込み条件を変更するか、SBI証券の保有CSVをインポートしてください。
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline bg-subtle/60 text-xs font-semibold text-ink-secondary">
                    <th className="px-4 py-3">銘柄 / ファンド</th>
                    <th className="px-4 py-3 text-right">保有数量</th>
                    <th className="px-4 py-3 text-right">平均取得単価</th>
                    <th className="px-4 py-3 text-right">現在値 / 前日比</th>
                    <th className="px-4 py-3 text-right">評価額（円換算）</th>
                    <th className="px-4 py-3 text-right">評価損益</th>
                    <th className="px-4 py-3 text-right">
                      構成比 /{" "}
                      {yieldDisplayMode === "total" ? "利回り" : "配当利回り"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {displayRows.map((row) => {
                    const holding = row.primaryHolding;
                    const rowSymKey = getDividendSymbolKey(holding);
                    const isCompared = compareKeys.includes(rowSymKey);
                    const positive = row.pnlJpy >= 0;
                    const isFund = holding.market === "FUND";
                    const hasNote = Boolean(symbolNotes[rowSymKey]);
                    const yieldDisplay = resolveHoldingYieldDisplay({
                      mode: yieldDisplayMode,
                      dividendYieldNet: row.dividendYieldNet,
                      totalYieldNet: row.totalYieldNet,
                      annualBenefitJpy: row.annualBenefitJpy,
                    });
                    return (
                      <tr
                        key={row.rowKey}
                        onClick={() =>
                          compareMode
                            ? toggleCompareKey(rowSymKey)
                            : setSelectedRowKey(row.rowKey)
                        }
                        className={`cursor-pointer transition-colors ${
                          isCompared
                            ? "bg-brand-soft/60 ring-1 ring-inset ring-brand/40"
                            : "hover:bg-brand-soft/45"
                        }`}
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {compareMode && (
                              <span
                                className={`inline-flex h-4 w-4 items-center justify-center rounded border text-[10px] font-bold ${
                                  isCompared
                                    ? "border-brand bg-brand text-white"
                                    : "border-border-strong bg-card text-transparent"
                                }`}
                                aria-hidden="true"
                              >
                                ✓
                              </span>
                            )}
                            {!isFund && (
                              <span className="font-mono text-xs font-semibold text-brand">
                                {holding.symbol}
                              </span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                isFund
                                  ? "bg-teal-50 text-teal-800"
                                  : "bg-subtle text-ink-secondary"
                              }`}
                            >
                              {MARKET_LABELS[holding.market]}
                            </span>
                            {row.accountTypes.map((acc) => (
                              <span
                                key={acc}
                                className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand"
                              >
                                {ACCOUNT_LABELS[acc]}
                              </span>
                            ))}
                            {row.isAggregated && (
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
                                {row.constituents.length}口座合算
                              </span>
                            )}
                            {hasNote && (
                              <span
                                title="投資ノートあり"
                                className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                              >
                                ノート
                              </span>
                            )}
                            {row.annualBenefitJpy > 0 && (
                              <span
                                title="株主優待登録あり"
                                className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                              >
                                優待
                              </span>
                            )}
                          </div>
                          <div className="mt-1 font-medium text-ink">
                            {holding.name}
                          </div>
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
                          {formatQuantity(row.quantity, holding.market)}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right text-ink-secondary">
                          {formatCurrency(row.avgCost, holding.currency)}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="font-medium text-ink">
                            {formatCurrency(row.currentPrice, holding.currency)}
                          </div>
                          {row.dayChangeRatio !== null && (
                            <div
                              className={`text-[11px] font-semibold ${
                                row.dayChangeRatio >= 0
                                  ? "text-gain"
                                  : "text-loss"
                              }`}
                            >
                              {formatPercent(row.dayChangeRatio)}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="font-semibold text-ink">
                            {formatJpyMasked(row.marketValueJpy, privacyMode)}
                          </div>
                          {holding.currency === "USD" && (
                            <div className="text-xs text-ink-muted">
                              {formatCurrencyMasked(
                                row.marketValueNative,
                                "USD",
                                privacyMode,
                              )}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div
                            className={`font-semibold ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatJpyMasked(row.pnlJpy, privacyMode, true)}
                          </div>
                          <div
                            className={`text-xs font-medium ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatPercent(row.pnlRatio)}
                          </div>
                          {row.hasFxBreakdown && (
                            <div className="mt-0.5 text-[10px] text-ink-muted">
                              株{" "}
                              {formatJpyMasked(
                                row.pricePnlJpy,
                                privacyMode,
                                true,
                              )}{" "}
                              / 為替{" "}
                              {formatJpyMasked(row.fxPnlJpy, privacyMode, true)}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums px-4 py-3.5 text-right">
                          <div className="text-xs font-medium text-ink-secondary">
                            {(row.weight * 100).toFixed(1)}%
                          </div>
                          <div className="mt-1 ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-subtle">
                            <div
                              className={`h-full rounded-full ${
                                isFund ? "bg-teal-600/80" : "bg-brand/75"
                              }`}
                              style={{
                                width: `${Math.min(100, row.weight * 100)}%`,
                              }}
                            />
                          </div>
                          {yieldDisplay && (
                            <div
                              title={
                                yieldDisplay.isTotalWithBenefit
                                  ? row.dividendYieldNet > 0
                                    ? `配当 ${formatPercent(row.dividendYieldNet, false)} ＋ 優待`
                                    : "株主優待利回り"
                                  : undefined
                              }
                              className="mt-1 text-[10px] font-semibold text-gain"
                            >
                              {yieldDisplay.tableLabel}{" "}
                              {formatPercent(yieldDisplay.value, false)}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="space-y-2.5 lg:hidden">
            {displayRows.map((row) => {
              const holding = row.primaryHolding;
              const rowSymKey = getDividendSymbolKey(holding);
              const isCompared = compareKeys.includes(rowSymKey);
              const positive = row.pnlJpy >= 0;
              const isFund = holding.market === "FUND";
              const hasNote = Boolean(symbolNotes[rowSymKey]);
              const yieldDisplay = resolveHoldingYieldDisplay({
                mode: yieldDisplayMode,
                dividendYieldNet: row.dividendYieldNet,
                totalYieldNet: row.totalYieldNet,
                annualBenefitJpy: row.annualBenefitJpy,
              });
              return (
                <button
                  key={row.rowKey}
                  type="button"
                  onClick={() =>
                    compareMode
                      ? toggleCompareKey(rowSymKey)
                      : setSelectedRowKey(row.rowKey)
                  }
                  className={`block w-full rounded-xl border p-4 text-left shadow-2xs transition-colors active:bg-subtle/60 ${
                    isCompared
                      ? "border-brand bg-brand-soft/40 ring-1 ring-brand/40"
                      : "border-hairline bg-card"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <StockIdentityBadges
                        symbol={holding.symbol}
                        market={holding.market}
                        sector={holding.sector}
                        size="card"
                      >
                        {compareMode && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              isCompared
                                ? "bg-brand text-white"
                                : "border border-border-strong bg-card text-ink-muted"
                            }`}
                          >
                            {isCompared ? "選択中" : "比較選択"}
                          </span>
                        )}
                        {row.accountTypes.map((acc) => (
                          <span
                            key={acc}
                            className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand"
                          >
                            {ACCOUNT_LABELS[acc]}
                          </span>
                        ))}
                        {yieldDisplay && (
                          <span
                            className={`tabular-nums rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              yieldDisplay.isTotalWithBenefit
                                ? "border border-amber-200 bg-amber-50 text-amber-800"
                                : "bg-gain-bg text-gain"
                            }`}
                          >
                            {yieldDisplay.cardLabel}{" "}
                            {formatPercent(yieldDisplay.value, false)}
                          </span>
                        )}
                        {yieldDisplayMode === "dividend" &&
                          row.annualBenefitJpy > 0 && (
                            <span
                              title="株主優待登録あり"
                              className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                            >
                              優待
                            </span>
                          )}
                        {hasNote && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            ノート
                          </span>
                        )}
                      </StockIdentityBadges>
                      <div className="mt-1 line-clamp-2 text-sm font-bold text-ink">
                        {holding.name}
                      </div>
                    </div>

                    <div className="tabular-nums shrink-0 text-right">
                      <div className="text-sm font-bold text-ink">
                        {formatJpyMasked(row.marketValueJpy, privacyMode)}
                      </div>
                      <div
                        className={`mt-0.5 text-xs font-semibold ${
                          positive ? "text-gain" : "text-loss"
                        }`}
                      >
                        {formatJpyMasked(row.pnlJpy, privacyMode, true)} (
                        {formatPercent(row.pnlRatio)})
                      </div>
                    </div>
                  </div>

                  {row.hasFxBreakdown && (
                    <div className="tabular-nums mt-2 flex items-center justify-end gap-2.5 text-[10px] text-ink-muted">
                      <span>
                        株 {formatJpyMasked(row.pricePnlJpy, privacyMode, true)}
                      </span>
                      <span>
                        為替 {formatJpyMasked(row.fxPnlJpy, privacyMode, true)}
                      </span>
                    </div>
                  )}

                  <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 p-2.5 text-xs">
                    <div>
                      <div className="text-[10px] text-ink-muted">
                        {isFund ? "保有口数" : "保有株数"}
                      </div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {formatQuantity(row.quantity, holding.market)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-ink-muted">取得単価</div>
                      <div className="mt-0.5 font-semibold text-ink-secondary">
                        {formatCurrency(row.avgCost, holding.currency)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-ink-muted">
                        {isFund ? "基準価額" : "現在値"}
                      </div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {formatCurrency(row.currentPrice, holding.currency)}
                      </div>
                      {row.dayChangeRatio !== null && (
                        <div
                          className={`text-[10px] font-semibold ${
                            row.dayChangeRatio >= 0 ? "text-gain" : "text-loss"
                          }`}
                        >
                          前日比 {formatPercent(row.dayChangeRatio)}
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Holding Detail Drawer */}
      {selectedRow && (() => {
        const selectedSymKey = getDividendSymbolKey(selectedRow.primaryHolding);
        const currentNote = symbolNotes[selectedSymKey];

        return (
          <div
            className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="holding-detail-title"
            onClick={closeDetail}
          >
            {/* Separate backdrop sibling so scrolling/SVG repaints inside the modal never invalidate a backdrop-filter ancestor */}
            <div
              ref={detailBackdropRef}
              aria-hidden="true"
              className="fixed inset-0 bg-ink/40"
            />
            <div
              ref={detailScrollRef}
              className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-0 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-2xl sm:px-6 sm:pt-0 sm:pb-6"
              onClick={(e) => e.stopPropagation()}
            >
              <PullToCloseHandle
                pullState={detailPullState}
                progressRef={detailPullProgressRef}
              />
              <StockDetailHeader
                titleId="holding-detail-title"
                symbol={selectedRow.primaryHolding.symbol}
                name={selectedRow.primaryHolding.name}
                market={selectedRow.primaryHolding.market}
                sector={selectedRow.primaryHolding.sector}
                closeButtonId="close-holding-detail"
                onClose={closeDetail}
                badges={
                  <>
                    {selectedRow.accountTypes.map((acc) => (
                      <span
                        key={acc}
                        className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand"
                      >
                        {ACCOUNT_LABELS[acc]}
                      </span>
                    ))}
                    {selectedRow.isAggregated && (
                      <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] font-semibold text-ink-secondary">
                        {selectedRow.constituents.length}口座合算
                      </span>
                    )}
                  </>
                }
                actions={
                  !selectedRow.isAggregated ? (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          openEditHoldingModal(selectedRow.primaryHolding)
                        }
                        className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                      >
                        編集
                      </button>
                      {confirmDeleteId === selectedRow.primaryHolding.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              handleDeleteHolding(selectedRow.primaryHolding.id)
                            }
                            className="rounded-lg bg-loss px-2.5 py-1.5 text-xs font-semibold text-white"
                          >
                            削除確定
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg px-2 py-1.5 text-xs text-ink-muted hover:bg-subtle"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteId(selectedRow.primaryHolding.id)
                          }
                          className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-loss transition-colors hover:bg-loss-bg"
                        >
                          削除
                        </button>
                      )}
                    </>
                  ) : null
                }
              />

              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-subtle/70 p-4">
                <div>
                  <div className="text-xs text-ink-muted">評価額（円換算）</div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                    {formatJpyMasked(selectedRow.marketValueJpy, privacyMode)}
                  </div>
                  {selectedRow.primaryHolding.currency === "USD" && (
                    <div className="tabular-nums text-xs text-ink-secondary">
                      {formatCurrencyMasked(
                        selectedRow.marketValueNative,
                        "USD",
                        privacyMode,
                      )}
                    </div>
                  )}
                  {selectedRow.dayPnlJpy !== null &&
                    selectedRow.dayChangeRatio !== null && (
                      <div
                        className={`tabular-nums mt-1 text-[11px] font-semibold ${
                          selectedRow.dayPnlJpy >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
                        前日比{" "}
                        {formatJpyMasked(
                          selectedRow.dayPnlJpy,
                          privacyMode,
                          true,
                        )}{" "}
                        ({formatPercent(selectedRow.dayChangeRatio)})
                      </div>
                    )}
                </div>
                <div className="text-right">
                  <div className="text-xs text-ink-muted">評価損益</div>
                  <div
                    className={`tabular-nums mt-1 text-lg font-bold ${
                      selectedRow.pnlJpy >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {formatJpyMasked(selectedRow.pnlJpy, privacyMode, true)}
                  </div>
                  <div
                    className={`tabular-nums text-xs font-semibold ${
                      selectedRow.pnlJpy >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {formatPercent(selectedRow.pnlRatio)}
                  </div>
                </div>
              </div>

              <ExternalStockLinks
                market={selectedRow.primaryHolding.market}
                symbol={selectedRow.primaryHolding.symbol}
                name={selectedRow.primaryHolding.name}
              />

              {/* USD Stock Price vs FX PnL Breakdown */}
              {selectedRow.primaryHolding.currency === "USD" && (
                <div className="mt-3 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-ink-secondary">
                      米国株 損益内訳（株価要因 / 為替要因）
                    </div>
                    {!selectedRow.isAggregated && (
                      <div className="flex items-center gap-2">
                        {editingAcqFxId === selectedRow.primaryHolding.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleSaveAcqFx(selectedRow.primaryHolding.id);
                            }}
                            className="flex items-center gap-1"
                          >
                            <span className="text-[11px] text-ink-muted">
                              取得為替 ¥
                            </span>
                            <input
                              type="number"
                              step="0.1"
                              min="50"
                              max="500"
                              value={acqFxDraft}
                              onChange={(e) => setAcqFxDraft(e.target.value)}
                              placeholder={usdJpyRate.toFixed(1)}
                              autoFocus
                              className="tabular-nums w-20 rounded border border-brand bg-card px-1.5 py-0.5 text-right text-xs font-semibold text-ink focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="rounded bg-brand px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-hover"
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAcqFxId(null)}
                              className="rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-subtle"
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setAcqFxDraft(
                                selectedRow.effectiveAvgFxRate
                                  ? selectedRow.effectiveAvgFxRate.toFixed(2)
                                  : usdJpyRate.toFixed(2),
                              );
                              setEditingAcqFxId(selectedRow.primaryHolding.id);
                            }}
                            className="text-[11px] font-semibold text-brand hover:underline"
                          >
                            {selectedRow.hasFxBreakdown
                              ? "取得為替を編集"
                              : "取得為替を設定"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {selectedRow.hasFxBreakdown ? (
                    <div className="tabular-nums mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      <div className="rounded-lg bg-card p-2.5">
                        <div className="text-[11px] text-ink-muted">
                          株価損益（現地基準）
                        </div>
                        <div
                          className={`mt-0.5 font-bold ${
                            selectedRow.pricePnlJpy >= 0
                              ? "text-gain"
                              : "text-loss"
                          }`}
                        >
                          {formatJpyMasked(
                            selectedRow.pricePnlJpy,
                            privacyMode,
                            true,
                          )}
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          {formatCurrencyMasked(
                            selectedRow.marketValueNative -
                              selectedRow.costNative,
                            "USD",
                            privacyMode,
                            true,
                          )}
                        </div>
                      </div>
                      <div className="rounded-lg bg-card p-2.5">
                        <div className="text-[11px] text-ink-muted">
                          為替損益
                        </div>
                        <div
                          className={`mt-0.5 font-bold ${
                            selectedRow.fxPnlJpy >= 0
                              ? "text-gain"
                              : "text-loss"
                          }`}
                        >
                          {formatJpyMasked(
                            selectedRow.fxPnlJpy,
                            privacyMode,
                            true,
                          )}
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          ¥{selectedRow.effectiveAvgFxRate?.toFixed(2)} → ¥
                          {usdJpyRate.toFixed(2)}
                        </div>
                      </div>
                      <div className="col-span-2 rounded-lg bg-card p-2.5 sm:col-span-1">
                        <div className="text-[11px] text-ink-muted">
                          取得時参考レート
                        </div>
                        <div className="mt-0.5 font-bold text-ink">
                          ¥{selectedRow.effectiveAvgFxRate?.toFixed(2)}
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          {selectedRow.fxSource === "manual"
                            ? "手動設定"
                            : selectedRow.fxSource === "trades"
                              ? "約定履歴より自動算出"
                              : "口座加重平均"}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-ink-muted">
                      取得時の為替レートが未登録のため、現在の参考為替（¥
                      {usdJpyRate.toFixed(2)}
                      ）で取得額を換算しています。米国株の約定履歴CSVを取り込むか「取得為替を設定」から入力すると、株価損益と為替損益を分離表示できます。
                    </p>
                  )}
                </div>
              )}

              {/* Account Breakdown when Aggregated */}
              {selectedRow.isAggregated && (
                <div className="mt-4 rounded-xl border border-hairline bg-canvas/50 p-3.5 text-xs">
                  <div className="font-semibold text-ink-secondary">
                    口座別内訳（{selectedRow.constituents.length}口座）
                  </div>
                  <ul className="mt-2 divide-y divide-hairline">
                    {selectedRow.constituents.map((c) => (
                      <li
                        key={c.holding.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div>
                          <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                            {ACCOUNT_LABELS[c.holding.accountType]}
                          </span>
                          <span className="tabular-nums ml-2 font-medium text-ink">
                            {formatQuantity(c.holding.quantity, c.holding.market)}
                          </span>
                          <span className="tabular-nums ml-1.5 text-ink-muted">
                            (取得{" "}
                            {formatCurrency(
                              c.holding.avgCost,
                              c.holding.currency,
                            )}
                            )
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="tabular-nums text-right">
                            <div className="font-semibold text-ink">
                              {formatJpyMasked(c.marketValueJpy, privacyMode)}
                            </div>
                            <div
                              className={`text-[11px] font-medium ${
                                c.pnlJpy >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
                              {formatJpyMasked(c.pnlJpy, privacyMode, true)} (
                              {formatPercent(c.pnlRatio)})
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openEditHoldingModal(c.holding)}
                            className="rounded border border-hairline px-2 py-1 text-[11px] font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
                          >
                            編集
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <SymbolNoteSection
                key={selectedSymKey}
                symbolKey={selectedSymKey}
                currency={selectedRow.primaryHolding.currency}
                currentPrice={selectedRow.currentPrice}
                note={currentNote}
                onSave={upsertSymbolNote}
              />

              {/* Embedded Price Trend & Trade Timing Chart */}
              <div className="mt-5 border-t border-hairline pt-4">
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-ink-secondary">
                    価格推移・売買タイミング
                  </h3>
                  <Link
                    href={`/charts?symbol=${encodeURIComponent(selectedSymKey)}`}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    大きいチャートで見る →
                  </Link>
                </div>
                <StockPriceChart
                  key={selectedRow.rowKey}
                  symbol={selectedRow.primaryHolding.symbol}
                  name={selectedRow.primaryHolding.name}
                  market={selectedRow.primaryHolding.market}
                  currency={selectedRow.primaryHolding.currency}
                  currentPrice={selectedRow.currentPrice}
                  avgCost={selectedRow.avgCost}
                  targetPrice={currentNote?.targetPrice}
                  stopPrice={currentNote?.stopPrice}
                  targetBuyPrice={
                    watchlist.find(
                      (w) => getDividendSymbolKey(w) === selectedSymKey,
                    )?.targetBuyPrice
                  }
                  updatedAt={selectedRow.primaryHolding.updatedAt}
                  trades={selectedAllTrades}
                  dataMode={dataMode}
                  compact
                />
              </div>

              {/* Dividend Summary Section */}
              {selectedDividendInfo && (
                <div className="mt-5 border-t border-hairline pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-ink-secondary">
                      配当情報
                    </h3>
                    <Link
                      href="/dividends"
                      className="text-xs font-semibold text-brand hover:underline"
                    >
                      配当管理で編集・確認 →
                    </Link>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2.5 rounded-xl bg-subtle/60 p-3 text-xs">
                    <div>
                      <div className="text-[11px] text-ink-muted">
                        年間予想（税引後）
                      </div>
                      <div
                        className={`tabular-nums mt-0.5 font-bold ${
                          selectedDividendInfo.hasEstimate
                            ? "text-gain"
                            : "text-ink-secondary"
                        }`}
                      >
                        {selectedDividendInfo.hasEstimate
                          ? formatJpyMasked(
                              selectedDividendInfo.annualNetJpy,
                              privacyMode,
                            )
                          : selectedDividendInfo.forecast?.noDividend
                            ? "無配"
                            : "未設定"}
                      </div>
                      {selectedDividendInfo.forecast &&
                        (selectedDividendInfo.forecast.noDividend ? (
                          <div className="mt-0.5 text-[10px] text-ink-muted">
                            直近1年実績なし（自動確認）
                          </div>
                        ) : (
                          <div className="mt-0.5 text-[10px] text-ink-muted">
                            支払月:{" "}
                            {formatPaymentMonths(
                              selectedDividendInfo.forecast.paymentMonths,
                            )}
                          </div>
                        ))}
                    </div>
                    <div>
                      <div className="text-[11px] text-ink-muted">
                        取得利回り (YOC)
                      </div>
                      <div className="tabular-nums mt-0.5 font-bold text-ink">
                        {selectedDividendInfo.hasEstimate
                          ? formatPercent(
                              selectedDividendInfo.yieldOnCostNet,
                              false,
                            )
                          : "—"}
                      </div>
                      {selectedDividendInfo.hasEstimate && (
                        <div className="tabular-nums mt-0.5 text-[10px] text-ink-muted">
                          時価{" "}
                          {formatPercent(
                            selectedDividendInfo.yieldOnMarketNet,
                            false,
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-ink-muted">
                        受取累計（実績）
                      </div>
                      <div className="tabular-nums mt-0.5 font-bold text-ink">
                        {selectedDividendInfo.receivedJpy > 0
                          ? formatJpyMasked(
                              selectedDividendInfo.receivedJpy,
                              privacyMode,
                            )
                          : "—"}
                      </div>
                    </div>
                  </div>
                  <DividendSafetySection
                    key={selectedSymKey}
                    symbol={selectedRow.primaryHolding.symbol}
                    market={selectedRow.primaryHolding.market}
                  />
                </div>
              )}

              {selectedRow.primaryHolding.market === "JP" && (
                <YutaiSection
                  symbolKey={selectedSymKey}
                  symbol={selectedRow.primaryHolding.symbol}
                  holdingQuantity={selectedRow.quantity}
                  benefit={shareholderBenefits[selectedSymKey]}
                  marketValueJpy={selectedRow.marketValueJpy}
                  costJpy={selectedRow.costJpy}
                  annualDividendNetJpy={selectedDividendInfo?.annualNetJpy ?? 0}
                  privacyMode={privacyMode}
                  onSave={upsertShareholderBenefit}
                  onDelete={deleteShareholderBenefit}
                />
              )}

              <BuySimulatorSection
                key={`sim-${selectedRow.rowKey}`}
                mode="add"
                symbolKey={selectedSymKey}
                market={selectedRow.primaryHolding.market}
                currency={selectedRow.primaryHolding.currency}
                priceUnit={selectedRow.primaryHolding.priceUnit}
                sector={selectedRow.primaryHolding.sector}
                defaultAccountType={selectedRow.primaryHolding.accountType}
                currentQuantity={selectedRow.quantity}
                currentAvgCost={selectedRow.avgCost}
                currentAvgFxRate={selectedRow.effectiveAvgFxRate}
                currentPrice={selectedRow.currentPrice}
                targetBuyPrice={
                  watchlist.find(
                    (w) => getDividendSymbolKey(w) === selectedSymKey,
                  )?.targetBuyPrice
                }
                annualDividendPerShare={
                  selectedDividendInfo?.forecast &&
                  !selectedDividendInfo.forecast.noDividend
                    ? selectedDividendInfo.forecast.annualDividendPerShare
                    : 0
                }
                benefit={shareholderBenefits[selectedSymKey]}
                privacyMode={privacyMode}
              />

              <dl className="tabular-nums mt-4 divide-y divide-hairline text-sm">
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">
                    {selectedRow.primaryHolding.market === "FUND"
                      ? "保有口数"
                      : "保有株数"}
                  </dt>
                  <dd className="font-medium text-ink">
                    {formatQuantity(
                      selectedRow.quantity,
                      selectedRow.primaryHolding.market,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">
                    {selectedRow.primaryHolding.market === "FUND" &&
                    (selectedRow.primaryHolding.priceUnit ?? 10000) === 10000
                      ? "平均取得単価（1万口）"
                      : "平均取得単価"}
                  </dt>
                  <dd className="font-medium text-ink">
                    {formatCurrency(
                      selectedRow.avgCost,
                      selectedRow.primaryHolding.currency,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">
                    {selectedRow.primaryHolding.market === "FUND"
                      ? "基準価額（参考）"
                      : "現在値（参考）"}
                  </dt>
                  <dd className="font-medium text-ink">
                    {formatCurrency(
                      selectedRow.currentPrice,
                      selectedRow.primaryHolding.currency,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">取得総額（円換算）</dt>
                  <dd className="font-medium text-ink">
                    {formatJpyMasked(selectedRow.costJpy, privacyMode)}
                  </dd>
                </div>
                {selectedRow.primaryHolding.dividendMethod && (
                  <div className="flex justify-between py-2.5">
                    <dt className="text-ink-muted">分配金受取方法</dt>
                    <dd className="font-medium text-ink">
                      {selectedRow.primaryHolding.dividendMethod}
                    </dd>
                  </div>
                )}
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">構成比</dt>
                  <dd className="font-medium text-ink">
                    {(selectedRow.weight * 100).toFixed(2)}%
                  </dd>
                </div>
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">最終更新日</dt>
                  <dd className="font-medium text-ink-secondary">
                    {formatDateJP(selectedRow.primaryHolding.updatedAt)}
                  </dd>
                </div>
              </dl>

              <StockRecentTradesSection
                symbol={selectedRow.primaryHolding.symbol}
                name={selectedRow.primaryHolding.name}
                market={selectedRow.primaryHolding.market}
                trades={selectedTrades}
                privacyMode={privacyMode}
                maxItems={5}
              />
            </div>
          </div>
        );
      })()}
        </>
      )}

      <HoldingFormModal
        open={holdingModalOpen}
        form={holdingForm}
        error={holdingFormError}
        usdJpyRate={usdJpyRate}
        onChange={setHoldingForm}
        onSubmit={handleSaveHoldingForm}
        onClose={closeHoldingModal}
      />

      {/* Floating Compare Bar */}
      {compareKeys.length > 0 && !compareModalOpen && (
        <div
          role="region"
          aria-label="銘柄比較バー"
          className="fixed inset-x-4 bottom-20 z-30 mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/40 bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur md:bottom-6"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            <span className="font-bold text-brand">
              比較選択 {compareKeys.length}/{MAX_COMPARE_ITEMS}
            </span>
            {compareKeys.map((k) => {
              const cand = compareCandidates.find((c) => c.symbolKey === k);
              return (
                <span
                  key={k}
                  className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-semibold text-ink"
                >
                  <span className="max-w-[90px] truncate">
                    {cand?.symbol || cand?.name || k}
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleCompareKey(k)}
                    aria-label={`${cand?.name ?? k}を比較から外す`}
                    className="text-ink-muted hover:text-ink"
                  >
                    ×
                  </button>
                </span>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setCompareKeys([])}
              className="rounded-lg px-2 py-1 text-xs font-medium text-ink-muted hover:bg-subtle hover:text-ink"
            >
              クリア
            </button>
            <button
              type="button"
              id="open-compare-modal"
              disabled={compareKeys.length < 2}
              onClick={() => setCompareModalOpen(true)}
              className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
            >
              比較を開く{compareKeys.length < 2 ? "（2銘柄〜）" : ""}
            </button>
          </div>
        </div>
      )}

      <StockCompareModal
        open={compareModalOpen}
        candidates={compareCandidates}
        selectedKeys={compareKeys}
        dataMode={dataMode}
        privacyMode={privacyMode}
        onAddKey={toggleCompareKey}
        onRemoveKey={toggleCompareKey}
        onClearKeys={() => setCompareKeys([])}
        onClose={closeCompareModal}
      />
    </div>
  );
}
