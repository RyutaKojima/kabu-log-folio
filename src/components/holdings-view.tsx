"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  formatCurrency,
  formatDateJP,
  formatJpy,
  formatPaymentMonths,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type { AccountType, Holding, Market } from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { StockPriceChart } from "./stock-price-chart";

type SortField =
  | "value"
  | "pnl_rate"
  | "pnl"
  | "dividend_yield"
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
  effectiveAvgFxRate?: number;
  fxSource?: "manual" | "trades";
  hasFxBreakdown: boolean;
  weight: number;
  annualDividendNetJpy: number;
  dividendYieldNet: number;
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
  effectiveAvgFxRate?: number;
  fxSource?: "manual" | "trades";
  hasFxBreakdown: boolean;
  weight: number;
  annualDividendNetJpy: number;
  dividendYieldNet: number;
  isAggregated: boolean;
}

export function HoldingsView() {
  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    usdJpyRate,
    dataMode,
    updateHoldingAvgFxRate,
  } = usePortfolio();

  const [groupMode, setGroupMode] = useState<GroupMode>("account");
  const [marketFilter, setMarketFilter] = useState<"ALL" | Market>("ALL");
  const [accountFilter, setAccountFilter] = useState<"ALL" | AccountType>(
    "ALL",
  );
  const [query, setQuery] = useState("");
  const [sortField, setSortField] = useState<SortField>("value");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [editingAcqFxId, setEditingAcqFxId] = useState<string | null>(null);
  const [acqFxDraft, setAcqFxDraft] = useState("");

  const closeDetail = useCallback(() => {
    setSelectedRowKey(null);
    setEditingAcqFxId(null);
  }, []);
  useBodyScrollLock(selectedRowKey !== null, closeDetail);

  const derivedFxMap = useMemo(() => deriveAcquisitionFxRates(trades), [trades]);

  const enrichedAll = useMemo<EnrichedHolding[]>(() => {
    const raw = holdings.map((holding) => {
      const acqFxInfo = getHoldingAcquisitionFxRate(holding, derivedFxMap);
      const valuation = evaluateHolding(
        holding,
        usdJpyRate,
        acqFxInfo?.rate,
      );
      const key = getDividendSymbolKey(holding);
      const forecast = dividendForecasts[key];
      const divEst =
        forecast && forecast.annualDividendPerShare > 0
          ? estimateHoldingDividend(
              holding,
              forecast.annualDividendPerShare,
              usdJpyRate,
            )
          : null;
      return {
        holding,
        ...valuation,
        fxSource: acqFxInfo?.source,
        annualDividendNetJpy: divEst?.annualNetJpy ?? 0,
        dividendYieldNet: divEst?.yieldOnMarketNet ?? 0,
      };
    });
    const grandTotal = raw.reduce((sum, item) => sum + item.marketValueJpy, 0);
    return raw.map((item) => ({
      ...item,
      weight: grandTotal > 0 ? item.marketValueJpy / grandTotal : 0,
    }));
  }, [holdings, derivedFxMap, usdJpyRate, dividendForecasts]);

  const portfolioTotals = useMemo(() => {
    let totalValueJpy = 0;
    let totalCostJpy = 0;
    let totalPricePnlJpy = 0;
    let totalFxPnlJpy = 0;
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
      hasAnyFxBreakdown,
      jpRatio,
      usRatio,
      fundRatio,
      jpCount,
      usCount,
      fundCount,
      uniqueSymbolCount: uniqueSymbols.size,
    };
  }, [enrichedAll]);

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
        effectiveAvgFxRate: item.effectiveAvgFxRate,
        fxSource: item.fxSource,
        hasFxBreakdown: item.hasFxBreakdown,
        weight: item.weight,
        annualDividendNetJpy: item.annualDividendNetJpy,
        dividendYieldNet: item.dividendYieldNet,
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
          effectiveAvgFxRate,
          fxSource: items.length === 1 ? items[0].fxSource : undefined,
          hasFxBreakdown,
          weight,
          annualDividendNetJpy,
          dividendYieldNet,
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
        case "dividend_yield":
          cmp = a.dividendYieldNet - b.dividendYieldNet;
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

  const handleSortFieldChange = (nextField: SortField) => {
    setSortField(nextField);
    setSortDir(nextField === "symbol" ? "asc" : "desc");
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

  const isTotalPositive = portfolioTotals.totalPnlJpy >= 0;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            保有銘柄一覧
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            日本株・米国株・投資信託の保有残高と評価損益を口座区分ごと・銘柄合算で確認できます。
          </p>
        </div>
        <Link
          id="holdings-go-import"
          href="/import"
          className="inline-flex items-center justify-center gap-2 self-start rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white shadow-2xs transition-colors hover:bg-brand-hover sm:self-auto"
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
          SBI CSVを取り込む
        </Link>
      </div>

      {/* Portfolio Summary */}
      <section
        aria-label="ポートフォリオサマリー"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        <div className="rounded-xl border border-hairline bg-card p-5 shadow-2xs sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
            <span>評価額合計（円換算）</span>
            <span className="tabular-nums">1 USD = ¥{usdJpyRate.toFixed(2)}</span>
          </div>
          <div className="tabular-nums mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            {formatJpy(portfolioTotals.totalValueJpy)}
          </div>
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
            {formatJpy(portfolioTotals.totalPnlJpy, true)}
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
                  {formatJpy(portfolioTotals.totalPricePnlJpy, true)}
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
                  {formatJpy(portfolioTotals.totalFxPnlJpy, true)}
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
            {formatJpy(portfolioTotals.totalCostJpy)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-secondary">
            <span className="tabular-nums font-medium text-ink">
              {groupMode === "symbol"
                ? `全 ${portfolioTotals.uniqueSymbolCount} 銘柄（${holdings.length}口座）`
                : `全 ${holdings.length} ポジション`}
            </span>
            <span className="tabular-nums text-ink-muted">
              日本株 {portfolioTotals.jpCount} / 米国株 {portfolioTotals.usCount} / 投信 {portfolioTotals.fundCount}
            </span>
          </div>
        </div>
      </section>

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
                <option value="dividend_yield">予想配当利回り順</option>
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
            SBI証券からダウンロードした保有証券CSV（SaveFile_*.csv）を読み込むと、ここに一覧表示されます。
          </p>
          <div className="mt-4 flex justify-center">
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
                    <th className="px-4 py-3 text-right">現在値 / 基準価額</th>
                    <th className="px-4 py-3 text-right">評価額（円換算）</th>
                    <th className="px-4 py-3 text-right">評価損益</th>
                    <th className="px-4 py-3 text-right">構成比 / 配当</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {displayRows.map((row) => {
                    const holding = row.primaryHolding;
                    const positive = row.pnlJpy >= 0;
                    const isFund = holding.market === "FUND";
                    return (
                      <tr
                        key={row.rowKey}
                        onClick={() => setSelectedRowKey(row.rowKey)}
                        className="cursor-pointer transition-colors hover:bg-brand-soft/45"
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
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
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
                          {formatCurrency(row.currentPrice, holding.currency)}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="font-semibold text-ink">
                            {formatJpy(row.marketValueJpy)}
                          </div>
                          {holding.currency === "USD" && (
                            <div className="text-xs text-ink-muted">
                              {formatCurrency(row.marketValueNative, "USD")}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div
                            className={`font-semibold ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatJpy(row.pnlJpy, true)}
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
                              株 {formatJpy(row.pricePnlJpy, true)} / 為替{" "}
                              {formatJpy(row.fxPnlJpy, true)}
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
                          {row.dividendYieldNet > 0 && (
                            <div className="mt-1 text-[10px] font-semibold text-gain">
                              利回り {formatPercent(row.dividendYieldNet, false)}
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
              const positive = row.pnlJpy >= 0;
              const isFund = holding.market === "FUND";
              return (
                <button
                  key={row.rowKey}
                  type="button"
                  onClick={() => setSelectedRowKey(row.rowKey)}
                  className="block w-full rounded-xl border border-hairline bg-card p-4 text-left shadow-2xs transition-colors active:bg-subtle/60"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isFund && (
                          <span className="font-mono text-xs font-semibold text-brand">
                            {holding.symbol}
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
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
                            className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand"
                          >
                            {ACCOUNT_LABELS[acc]}
                          </span>
                        ))}
                        {row.dividendYieldNet > 0 && (
                          <span className="tabular-nums rounded bg-gain-bg px-1.5 py-0.5 text-[10px] font-semibold text-gain">
                            配当 {formatPercent(row.dividendYieldNet, false)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 line-clamp-2 text-sm font-semibold text-ink">
                        {holding.name}
                      </div>
                    </div>

                    <div className="tabular-nums shrink-0 text-right">
                      <div className="text-sm font-bold text-ink">
                        {formatJpy(row.marketValueJpy)}
                      </div>
                      <div
                        className={`mt-0.5 text-xs font-semibold ${
                          positive ? "text-gain" : "text-loss"
                        }`}
                      >
                        {formatJpy(row.pnlJpy, true)} (
                        {formatPercent(row.pnlRatio)})
                      </div>
                    </div>
                  </div>

                  {row.hasFxBreakdown && (
                    <div className="tabular-nums mt-2 flex items-center justify-end gap-2.5 text-[10px] text-ink-muted">
                      <span>株 {formatJpy(row.pricePnlJpy, true)}</span>
                      <span>為替 {formatJpy(row.fxPnlJpy, true)}</span>
                    </div>
                  )}

                  <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 border-t border-hairline pt-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-ink-muted">
                        {isFund ? "保有口数" : "保有株数"}
                      </div>
                      <div className="mt-0.5 font-medium text-ink">
                        {formatQuantity(row.quantity, holding.market)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-ink-muted">取得単価</div>
                      <div className="mt-0.5 font-medium text-ink-secondary">
                        {formatCurrency(row.avgCost, holding.currency)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-ink-muted">
                        {isFund ? "基準価額" : "現在値"}
                      </div>
                      <div className="mt-0.5 font-medium text-ink">
                        {formatCurrency(row.currentPrice, holding.currency)}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* Holding Detail Drawer */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="holding-detail-title"
          onClick={closeDetail}
        >
          {/* Separate backdrop sibling so scrolling/SVG repaints inside the modal never invalidate a backdrop-filter ancestor */}
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-ink/40"
          />
          <div
            className="relative z-10 isolate max-h-[90vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] sm:max-w-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedRow.primaryHolding.market !== "FUND" && (
                    <span className="font-mono text-xs font-bold text-brand">
                      {selectedRow.primaryHolding.symbol}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      selectedRow.primaryHolding.market === "FUND"
                        ? "bg-teal-50 text-teal-800"
                        : "bg-subtle text-ink-secondary"
                    }`}
                  >
                    {MARKET_LABELS[selectedRow.primaryHolding.market]}
                  </span>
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
                </div>
                <h2
                  id="holding-detail-title"
                  className="mt-1 text-lg font-bold text-ink"
                >
                  {selectedRow.primaryHolding.name}
                </h2>
              </div>
              <button
                type="button"
                id="close-holding-detail"
                onClick={closeDetail}
                aria-label="閉じる"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="h-5 w-5"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-subtle/70 p-4">
              <div>
                <div className="text-xs text-ink-muted">評価額（円換算）</div>
                <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                  {formatJpy(selectedRow.marketValueJpy)}
                </div>
                {selectedRow.primaryHolding.currency === "USD" && (
                  <div className="tabular-nums text-xs text-ink-secondary">
                    {formatCurrency(selectedRow.marketValueNative, "USD")}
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
                  {formatJpy(selectedRow.pnlJpy, true)}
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
                  <>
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
                          {formatJpy(selectedRow.pricePnlJpy, true)}
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          {formatCurrency(
                            selectedRow.marketValueNative -
                              selectedRow.costNative,
                            "USD",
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
                          {formatJpy(selectedRow.fxPnlJpy, true)}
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
                  </>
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
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <div>
                        <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                          {ACCOUNT_LABELS[c.holding.accountType]}
                        </span>
                        <span className="tabular-nums ml-2 font-medium text-ink">
                          {formatQuantity(c.holding.quantity, c.holding.market)}
                        </span>
                        <span className="tabular-nums ml-1.5 text-ink-muted">
                          (取得 {formatCurrency(c.holding.avgCost, c.holding.currency)})
                        </span>
                      </div>
                      <div className="tabular-nums text-right">
                        <div className="font-semibold text-ink">
                          {formatJpy(c.marketValueJpy)}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            c.pnlJpy >= 0 ? "text-gain" : "text-loss"
                          }`}
                        >
                          {formatJpy(c.pnlJpy, true)} ({formatPercent(c.pnlRatio)})
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Embedded Price Trend & Trade Timing Chart */}
            <div className="mt-5 border-t border-hairline pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink-secondary">
                  価格推移・売買タイミング
                </h3>
                <Link
                  href={`/charts?symbol=${encodeURIComponent(
                    getDividendSymbolKey(selectedRow.primaryHolding),
                  )}`}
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
                        ? formatJpy(selectedDividendInfo.annualNetJpy)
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
                        ? formatJpy(selectedDividendInfo.receivedJpy)
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>
            )}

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
                  {formatJpy(selectedRow.costJpy)}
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

            <div className="mt-5 border-t border-hairline pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink-secondary">
                  この銘柄の直近売買記録
                </h3>
                <Link
                  href={`/trades?q=${encodeURIComponent(
                    selectedRow.primaryHolding.market === "FUND"
                      ? selectedRow.primaryHolding.name
                      : selectedRow.primaryHolding.symbol,
                  )}`}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  売買記録で全件見る →
                </Link>
              </div>

              {selectedTrades.length === 0 ? (
                <p className="mt-2 text-xs text-ink-muted">
                  この銘柄に紐づく売買記録はまだありません。
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {selectedTrades.map((trade) => (
                    <li
                      key={trade.id}
                      className="flex items-center justify-between rounded-lg border border-hairline px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums text-ink-muted">
                          {formatDateJP(trade.tradeDate)}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-semibold ${
                            trade.side === "BUY"
                              ? "bg-brand-soft text-brand"
                              : "bg-amber-50 text-amber-800"
                          }`}
                        >
                          {SIDE_LABELS[trade.side]}
                        </span>
                        <span className="tabular-nums text-ink">
                          {formatQuantity(trade.quantity, trade.market)} ×{" "}
                          {formatCurrency(trade.price, trade.currency)}
                        </span>
                      </div>
                      <span className="tabular-nums font-semibold text-ink">
                        {formatJpy(trade.settlementAmountJpy)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
