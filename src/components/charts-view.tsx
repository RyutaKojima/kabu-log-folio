"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  formatCurrency,
  formatDateJP,
  formatJpyMasked,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import { usePersistentState } from "@/lib/use-persistent-state";
import type {
  Currency,
  Holding,
  Market,
  StockSplitEvent,
  Trade,
} from "@/lib/types";
import { ExternalStockLinks } from "./external-stock-links";
import { SplitEventsEditor } from "./split-events-editor";
import { StockPriceChart } from "./stock-price-chart";

interface ChartSymbolOption {
  key: string;
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  currentPrice: number;
  avgCost?: number;
  updatedAt?: string;
  holdings: Holding[];
  trades: Trade[];
  totalMarketValueJpy: number;
  totalPnlJpy: number;
  totalPnlRatio: number;
  isCurrentlyHeld: boolean;
}

export function ChartsView() {
  const searchParams = useSearchParams();
  const initialSymbolParam = (searchParams.get("symbol") ?? "").trim();

  const {
    holdings,
    trades,
    dividends,
    dividendForecasts,
    symbolNotes,
    watchlist,
    usdJpyRate,
    privacyMode,
    dataMode,
  } = usePortfolio();

  const [marketFilter, setMarketFilter] = usePersistentState<"ALL" | Market>(
    "charts.marketFilter",
    "ALL",
  );
  const [query, setQuery] = usePersistentState("charts.query", "");
  const [highlightedTradeId, setHighlightedTradeId] = useState<string | null>(
    null,
  );
  const [autoSplitsByKey, setAutoSplitsByKey] = useState<
    Record<string, StockSplitEvent[]>
  >({});

  // Build unified symbol list from current holdings + trade-only (sold) symbols
  const symbolOptions = useMemo<ChartSymbolOption[]>(() => {
    const derivedFxMap = deriveAcquisitionFxRates(trades);
    const map = new Map<string, ChartSymbolOption>();

    for (const h of holdings) {
      const key = getDividendSymbolKey(h);
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      const existing = map.get(key);
      if (existing) {
        existing.holdings.push(h);
        existing.totalMarketValueJpy += val.marketValueJpy;
        existing.totalPnlJpy += val.pnlJpy;
        if (h.updatedAt > (existing.updatedAt ?? "")) {
          existing.updatedAt = h.updatedAt;
          existing.currentPrice = h.currentPrice;
        }
      } else {
        map.set(key, {
          key,
          symbol: h.symbol,
          name: h.name,
          market: h.market,
          currency: h.currency,
          currentPrice: h.currentPrice,
          avgCost: h.avgCost,
          updatedAt: h.updatedAt,
          holdings: [h],
          trades: [],
          totalMarketValueJpy: val.marketValueJpy,
          totalPnlJpy: val.pnlJpy,
          totalPnlRatio: val.pnlRatio,
          isCurrentlyHeld: true,
        });
      }
    }

    // Recompute weighted avgCost and totalPnlRatio when held in multiple accounts
    for (const opt of map.values()) {
      if (opt.holdings.length > 1) {
        let totalQty = 0;
        let weightedCost = 0;
        let totalCostJpy = 0;
        for (const h of opt.holdings) {
          totalQty += h.quantity;
          weightedCost += h.avgCost * h.quantity;
          const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
          totalCostJpy += evaluateHolding(h, usdJpyRate, acqFx?.rate).costJpy;
        }
        opt.avgCost = totalQty > 0 ? weightedCost / totalQty : opt.avgCost;
        opt.totalPnlRatio =
          totalCostJpy > 0 ? opt.totalPnlJpy / totalCostJpy : 0;
      }
    }

    // Attach trades and include trade-only symbols (e.g. fully sold stocks like NVDA)
    for (const t of trades) {
      const key = getDividendSymbolKey(t);
      const existing = map.get(key);
      if (existing) {
        existing.trades.push(t);
      } else {
        map.set(key, {
          key,
          symbol: t.symbol,
          name: t.name,
          market: t.market,
          currency: t.currency,
          currentPrice: t.price,
          updatedAt: t.tradeDate,
          holdings: [],
          trades: [t],
          totalMarketValueJpy: 0,
          totalPnlJpy: 0,
          totalPnlRatio: 0,
          isCurrentlyHeld: false,
        });
      }
    }

    for (const opt of map.values()) {
      opt.trades.sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.isCurrentlyHeld !== b.isCurrentlyHeld) {
        return a.isCurrentlyHeld ? -1 : 1;
      }
      if (b.trades.length !== a.trades.length && !a.isCurrentlyHeld) {
        return b.trades.length - a.trades.length;
      }
      return b.totalMarketValueJpy - a.totalMarketValueJpy;
    });
  }, [holdings, trades, usdJpyRate]);

  const [selectedKey, setSelectedKey] = usePersistentState<string>(
    "charts.selectedKey",
    () => {
      if (initialSymbolParam) {
        const upper = initialSymbolParam.toUpperCase();
        const matched = symbolOptions.find(
          (o) =>
            o.key.toUpperCase() === upper ||
            o.symbol.toUpperCase() === upper ||
            o.name === initialSymbolParam,
        );
        if (matched) return matched.key;
      }
      return symbolOptions[0]?.key ?? "";
    },
  );

  useEffect(() => {
    if (!initialSymbolParam) return;
    const upper = initialSymbolParam.toUpperCase();
    const matched = symbolOptions.find(
      (option) =>
        option.key.toUpperCase() === upper ||
        option.symbol.toUpperCase() === upper ||
        option.name === initialSymbolParam,
    );
    if (matched) setSelectedKey(matched.key);
  }, [initialSymbolParam, setSelectedKey, symbolOptions]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return symbolOptions.filter((opt) => {
      if (marketFilter !== "ALL" && opt.market !== marketFilter) return false;
      if (q) {
        const hay = `${opt.symbol} ${opt.name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [symbolOptions, marketFilter, query]);

  const selectedOption = useMemo(() => {
    return (
      symbolOptions.find((o) => o.key === selectedKey) ??
      filteredOptions[0] ??
      symbolOptions[0] ??
      null
    );
  }, [symbolOptions, filteredOptions, selectedKey]);

  const selectedOptionKey = selectedOption?.key ?? null;
  const handleSplitsDetected = useCallback(
    (splits: StockSplitEvent[]) => {
      if (!selectedOptionKey) return;
      setAutoSplitsByKey((prev) => {
        const existing = prev[selectedOptionKey] ?? [];
        const sigPrev = existing.map((s) => `${s.id}:${s.date}:${s.ratio}`).join("|");
        const sigNext = splits.map((s) => `${s.id}:${s.date}:${s.ratio}`).join("|");
        if (sigPrev === sigNext) return prev;
        return { ...prev, [selectedOptionKey]: splits };
      });
    },
    [selectedOptionKey],
  );

  const selectedDividendSummary = useMemo(() => {
    if (!selectedOption) return null;
    const derivedFxMap = deriveAcquisitionFxRates(trades);
    const forecast = dividendForecasts[selectedOption.key];
    let annualNetJpy = 0;
    if (forecast && forecast.annualDividendPerShare > 0) {
      for (const h of selectedOption.holdings) {
        const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
        annualNetJpy += estimateHoldingDividend(
          h,
          forecast.annualDividendPerShare,
          usdJpyRate,
          acqFx?.rate,
        ).annualNetJpy;
      }
    }
    const receivedJpy = dividends
      .filter((d) => getDividendSymbolKey(d) === selectedOption.key)
      .reduce((sum, d) => sum + d.netAmountJpy, 0);
    return {
      annualNetJpy,
      receivedJpy,
      hasForecast: Boolean(forecast && forecast.annualDividendPerShare > 0),
      isNoDividend: Boolean(forecast?.noDividend),
    };
  }, [selectedOption, trades, dividendForecasts, usdJpyRate, dividends]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            価格推移・売買チャート
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            銘柄ごとの価格推移グラフに、買付・売却タイミングと平均取得単価を重ねて振り返ることができます。
          </p>
        </div>
        <Link
          href="/trades"
          className="inline-flex items-center justify-center self-start rounded-lg border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink-secondary shadow-2xs transition-colors hover:bg-subtle hover:text-ink sm:self-auto"
        >
          売買記録一覧を見る →
        </Link>
      </div>

      {symbolOptions.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card p-10 text-center">
          <p className="text-sm font-medium text-ink">
            表示できる銘柄がまだありません。
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            CSVインポートから保有証券または約定履歴を取り込むと、銘柄ごとのチャートを確認できます。
          </p>
          <Link
            href="/import"
            className="mt-4 inline-flex rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            CSVを取り込む
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Symbol Selector Panel */}
          <aside className="space-y-3 lg:col-span-4">
            <div className="rounded-xl border border-hairline bg-card p-3.5 shadow-2xs">
              <div className="flex items-center gap-2">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="銘柄を検索..."
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas/50 px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none"
                />
                <select
                  aria-label="市場フィルタ"
                  value={marketFilter}
                  onChange={(e) =>
                    setMarketFilter(e.target.value as "ALL" | Market)
                  }
                  className="rounded-lg border border-hairline bg-card px-2 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
                >
                  <option value="ALL">すべて</option>
                  <option value="JP">日本株</option>
                  <option value="US">米国株</option>
                  <option value="FUND">投信</option>
                </select>
              </div>

              {/* Mobile Compact Select */}
              <div className="mt-2.5 lg:hidden">
                <select
                  aria-label="表示する銘柄"
                  value={selectedOption?.key ?? ""}
                  onChange={(e) => {
                    setSelectedKey(e.target.value);
                    setHighlightedTradeId(null);
                  }}
                  className="w-full rounded-lg border border-brand bg-brand-soft/40 px-3 py-2 text-sm font-semibold text-ink focus:outline-none"
                >
                  {filteredOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.market !== "FUND" && opt.symbol
                        ? `${opt.symbol} `
                        : ""}
                      {opt.name}（売買 {opt.trades.length}件）
                    </option>
                  ))}
                </select>
              </div>

              {/* Desktop Vertical List */}
              <ul className="mt-3 hidden max-h-[540px] divide-y divide-hairline overflow-y-auto lg:block">
                {filteredOptions.map((opt) => {
                  const active = selectedOption?.key === opt.key;
                  const buyCnt = opt.trades.filter(
                    (t) => t.side === "BUY",
                  ).length;
                  const sellCnt = opt.trades.filter(
                    (t) => t.side === "SELL",
                  ).length;

                  return (
                    <li key={opt.key}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedKey(opt.key);
                          setHighlightedTradeId(null);
                        }}
                        className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors ${
                          active
                            ? "bg-brand-soft ring-1 ring-brand/25"
                            : "hover:bg-subtle/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {opt.market !== "FUND" && opt.symbol && (
                              <span className="font-mono text-xs font-bold text-brand">
                                {opt.symbol}
                              </span>
                            )}
                            <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                              {MARKET_LABELS[opt.market]}
                            </span>
                            {!opt.isCurrentlyHeld && (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                売却済
                              </span>
                            )}
                          </div>
                          <span className="tabular-nums text-xs font-semibold text-ink">
                            {formatCurrency(opt.currentPrice, opt.currency)}
                          </span>
                        </div>

                        <div className="mt-0.5 truncate text-xs font-medium text-ink">
                          {opt.name}
                        </div>

                        <div className="tabular-nums mt-1.5 flex items-center justify-between text-[11px]">
                          <div className="flex items-center gap-2 text-ink-muted">
                            {buyCnt > 0 && (
                              <span className="font-semibold text-gain">
                                買 {buyCnt}
                              </span>
                            )}
                            {sellCnt > 0 && (
                              <span className="font-semibold text-loss">
                                売 {sellCnt}
                              </span>
                            )}
                            {buyCnt === 0 && sellCnt === 0 && (
                              <span>売買記録なし</span>
                            )}
                          </div>
                          {opt.isCurrentlyHeld && (
                            <span
                              className={`font-semibold ${
                                opt.totalPnlJpy >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
                              {formatPercent(opt.totalPnlRatio)}
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </aside>

          {/* Right Main Chart + Trades Detail Panel */}
          {selectedOption && (
            <div className="space-y-4 lg:col-span-8">
              {/* Symbol Header & Key Metrics */}
              <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedOption.market !== "FUND" &&
                        selectedOption.symbol && (
                          <span className="font-mono text-sm font-bold text-brand">
                            {selectedOption.symbol}
                          </span>
                        )}
                      <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                        {MARKET_LABELS[selectedOption.market]}
                      </span>
                      {selectedOption.holdings.map((h) => (
                        <span
                          key={h.id}
                          className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand"
                        >
                          {ACCOUNT_LABELS[h.accountType]}
                        </span>
                      ))}
                      {!selectedOption.isCurrentlyHeld && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          現在未保有（売却済）
                        </span>
                      )}
                    </div>
                    <h2 className="mt-1 text-lg font-bold text-ink">
                      {selectedOption.name}
                    </h2>
                  </div>

                  {selectedOption.isCurrentlyHeld && (
                    <div className="text-left sm:text-right">
                      <div className="text-[11px] text-ink-muted">
                        評価額 / 評価損益
                      </div>
                      <div className="tabular-nums text-base font-bold text-ink">
                        {formatJpyMasked(
                          selectedOption.totalMarketValueJpy,
                          privacyMode,
                        )}
                      </div>
                      <div
                        className={`tabular-nums text-xs font-semibold ${
                          selectedOption.totalPnlJpy >= 0
                            ? "text-gain"
                            : "text-loss"
                        }`}
                      >
                        {formatJpyMasked(
                          selectedOption.totalPnlJpy,
                          privacyMode,
                          true,
                        )}{" "}
                        ({formatPercent(selectedOption.totalPnlRatio)})
                      </div>
                    </div>
                  )}
                </div>

                {/* Quick Metric Strip */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl bg-subtle/60 p-3 text-xs sm:grid-cols-4">
                  <div>
                    <div className="text-[11px] text-ink-muted">現在値</div>
                    <div className="tabular-nums mt-0.5 font-bold text-ink">
                      {formatCurrency(
                        selectedOption.currentPrice,
                        selectedOption.currency,
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-ink-muted">
                      平均取得単価
                    </div>
                    <div className="tabular-nums mt-0.5 font-bold text-ink">
                      {typeof selectedOption.avgCost === "number"
                        ? formatCurrency(
                            selectedOption.avgCost,
                            selectedOption.currency,
                          )
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-ink-muted">
                      年間予想配当（税引後）
                    </div>
                    <div
                      className={`tabular-nums mt-0.5 font-bold ${
                        selectedDividendSummary?.hasForecast
                          ? "text-gain"
                          : "text-ink-secondary"
                      }`}
                    >
                      {selectedDividendSummary?.hasForecast
                        ? formatJpyMasked(
                            selectedDividendSummary.annualNetJpy,
                            privacyMode,
                          )
                        : selectedDividendSummary?.isNoDividend
                          ? "無配"
                          : "未設定"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-ink-muted">
                      配当受取累計
                    </div>
                    <div className="tabular-nums mt-0.5 font-bold text-ink">
                      {selectedDividendSummary &&
                      selectedDividendSummary.receivedJpy > 0
                        ? formatJpyMasked(
                            selectedDividendSummary.receivedJpy,
                            privacyMode,
                          )
                        : "—"}
                    </div>
                  </div>
                </div>

                <ExternalStockLinks
                  market={selectedOption.market}
                  symbol={selectedOption.symbol}
                  name={selectedOption.name}
                  compact
                />

                {/* Saved Investment Note Card (if present) */}
                {(() => {
                  const note = symbolNotes[selectedOption.key];
                  if (!note) return null;
                  const targetDiff =
                    note.targetPrice && selectedOption.currentPrice > 0
                      ? (note.targetPrice - selectedOption.currentPrice) /
                        selectedOption.currentPrice
                      : null;
                  const stopDiff =
                    note.stopPrice && selectedOption.currentPrice > 0
                      ? (note.stopPrice - selectedOption.currentPrice) /
                        selectedOption.currentPrice
                      : null;
                  return (
                    <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-amber-800">
                          投資ノート
                        </span>
                        <div className="tabular-nums flex flex-wrap items-center gap-2 text-[11px]">
                          {note.targetPrice && (
                            <span className="rounded bg-card px-2 py-0.5 text-ink">
                              目標{" "}
                              <strong>
                                {formatCurrency(
                                  note.targetPrice,
                                  selectedOption.currency,
                                )}
                              </strong>
                              {targetDiff !== null && (
                                <span
                                  className={`ml-1 font-semibold ${
                                    targetDiff >= 0 ? "text-gain" : "text-loss"
                                  }`}
                                >
                                  ({formatPercent(targetDiff)})
                                </span>
                              )}
                            </span>
                          )}
                          {note.stopPrice && (
                            <span className="rounded bg-card px-2 py-0.5 text-ink">
                              見直し{" "}
                              <strong>
                                {formatCurrency(
                                  note.stopPrice,
                                  selectedOption.currency,
                                )}
                              </strong>
                              {stopDiff !== null && (
                                <span className="ml-1 text-ink-muted">
                                  ({formatPercent(stopDiff)})
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                      {note.thesis && (
                        <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-ink">
                          {note.thesis}
                        </p>
                      )}
                    </div>
                  );
                })()}

                {/* Price + Trade Timing Chart */}
                <div className="mt-4">
                  <StockPriceChart
                    key={selectedOption.key}
                    symbol={selectedOption.symbol}
                    name={selectedOption.name}
                    market={selectedOption.market}
                    currency={selectedOption.currency}
                    currentPrice={selectedOption.currentPrice}
                    avgCost={selectedOption.avgCost}
                    targetPrice={symbolNotes[selectedOption.key]?.targetPrice}
                    stopPrice={symbolNotes[selectedOption.key]?.stopPrice}
                    targetBuyPrice={
                      watchlist.find(
                        (w) => getDividendSymbolKey(w) === selectedOption.key,
                      )?.targetBuyPrice
                    }
                    updatedAt={selectedOption.updatedAt}
                    trades={selectedOption.trades}
                    dataMode={dataMode}
                    highlightedTradeId={highlightedTradeId}
                    onSelectTrade={(trade) =>
                      setHighlightedTradeId((prev) =>
                        trade && prev !== trade.id ? trade.id : null,
                      )
                    }
                    onSplitsDetected={handleSplitsDetected}
                  />
                </div>
              </section>

              {/* Stock Split / Reverse Split Events Editor */}
              <SplitEventsEditor
                symbolKey={selectedOption.key}
                symbol={selectedOption.symbol}
                market={selectedOption.market}
                autoSplits={autoSplitsByKey[selectedOption.key]}
              />

              {/* Trades Timeline linked to Chart */}
              <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-ink">
                      この銘柄の売買タイミング一覧（
                      {selectedOption.trades.length}件）
                    </h3>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      行にカーソルを合わせるかクリックすると、チャート上の売買ポイントが強調表示されます。
                    </p>
                  </div>
                  <Link
                    href={`/trades?q=${encodeURIComponent(
                      selectedOption.market === "FUND"
                        ? selectedOption.name
                        : selectedOption.symbol,
                    )}`}
                    className="text-xs font-semibold text-brand hover:underline"
                  >
                    売買記録で詳細を見る →
                  </Link>
                </div>

                {selectedOption.trades.length === 0 ? (
                  <p className="mt-4 rounded-lg bg-subtle/50 p-4 text-center text-xs text-ink-muted">
                    この銘柄の売買記録はまだ登録されていません。約定履歴CSVを取り込むと、チャート上に売買ポイントが表示されます。
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-hairline">
                    {selectedOption.trades.map((trade) => {
                      const highlighted = highlightedTradeId === trade.id;
                      const diffFromNow =
                        selectedOption.currentPrice > 0 && trade.price > 0
                          ? (selectedOption.currentPrice - trade.price) /
                            trade.price
                          : null;
                      return (
                        <li
                          key={trade.id}
                          onMouseEnter={() => setHighlightedTradeId(trade.id)}
                          onMouseLeave={() => setHighlightedTradeId(null)}
                          onClick={() =>
                            setHighlightedTradeId((prev) =>
                              prev === trade.id ? null : trade.id,
                            )
                          }
                          className={`flex cursor-pointer flex-col gap-1.5 rounded-lg px-3 py-2.5 text-xs transition-colors sm:flex-row sm:items-center sm:justify-between ${
                            highlighted
                              ? "bg-brand-soft/80 ring-1 ring-brand/25"
                              : "hover:bg-subtle/60"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="tabular-nums font-semibold text-ink-secondary">
                              {formatDateJP(trade.tradeDate)}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${
                                trade.side === "BUY"
                                  ? "bg-gain-bg text-gain"
                                  : "bg-loss-bg text-loss"
                              }`}
                            >
                              {SIDE_LABELS[trade.side]}
                            </span>
                            <span className="tabular-nums font-semibold text-ink">
                              {formatQuantity(trade.quantity, trade.market)} ×{" "}
                              {formatCurrency(trade.price, trade.currency)}
                            </span>
                            <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {ACCOUNT_LABELS[trade.accountType]}
                            </span>
                            {trade.tags &&
                              trade.tags.map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium text-brand"
                                >
                                  #{tag}
                                </span>
                              ))}
                            {trade.memo && (
                              <span className="text-ink-muted">
                                — {trade.memo}
                              </span>
                            )}
                          </div>
                          <div className="tabular-nums flex items-center gap-3 sm:shrink-0">
                            {diffFromNow !== null &&
                              selectedOption.isCurrentlyHeld && (
                                <span
                                  className={`text-[11px] font-semibold ${
                                    diffFromNow >= 0 ? "text-gain" : "text-loss"
                                  }`}
                                >
                                  現在値比 {formatPercent(diffFromNow)}
                                </span>
                              )}
                            <span className="font-bold text-ink">
                              {formatJpyMasked(
                                trade.settlementAmountJpy,
                                privacyMode,
                              )}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
