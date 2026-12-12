"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatJpy,
  formatQuantity,
} from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type { AccountType, Market, Trade, TradeSide } from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

type TradeDisplayMode = "flat" | "monthly";
type PageSizeOption = 30 | 50 | 100 | 0; // 0 means all

interface MonthlyTradeGroup {
  monthKey: string; // YYYY-MM
  label: string; // YYYY年M月
  trades: Trade[];
  buyTotalJpy: number;
  sellTotalJpy: number;
  realizedPnlJpy: number;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  if (!y || !m) return monthKey;
  return `${y}年${Number(m)}月`;
}

export function TradesView() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";

  const { trades } = usePortfolio();

  const [sideFilter, setSideFilter] = useState<"ALL" | TradeSide>("ALL");
  const [marketFilter, setMarketFilter] = useState<"ALL" | Market>("ALL");
  const [accountFilter, setAccountFilter] = useState<"ALL" | AccountType>(
    "ALL",
  );
  const [yearFilter, setYearFilter] = useState<string>("ALL");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [displayMode, setDisplayMode] = useState<TradeDisplayMode>("flat");
  const [pageSize, setPageSize] = useState<PageSizeOption>(30);
  const [page, setPage] = useState<number>(1);
  const [query, setQuery] = useState(initialQuery);
  const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);

  const closeDetail = useCallback(() => setSelectedTrade(null), []);
  useBodyScrollLock(selectedTrade !== null, closeDetail);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const t of trades) {
      const y = t.tradeDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [trades]);

  const effectiveYear =
    yearFilter === "ALL" || availableYears.includes(yearFilter)
      ? yearFilter
      : "ALL";

  const filteredTrades = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trades
      .filter((t) => {
        if (sideFilter !== "ALL" && t.side !== sideFilter) return false;
        if (marketFilter !== "ALL" && t.market !== marketFilter) return false;
        if (accountFilter !== "ALL" && t.accountType !== accountFilter) {
          return false;
        }
        if (effectiveYear !== "ALL" && !t.tradeDate.startsWith(effectiveYear)) {
          return false;
        }
        const day = t.tradeDate.slice(0, 10);
        if (dateFrom && day < dateFrom) return false;
        if (dateTo && day > dateTo) return false;
        if (q) {
          const hay =
            `${t.symbol} ${t.name} ${t.memo ?? ""} ${t.source}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate));
  }, [
    trades,
    sideFilter,
    marketFilter,
    accountFilter,
    effectiveYear,
    dateFrom,
    dateTo,
    query,
  ]);

  const totalPages =
    pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredTrades.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  const paginatedTrades = useMemo(() => {
    if (pageSize === 0) return filteredTrades;
    const start = (currentPage - 1) * pageSize;
    return filteredTrades.slice(start, start + pageSize);
  }, [filteredTrades, pageSize, currentPage]);

  const monthlyGroups = useMemo<MonthlyTradeGroup[]>(() => {
    const map = new Map<string, MonthlyTradeGroup>();
    for (const t of paginatedTrades) {
      const monthKey = t.tradeDate.slice(0, 7) || "不明";
      let group = map.get(monthKey);
      if (!group) {
        group = {
          monthKey,
          label: formatMonthLabel(monthKey),
          trades: [],
          buyTotalJpy: 0,
          sellTotalJpy: 0,
          realizedPnlJpy: 0,
        };
        map.set(monthKey, group);
      }
      group.trades.push(t);
      if (t.side === "BUY") {
        group.buyTotalJpy += t.settlementAmountJpy;
      } else {
        group.sellTotalJpy += t.settlementAmountJpy;
        if (typeof t.realizedPnlJpy === "number") {
          group.realizedPnlJpy += t.realizedPnlJpy;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      b.monthKey.localeCompare(a.monthKey),
    );
  }, [paginatedTrades]);

  const summary = useMemo(() => {
    let buyCount = 0;
    let sellCount = 0;
    let buyTotalJpy = 0;
    let sellTotalJpy = 0;
    let realizedPnlJpy = 0;

    for (const t of filteredTrades) {
      if (t.side === "BUY") {
        buyCount += 1;
        buyTotalJpy += t.settlementAmountJpy;
      } else {
        sellCount += 1;
        sellTotalJpy += t.settlementAmountJpy;
        if (typeof t.realizedPnlJpy === "number") {
          realizedPnlJpy += t.realizedPnlJpy;
        }
      }
    }

    return {
      buyCount,
      sellCount,
      buyTotalJpy,
      sellTotalJpy,
      realizedPnlJpy,
    };
  }, [filteredTrades]);

  const hasActiveFilters =
    sideFilter !== "ALL" ||
    marketFilter !== "ALL" ||
    accountFilter !== "ALL" ||
    effectiveYear !== "ALL" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    query.trim() !== "";

  const resetFilters = () => {
    setSideFilter("ALL");
    setMarketFilter("ALL");
    setAccountFilter("ALL");
    setYearFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setQuery("");
    setPage(1);
  };

  const renderDesktopRow = (trade: Trade) => (
    <tr
      key={trade.id}
      onClick={() => setSelectedTrade(trade)}
      className="cursor-pointer transition-colors hover:bg-brand-soft/45"
    >
      <td className="tabular-nums px-4 py-3.5 text-ink-secondary">
        {formatDateJP(trade.tradeDate)}
      </td>
      <td className="px-4 py-3.5">
        <span
          className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
            trade.side === "BUY"
              ? "bg-brand-soft text-brand"
              : "bg-amber-50 text-amber-800"
          }`}
        >
          {SIDE_LABELS[trade.side]}
        </span>
      </td>
      <td className="px-4 py-3.5">
        <div className="flex items-center gap-1.5">
          {trade.market !== "FUND" && (
            <span className="font-mono text-xs font-semibold text-brand">
              {trade.symbol}
            </span>
          )}
          <span
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
              trade.market === "FUND"
                ? "bg-teal-50 text-teal-800"
                : "bg-subtle text-ink-secondary"
            }`}
          >
            {MARKET_LABELS[trade.market]}
          </span>
          <span className="rounded bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
            {ACCOUNT_LABELS[trade.accountType]}
          </span>
        </div>
        <div className="mt-0.5 font-medium text-ink">{trade.name}</div>
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-medium text-ink">
        {formatQuantity(trade.quantity, trade.market)}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right text-ink-secondary">
        <div>{formatCurrency(trade.price, trade.currency)}</div>
        {trade.fxRate && (
          <div className="text-[11px] text-ink-muted">
            @¥{trade.fxRate.toFixed(2)}
          </div>
        )}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right font-semibold text-ink">
        {formatJpy(trade.settlementAmountJpy)}
      </td>
      <td className="tabular-nums whitespace-nowrap px-4 py-3.5 text-right">
        {typeof trade.realizedPnlJpy === "number" ? (
          <span
            className={`font-semibold ${
              trade.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            {formatJpy(trade.realizedPnlJpy, true)}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        )}
      </td>
    </tr>
  );

  const renderMobileCard = (trade: Trade) => (
    <button
      key={trade.id}
      type="button"
      onClick={() => setSelectedTrade(trade)}
      className="block w-full rounded-xl border border-hairline bg-card p-4 text-left shadow-2xs transition-colors active:bg-subtle/60"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          <span className="tabular-nums font-medium text-ink-secondary">
            {formatDateJP(trade.tradeDate)}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              trade.side === "BUY"
                ? "bg-brand-soft text-brand"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {SIDE_LABELS[trade.side]}
          </span>
          <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
            {ACCOUNT_LABELS[trade.accountType]}
          </span>
        </div>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
            trade.market === "FUND"
              ? "bg-teal-50 text-teal-800"
              : "text-ink-muted"
          }`}
        >
          {MARKET_LABELS[trade.market]}
        </span>
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          {trade.market !== "FUND" && (
            <span className="mr-1.5 font-mono text-xs font-semibold text-brand">
              {trade.symbol}
            </span>
          )}
          <span className="text-sm font-semibold text-ink">{trade.name}</span>
        </div>
        <div className="tabular-nums shrink-0 text-sm font-bold text-ink">
          {formatJpy(trade.settlementAmountJpy)}
        </div>
      </div>

      <div className="tabular-nums mt-2 flex items-center justify-between border-t border-hairline pt-2 text-xs text-ink-secondary">
        <span>
          {formatQuantity(trade.quantity, trade.market)} ×{" "}
          {formatCurrency(trade.price, trade.currency)}
          {trade.fxRate ? ` (@¥${trade.fxRate.toFixed(1)})` : ""}
        </span>
        {typeof trade.realizedPnlJpy === "number" && (
          <span
            className={`font-semibold ${
              trade.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            損益 {formatJpy(trade.realizedPnlJpy, true)}
          </span>
        )}
      </div>
    </button>
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
            売買記録
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            約定履歴の確認・年別や期間指定での絞り込み・受渡金額や実現損益の内訳を確認できます。
          </p>
        </div>
        <Link
          id="trades-go-import"
          href="/import?kind=SBI_TRADES"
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
          約定履歴CSVを取り込む
        </Link>
      </div>

      {/* Summary Strip */}
      <section
        aria-label="売買記録サマリー"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">表示件数</div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {filteredTrades.length} 件
          </div>
          <div className="tabular-nums mt-1 text-xs text-ink-muted">
            買付 {summary.buyCount} / 売却 {summary.sellCount}
          </div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            買付合計（円換算）
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {formatJpy(summary.buyTotalJpy)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">受渡金額ベース</div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            売却合計（円換算）
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-ink">
            {formatJpy(summary.sellTotalJpy)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">受渡金額ベース</div>
        </div>

        <div className="rounded-xl border border-hairline bg-card p-4 shadow-2xs">
          <div className="text-xs font-medium text-ink-muted">
            実現損益（売却分）
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${
              summary.realizedPnlJpy > 0
                ? "text-gain"
                : summary.realizedPnlJpy < 0
                  ? "text-loss"
                  : "text-ink"
            }`}
          >
            {formatJpy(summary.realizedPnlJpy, true)}
          </div>
          <div className="mt-1 text-xs text-ink-muted">記録済み損益の合計</div>
        </div>
      </section>

      {/* Filters */}
      <section
        aria-label="売買記録の絞り込み"
        className="space-y-3 rounded-xl border border-hairline bg-card p-3.5 shadow-2xs sm:p-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="売買区分フィルタ"
              className="inline-flex rounded-lg bg-subtle p-1"
            >
              {(["ALL", "BUY", "SELL"] as const).map((side) => (
                <button
                  key={side}
                  id={`filter-side-${side.toLowerCase()}`}
                  type="button"
                  onClick={() => {
                    setSideFilter(side);
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    sideFilter === side
                      ? "bg-card text-ink shadow-2xs"
                      : "text-ink-secondary hover:text-ink"
                  }`}
                >
                  {side === "ALL" ? "すべて" : SIDE_LABELS[side]}
                </button>
              ))}
            </div>

            <select
              id="trades-filter-year"
              aria-label="年フィルタ"
              value={effectiveYear}
              onChange={(e) => {
                setYearFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての年</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}年
                </option>
              ))}
            </select>

            <select
              id="trades-filter-market"
              aria-label="市場フィルタ"
              value={marketFilter}
              onChange={(e) => {
                setMarketFilter(e.target.value as "ALL" | Market);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての資産</option>
              <option value="JP">日本株</option>
              <option value="US">米国株</option>
              <option value="FUND">投資信託</option>
            </select>

            <select
              id="trades-filter-account"
              aria-label="口座区分フィルタ"
              value={accountFilter}
              onChange={(e) => {
                setAccountFilter(e.target.value as "ALL" | AccountType);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value="ALL">すべての口座</option>
              <option value="SPECIFIC">特定口座</option>
              <option value="NISA_GROWTH">NISA（成長投資枠）</option>
              <option value="NISA_TSUMITATE">NISA（つみたて）</option>
              <option value="NISA_LEGACY">旧NISA・旧つみたてNISA</option>
              <option value="GENERAL">一般口座</option>
            </select>
          </div>

          <div className="relative w-full lg:w-64">
            <input
              id="search-trades"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="銘柄コード・名前・メモ検索..."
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

        {/* Date Range, Display Mode & Page Size Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink-muted">期間指定:</span>
            <input
              id="trades-date-from"
              type="date"
              aria-label="開始日"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="tabular-nums rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs text-ink focus:border-brand focus:outline-none"
            />
            <span className="text-ink-muted">〜</span>
            <input
              id="trades-date-to"
              type="date"
              aria-label="終了日"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="tabular-nums rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs text-ink focus:border-brand focus:outline-none"
            />
            {hasActiveFilters && (
              <button
                type="button"
                id="trades-reset-filters"
                onClick={resetFilters}
                className="rounded-md px-2 py-1 text-xs font-semibold text-brand hover:bg-brand-soft"
              >
                条件クリア
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="表示形式"
              className="inline-flex rounded-lg bg-subtle p-0.5"
            >
              <button
                type="button"
                id="trades-view-flat"
                onClick={() => setDisplayMode("flat")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  displayMode === "flat"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                一覧
              </button>
              <button
                type="button"
                id="trades-view-monthly"
                onClick={() => setDisplayMode("monthly")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  displayMode === "monthly"
                    ? "bg-card text-brand shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                月別グループ
              </button>
            </div>

            <select
              id="trades-page-size"
              aria-label="表示件数"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as PageSizeOption);
                setPage(1);
              }}
              className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-[11px] font-medium text-ink focus:border-brand focus:outline-none"
            >
              <option value={30}>30件ずつ</option>
              <option value={50}>50件ずつ</option>
              <option value={100}>100件ずつ</option>
              <option value={0}>全件表示</option>
            </select>
          </div>
        </div>
      </section>

      {/* Trade List */}
      {filteredTrades.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card px-6 py-12 text-center">
          <p className="text-sm font-medium text-ink">
            条件に一致する売買記録がありません。
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            検索条件や期間指定をクリアするか、CSVインポート画面から約定履歴を取り込んでください。
          </p>
        </div>
      ) : displayMode === "monthly" ? (
        <div className="space-y-4">
          {monthlyGroups.map((group) => (
            <section
              key={group.monthKey}
              className="overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline bg-subtle/70 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-ink">{group.label}</span>
                  <span className="tabular-nums rounded bg-card px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                    {group.trades.length}件
                  </span>
                </div>
                <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-secondary">
                  {group.buyTotalJpy > 0 && (
                    <span>
                      買付 <strong className="text-ink">{formatJpy(group.buyTotalJpy)}</strong>
                    </span>
                  )}
                  {group.sellTotalJpy > 0 && (
                    <span>
                      売却 <strong className="text-ink">{formatJpy(group.sellTotalJpy)}</strong>
                    </span>
                  )}
                  {group.realizedPnlJpy !== 0 && (
                    <span>
                      損益{" "}
                      <strong
                        className={
                          group.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
                        }
                      >
                        {formatJpy(group.realizedPnlJpy, true)}
                      </strong>
                    </span>
                  )}
                </div>
              </div>

              {/* Desktop rows */}
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse text-left text-sm">
                  <tbody className="divide-y divide-hairline">
                    {group.trades.map(renderDesktopRow)}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards inside group */}
              <div className="space-y-2 p-2.5 lg:hidden">
                {group.trades.map(renderMobileCard)}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-xl border border-hairline bg-card shadow-2xs lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline bg-subtle/60 text-xs font-semibold text-ink-secondary">
                    <th className="px-4 py-3">約定日</th>
                    <th className="px-4 py-3">区分</th>
                    <th className="px-4 py-3">銘柄</th>
                    <th className="px-4 py-3 text-right">数量</th>
                    <th className="px-4 py-3 text-right">約定単価</th>
                    <th className="px-4 py-3 text-right">受渡金額（円換算）</th>
                    <th className="px-4 py-3 text-right">実現損益</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {paginatedTrades.map(renderDesktopRow)}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Ledger Cards */}
          <div className="space-y-2.5 lg:hidden">
            {paginatedTrades.map(renderMobileCard)}
          </div>
        </>
      )}

      {/* Pagination Bar */}
      {filteredTrades.length > 0 && totalPages > 1 && (
        <nav
          aria-label="売買記録のページ移動"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-card px-4 py-3 text-xs shadow-2xs"
        >
          <span className="tabular-nums text-ink-secondary">
            {filteredTrades.length}件中{" "}
            <strong className="text-ink">
              {(currentPage - 1) * pageSize + 1}〜
              {Math.min(currentPage * pageSize, filteredTrades.length)}件
            </strong>{" "}
            を表示（{currentPage} / {totalPages}ページ）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40"
            >
              ← 前へ
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-hairline bg-card px-3 py-1.5 font-semibold text-ink-secondary transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40"
            >
              次へ →
            </button>
          </div>
        </nav>
      )}

      {/* Trade Detail Modal */}
      {selectedTrade && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-ink/35 backdrop-blur-[1px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trade-detail-title"
          onClick={closeDetail}
        >
          <div
            className="max-h-[88vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card p-5 shadow-xl sm:max-w-lg sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-semibold ${
                      selectedTrade.side === "BUY"
                        ? "bg-brand-soft text-brand"
                        : "bg-amber-50 text-amber-800"
                    }`}
                  >
                    {SIDE_LABELS[selectedTrade.side]}
                  </span>
                  {selectedTrade.market !== "FUND" && (
                    <span className="font-mono text-xs font-bold text-brand">
                      {selectedTrade.symbol}
                    </span>
                  )}
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      selectedTrade.market === "FUND"
                        ? "bg-teal-50 text-teal-800"
                        : "bg-subtle text-ink-secondary"
                    }`}
                  >
                    {MARKET_LABELS[selectedTrade.market]}
                  </span>
                  <span className="rounded bg-subtle px-1.5 py-0.5 text-[11px] text-ink-secondary">
                    {ACCOUNT_LABELS[selectedTrade.accountType]}
                  </span>
                </div>
                <h2
                  id="trade-detail-title"
                  className="mt-1.5 text-lg font-bold text-ink"
                >
                  {selectedTrade.name}
                </h2>
              </div>
              <button
                type="button"
                id="close-trade-detail"
                onClick={() => setSelectedTrade(null)}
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

            <dl className="tabular-nums mt-4 divide-y divide-hairline text-sm">
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">約定日</dt>
                <dd className="font-medium text-ink">
                  {formatDateJP(selectedTrade.tradeDate)}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">受渡日</dt>
                <dd className="font-medium text-ink">
                  {selectedTrade.settlementDate
                    ? formatDateJP(selectedTrade.settlementDate)
                    : "—"}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">
                  {selectedTrade.market === "FUND"
                    ? "約定口数 × 基準価額（1万口）"
                    : "数量 × 約定単価"}
                </dt>
                <dd className="font-medium text-ink">
                  {formatQuantity(selectedTrade.quantity, selectedTrade.market)}{" "}
                  ×{" "}
                  {formatCurrency(selectedTrade.price, selectedTrade.currency)}
                </dd>
              </div>
              {selectedTrade.fxRate && (
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">適用為替レート</dt>
                  <dd className="font-medium text-ink">
                    1 USD = ¥{selectedTrade.fxRate.toFixed(2)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">手数料 / 税額</dt>
                <dd className="font-medium text-ink-secondary">
                  {formatCurrency(selectedTrade.fee, selectedTrade.currency)} /{" "}
                  {formatCurrency(selectedTrade.tax, selectedTrade.currency)}
                </dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">受渡金額（円換算）</dt>
                <dd className="font-bold text-ink">
                  {formatJpy(selectedTrade.settlementAmountJpy)}
                </dd>
              </div>
              {typeof selectedTrade.realizedPnlJpy === "number" && (
                <div className="flex justify-between py-2.5">
                  <dt className="text-ink-muted">実現損益</dt>
                  <dd
                    className={`font-bold ${
                      selectedTrade.realizedPnlJpy >= 0
                        ? "text-gain"
                        : "text-loss"
                    }`}
                  >
                    {formatJpy(selectedTrade.realizedPnlJpy, true)}
                  </dd>
                </div>
              )}
              <div className="flex justify-between py-2.5">
                <dt className="text-ink-muted">取込元</dt>
                <dd className="text-xs font-medium text-ink-secondary">
                  {selectedTrade.source}
                </dd>
              </div>
            </dl>

            {selectedTrade.memo && (
              <div className="mt-4 rounded-xl bg-subtle/70 p-3.5 text-xs">
                <div className="font-semibold text-ink-secondary">メモ</div>
                <p className="mt-1 leading-relaxed text-ink">
                  {selectedTrade.memo}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
