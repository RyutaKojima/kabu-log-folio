"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  estimateHoldingDividend,
  evaluateHolding,
  formatCurrency,
  formatDateJP,
  formatJpy,
  formatPaymentMonths,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type { AccountType, Holding, Market } from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { StockPriceChart } from "./stock-price-chart";

type SortKey = "value_desc" | "pnl_rate_desc" | "pnl_desc" | "symbol_asc";

interface EnrichedHolding {
  holding: Holding;
  costNative: number;
  marketValueNative: number;
  costJpy: number;
  marketValueJpy: number;
  pnlJpy: number;
  pnlRatio: number;
  weight: number;
}

export function HoldingsView() {
  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    usdJpyRate,
    dataMode,
  } = usePortfolio();

  const [marketFilter, setMarketFilter] = useState<"ALL" | Market>("ALL");
  const [accountFilter, setAccountFilter] = useState<"ALL" | AccountType>(
    "ALL",
  );
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("value_desc");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const closeDetail = useCallback(() => setSelectedId(null), []);
  useBodyScrollLock(selectedId !== null, closeDetail);

  const enrichedAll = useMemo<EnrichedHolding[]>(() => {
    const raw = holdings.map((holding) => ({
      holding,
      ...evaluateHolding(holding, usdJpyRate),
    }));
    const grandTotal = raw.reduce((sum, item) => sum + item.marketValueJpy, 0);
    return raw.map((item) => ({
      ...item,
      weight: grandTotal > 0 ? item.marketValueJpy / grandTotal : 0,
    }));
  }, [holdings, usdJpyRate]);

  const portfolioTotals = useMemo(() => {
    let totalValueJpy = 0;
    let totalCostJpy = 0;
    let jpValueJpy = 0;
    let usValueJpy = 0;
    let fundValueJpy = 0;
    let jpCount = 0;
    let usCount = 0;
    let fundCount = 0;

    for (const item of enrichedAll) {
      totalValueJpy += item.marketValueJpy;
      totalCostJpy += item.costJpy;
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
      jpRatio,
      usRatio,
      fundRatio,
      jpCount,
      usCount,
      fundCount,
    };
  }, [enrichedAll]);

  const filteredHoldings = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enrichedAll
      .filter((item) => {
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
      })
      .sort((a, b) => {
        switch (sortKey) {
          case "pnl_rate_desc":
            return b.pnlRatio - a.pnlRatio;
          case "pnl_desc":
            return b.pnlJpy - a.pnlJpy;
          case "symbol_asc":
            return a.holding.symbol.localeCompare(b.holding.symbol);
          case "value_desc":
          default:
            return b.marketValueJpy - a.marketValueJpy;
        }
      });
  }, [enrichedAll, marketFilter, accountFilter, query, sortKey]);

  const selectedItem = useMemo(
    () => enrichedAll.find((item) => item.holding.id === selectedId) ?? null,
    [enrichedAll, selectedId],
  );

  const selectedAllTrades = useMemo(() => {
    if (!selectedItem) return [];
    if (selectedItem.holding.market === "FUND") {
      return trades.filter((t) => t.name === selectedItem.holding.name);
    }
    return trades.filter(
      (t) =>
        t.symbol.toUpperCase() === selectedItem.holding.symbol.toUpperCase(),
    );
  }, [selectedItem, trades]);

  const selectedTrades = useMemo(
    () => selectedAllTrades.slice(0, 4),
    [selectedAllTrades],
  );

  const selectedDividendInfo = useMemo(() => {
    if (!selectedItem) return null;
    const key = getDividendSymbolKey(selectedItem.holding);
    const forecast = dividendForecasts[key];
    const estimate =
      forecast && forecast.annualDividendPerShare > 0
        ? estimateHoldingDividend(
            selectedItem.holding,
            forecast.annualDividendPerShare,
            usdJpyRate,
          )
        : null;
    const receivedJpy = dividends
      .filter((d) => getDividendSymbolKey(d) === key)
      .reduce((sum, d) => sum + d.netAmountJpy, 0);
    return { forecast, estimate, receivedJpy };
  }, [selectedItem, dividendForecasts, usdJpyRate, dividends]);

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
            日本株・米国株・投資信託の保有残高と評価損益を口座区分ごとに確認できます。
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
              全 {holdings.length} ポジション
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

            {/* Sort select */}
            <select
              id="sort-holdings"
              aria-label="並び替え"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="value_desc">評価額が高い順</option>
              <option value="pnl_rate_desc">損益率が高い順</option>
              <option value="pnl_desc">評価損益が大きい順</option>
              <option value="symbol_asc">銘柄コード順</option>
            </select>
          </div>

          <div className="relative w-full lg:w-64">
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
      ) : filteredHoldings.length === 0 ? (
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
                    <th className="px-4 py-3 text-right">構成比</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {filteredHoldings.map((item) => {
                    const { holding } = item;
                    const positive = item.pnlJpy >= 0;
                    const isFund = holding.market === "FUND";
                    return (
                      <tr
                        key={holding.id}
                        onClick={() => setSelectedId(holding.id)}
                        className="cursor-pointer transition-colors hover:bg-brand-soft/45"
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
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
                            <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                              {ACCOUNT_LABELS[holding.accountType]}
                            </span>
                          </div>
                          <div className="mt-1 font-medium text-ink">
                            {holding.name}
                          </div>
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
                          {formatQuantity(holding.quantity, holding.market)}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right text-ink-secondary">
                          {formatCurrency(holding.avgCost, holding.currency)}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
                          {formatCurrency(
                            holding.currentPrice,
                            holding.currency,
                          )}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="font-semibold text-ink">
                            {formatJpy(item.marketValueJpy)}
                          </div>
                          {holding.currency === "USD" && (
                            <div className="text-xs text-ink-muted">
                              {formatCurrency(item.marketValueNative, "USD")}
                            </div>
                          )}
                        </td>
                        <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
                          <div
                            className={`font-semibold ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatJpy(item.pnlJpy, true)}
                          </div>
                          <div
                            className={`text-xs font-medium ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatPercent(item.pnlRatio)}
                          </div>
                        </td>
                        <td className="tabular-nums px-4 py-3.5 text-right">
                          <div className="text-xs font-medium text-ink-secondary">
                            {(item.weight * 100).toFixed(1)}%
                          </div>
                          <div className="mt-1.5 ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-subtle">
                            <div
                              className={`h-full rounded-full ${
                                isFund ? "bg-teal-600/80" : "bg-brand/75"
                              }`}
                              style={{
                                width: `${Math.min(100, item.weight * 100)}%`,
                              }}
                            />
                          </div>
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
            {filteredHoldings.map((item) => {
              const { holding } = item;
              const positive = item.pnlJpy >= 0;
              const isFund = holding.market === "FUND";
              return (
                <button
                  key={holding.id}
                  type="button"
                  onClick={() => setSelectedId(holding.id)}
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
                        <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                          {ACCOUNT_LABELS[holding.accountType]}
                        </span>
                      </div>
                      <div className="mt-1 line-clamp-2 text-sm font-semibold text-ink">
                        {holding.name}
                      </div>
                    </div>

                    <div className="tabular-nums shrink-0 text-right">
                      <div className="text-sm font-bold text-ink">
                        {formatJpy(item.marketValueJpy)}
                      </div>
                      <div
                        className={`mt-0.5 text-xs font-semibold ${
                          positive ? "text-gain" : "text-loss"
                        }`}
                      >
                        {formatJpy(item.pnlJpy, true)} (
                        {formatPercent(item.pnlRatio)})
                      </div>
                    </div>
                  </div>

                  <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 border-t border-hairline pt-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-ink-muted">
                        {isFund ? "保有口数" : "保有株数"}
                      </div>
                      <div className="mt-0.5 font-medium text-ink">
                        {formatQuantity(holding.quantity, holding.market)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-ink-muted">取得単価</div>
                      <div className="mt-0.5 font-medium text-ink-secondary">
                        {formatCurrency(holding.avgCost, holding.currency)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-ink-muted">
                        {isFund ? "基準価額" : "現在値"}
                      </div>
                      <div className="mt-0.5 font-medium text-ink">
                        {formatCurrency(holding.currentPrice, holding.currency)}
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
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-ink/35 backdrop-blur-[1px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="holding-detail-title"
          onClick={closeDetail}
        >
          <div
            className="max-h-[90vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedItem.holding.market !== "FUND" && (
                    <span className="font-mono text-xs font-bold text-brand">
                      {selectedItem.holding.symbol}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      selectedItem.holding.market === "FUND"
                        ? "bg-teal-50 text-teal-800"
                        : "bg-subtle text-ink-secondary"
                    }`}
                  >
                    {MARKET_LABELS[selectedItem.holding.market]}
                  </span>
                  <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                    {ACCOUNT_LABELS[selectedItem.holding.accountType]}
                  </span>
                </div>
                <h2
                  id="holding-detail-title"
                  className="mt-1 text-lg font-bold text-ink"
                >
                  {selectedItem.holding.name}
                </h2>
              </div>
              <button
                type="button"
                id="close-holding-detail"
                onClick={() => setSelectedId(null)}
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
                  {formatJpy(selectedItem.marketValueJpy)}
                </div>
                {selectedItem.holding.currency === "USD" && (
                  <div className="tabular-nums text-xs text-ink-secondary">
                    {formatCurrency(selectedItem.marketValueNative, "USD")}
                  </div>
                )}
              </div>
              <div className="text-right">
                <div className="text-xs text-ink-muted">評価損益</div>
                <div
                  className={`tabular-nums mt-1 text-lg font-bold ${
                    selectedItem.pnlJpy >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {formatJpy(selectedItem.pnlJpy, true)}
                </div>
                <div
                  className={`tabular-nums text-xs font-semibold ${
                    selectedItem.pnlJpy >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {formatPercent(selectedItem.pnlRatio)}
                </div>
              </div>
            </div>

            {/* Embedded Price Trend & Trade Timing Chart */}
            <div className="mt-5 border-t border-hairline pt-4">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-ink-secondary">
                  価格推移・売買タイミング
                </h3>
                <Link
                  href={`/charts?symbol=${encodeURIComponent(
                    getDividendSymbolKey(selectedItem.holding),
                  )}`}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  大きいチャートで見る →
                </Link>
              </div>
              <StockPriceChart
                key={selectedItem.holding.id}
                symbol={selectedItem.holding.symbol}
                name={selectedItem.holding.name}
                market={selectedItem.holding.market}
                currency={selectedItem.holding.currency}
                currentPrice={selectedItem.holding.currentPrice}
                avgCost={selectedItem.holding.avgCost}
                updatedAt={selectedItem.holding.updatedAt}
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
                        selectedDividendInfo.estimate
                          ? "text-gain"
                          : "text-ink-secondary"
                      }`}
                    >
                      {selectedDividendInfo.estimate
                        ? formatJpy(selectedDividendInfo.estimate.annualNetJpy)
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
                      {selectedDividendInfo.estimate
                        ? formatPercent(
                            selectedDividendInfo.estimate.yieldOnCostNet,
                            false,
                          )
                        : "—"}
                    </div>
                    {selectedDividendInfo.estimate && (
                      <div className="tabular-nums mt-0.5 text-[10px] text-ink-muted">
                        時価{" "}
                        {formatPercent(
                          selectedDividendInfo.estimate.yieldOnMarketNet,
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
                  {selectedItem.holding.market === "FUND"
                    ? "保有口数"
                    : "保有株数"}
                </dt>
                <dd className="font-medium text-ink">
                  {formatQuantity(
                    selectedItem.holding.quantity,
                    selectedItem.holding.market,
                  )}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">
                  {selectedItem.holding.market === "FUND" &&
                  (selectedItem.holding.priceUnit ?? 10000) === 10000
                    ? "平均取得単価（1万口）"
                    : "平均取得単価"}
                </dt>
                <dd className="font-medium text-ink">
                  {formatCurrency(
                    selectedItem.holding.avgCost,
                    selectedItem.holding.currency,
                  )}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">
                  {selectedItem.holding.market === "FUND"
                    ? "基準価額（参考）"
                    : "現在値（参考）"}
                </dt>
                <dd className="font-medium text-ink">
                  {formatCurrency(
                    selectedItem.holding.currentPrice,
                    selectedItem.holding.currency,
                  )}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">取得総額（円換算）</dt>
                <dd className="font-medium text-ink">
                  {formatJpy(selectedItem.costJpy)}
                </dd>
              </div>
              {selectedItem.holding.dividendMethod && (
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">分配金受取方法</dt>
                  <dd className="font-medium text-ink">
                    {selectedItem.holding.dividendMethod}
                  </dd>
                </div>
              )}
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">構成比</dt>
                <dd className="font-medium text-ink">
                  {(selectedItem.weight * 100).toFixed(2)}%
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">最終更新日</dt>
                <dd className="font-medium text-ink-secondary">
                  {formatDateJP(selectedItem.holding.updatedAt)}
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
                    selectedItem.holding.market === "FUND"
                      ? selectedItem.holding.name
                      : selectedItem.holding.symbol,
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
