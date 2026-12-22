"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatDateJP, formatJpyMasked, formatPercent } from "@/lib/format";
import { TRADE_REVIEW_LABELS, summarizeTradeReviews } from "@/lib/journal";
import type { Trade } from "@/lib/types";

export interface TagPerformanceStat {
  tag: string;
  totalCount: number;
  buyCount: number;
  sellCount: number;
  buyAmountJpy: number;
  realizedCount: number;
  winCount: number;
  lossCount: number;
  winRate: number | null;
  realizedPnlJpy: number;
}

export interface TradePerformanceSummary {
  totalTrades: number;
  buyCount: number;
  sellCount: number;
  closedWithPnlCount: number;
  winCount: number;
  lossCount: number;
  winRate: number | null;
  grossProfitJpy: number;
  grossLossAbsJpy: number;
  netRealizedPnlJpy: number;
  profitFactor: number | null; // Infinity when wins > 0 and losses === 0
  avgWinJpy: number | null;
  avgLossJpy: number | null; // negative value
  payoffRatio: number | null;
  bestTrade: Trade | null;
  worstTrade: Trade | null;
  tagStats: TagPerformanceStat[];
}

export function analyzeTradePerformance(
  trades: Trade[],
  yearFilter = "ALL",
): TradePerformanceSummary {
  const scoped =
    yearFilter === "ALL"
      ? trades
      : trades.filter((t) => t.tradeDate.startsWith(yearFilter));

  let buyCount = 0;
  let sellCount = 0;
  let closedWithPnlCount = 0;
  let winCount = 0;
  let lossCount = 0;
  let grossProfitJpy = 0;
  let grossLossAbsJpy = 0;
  let bestTrade: Trade | null = null;
  let worstTrade: Trade | null = null;

  const tagMap = new Map<
    string,
    {
      buyCount: number;
      sellCount: number;
      buyAmountJpy: number;
      realizedCount: number;
      winCount: number;
      lossCount: number;
      realizedPnlJpy: number;
    }
  >();

  for (const t of scoped) {
    if (t.side === "BUY") {
      buyCount += 1;
    } else {
      sellCount += 1;
    }

    const hasPnl =
      typeof t.realizedPnlJpy === "number" && Number.isFinite(t.realizedPnlJpy);
    const pnl = hasPnl ? (t.realizedPnlJpy as number) : 0;

    if (hasPnl) {
      closedWithPnlCount += 1;
      if (pnl > 0) {
        winCount += 1;
        grossProfitJpy += pnl;
      } else if (pnl < 0) {
        lossCount += 1;
        grossLossAbsJpy += Math.abs(pnl);
      }

      if (!bestTrade || pnl > (bestTrade.realizedPnlJpy ?? -Infinity)) {
        bestTrade = t;
      }
      if (!worstTrade || pnl < (worstTrade.realizedPnlJpy ?? Infinity)) {
        worstTrade = t;
      }
    }

    for (const rawTag of t.tags ?? []) {
      const tag = rawTag.trim();
      if (!tag) continue;
      let entry = tagMap.get(tag);
      if (!entry) {
        entry = {
          buyCount: 0,
          sellCount: 0,
          buyAmountJpy: 0,
          realizedCount: 0,
          winCount: 0,
          lossCount: 0,
          realizedPnlJpy: 0,
        };
        tagMap.set(tag, entry);
      }
      if (t.side === "BUY") {
        entry.buyCount += 1;
        entry.buyAmountJpy += t.settlementAmountJpy;
      } else {
        entry.sellCount += 1;
      }
      if (hasPnl) {
        entry.realizedCount += 1;
        entry.realizedPnlJpy += pnl;
        if (pnl > 0) entry.winCount += 1;
        else if (pnl < 0) entry.lossCount += 1;
      }
    }
  }

  const decidedCount = winCount + lossCount;
  const winRate = decidedCount > 0 ? winCount / decidedCount : null;
  const netRealizedPnlJpy = grossProfitJpy - grossLossAbsJpy;
  const profitFactor =
    grossLossAbsJpy > 0
      ? grossProfitJpy / grossLossAbsJpy
      : grossProfitJpy > 0
        ? Number.POSITIVE_INFINITY
        : null;
  const avgWinJpy = winCount > 0 ? Math.round(grossProfitJpy / winCount) : null;
  const avgLossJpy =
    lossCount > 0 ? -Math.round(grossLossAbsJpy / lossCount) : null;
  const payoffRatio =
    avgWinJpy !== null && avgLossJpy !== null && Math.abs(avgLossJpy) > 0
      ? avgWinJpy / Math.abs(avgLossJpy)
      : null;

  const tagStats: TagPerformanceStat[] = Array.from(tagMap.entries())
    .map(([tag, s]) => {
      const tagDecided = s.winCount + s.lossCount;
      return {
        tag,
        totalCount: s.buyCount + s.sellCount,
        buyCount: s.buyCount,
        sellCount: s.sellCount,
        buyAmountJpy: s.buyAmountJpy,
        realizedCount: s.realizedCount,
        winCount: s.winCount,
        lossCount: s.lossCount,
        winRate: tagDecided > 0 ? s.winCount / tagDecided : null,
        realizedPnlJpy: s.realizedPnlJpy,
      };
    })
    .sort((a, b) => {
      if (a.realizedCount > 0 !== b.realizedCount > 0) {
        return a.realizedCount > 0 ? -1 : 1;
      }
      if (b.realizedPnlJpy !== a.realizedPnlJpy) {
        return b.realizedPnlJpy - a.realizedPnlJpy;
      }
      return b.totalCount - a.totalCount;
    });

  return {
    totalTrades: scoped.length,
    buyCount,
    sellCount,
    closedWithPnlCount,
    winCount,
    lossCount,
    winRate,
    grossProfitJpy,
    grossLossAbsJpy,
    netRealizedPnlJpy,
    profitFactor,
    avgWinJpy,
    avgLossJpy,
    payoffRatio,
    bestTrade:
      bestTrade && (bestTrade.realizedPnlJpy ?? 0) > 0 ? bestTrade : null,
    worstTrade:
      worstTrade && (worstTrade.realizedPnlJpy ?? 0) < 0 ? worstTrade : null,
    tagStats,
  };
}

interface TradePerformanceCardProps {
  trades: Trade[];
  privacyMode: boolean;
}

export function TradePerformanceCard({
  trades,
  privacyMode,
}: TradePerformanceCardProps) {
  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const t of trades) {
      const y = t.tradeDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [trades]);

  const [yearFilter, setYearFilter] = useState<string>("ALL");
  const effectiveYear =
    yearFilter === "ALL" || availableYears.includes(yearFilter)
      ? yearFilter
      : "ALL";

  const stats = useMemo(
    () => analyzeTradePerformance(trades, effectiveYear),
    [trades, effectiveYear],
  );

  const reviewSummary = useMemo(() => {
    const scoped =
      effectiveYear === "ALL"
        ? trades
        : trades.filter((t) => t.tradeDate.startsWith(effectiveYear));
    return summarizeTradeReviews(scoped);
  }, [trades, effectiveYear]);

  const maxTagAbsPnl = useMemo(
    () =>
      Math.max(
        1,
        ...stats.tagStats.map((item) => Math.abs(item.realizedPnlJpy)),
      ),
    [stats.tagStats],
  );

  return (
    <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-ink">
            トレード成績・戦略タグ分析
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            実現損益のある決済トレードから勝率・損益比（PF）と戦略タグごとの傾向を振り返ります
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="トレード分析の対象期間"
            value={effectiveYear}
            onChange={(e) => setYearFilter(e.target.value)}
            className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
          >
            <option value="ALL">全期間</option>
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {y}年
              </option>
            ))}
          </select>
          <Link
            href="/trades"
            className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
          >
            売買記録へ →
          </Link>
        </div>
      </div>

      {stats.totalTrades === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border-strong p-6 text-center text-xs text-ink-muted">
          売買記録がまだありません。CSVインポートまたは手動登録で売買と戦略タグを記録すると成績分析が表示されます。
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Realized Win Rate & PF Metrics */}
          <div className="space-y-3 rounded-xl border border-hairline bg-subtle/45 p-4 lg:col-span-5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink-secondary">
                決済パフォーマンス（損益記録 {stats.closedWithPnlCount}件）
              </span>
              <span className="tabular-nums text-[11px] text-ink-muted">
                全売買 {stats.totalTrades}件（買{stats.buyCount} / 売
                {stats.sellCount}）
              </span>
            </div>

            {stats.closedWithPnlCount === 0 ? (
              <div className="rounded-lg border border-hairline bg-card p-4 text-xs text-ink-muted">
                売却トレードの実現損益データがまだありません。売却登録時に実現損益を記録すると勝率・PFが集計されます。
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-hairline bg-card p-2.5">
                    <div className="text-[11px] text-ink-muted">勝率</div>
                    <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                      {stats.winRate !== null
                        ? `${(stats.winRate * 100).toFixed(1)}%`
                        : "—"}
                    </div>
                    <div className="tabular-nums text-[10px] text-ink-muted">
                      {stats.winCount}勝 {stats.lossCount}敗
                    </div>
                  </div>

                  <div className="rounded-lg border border-hairline bg-card p-2.5">
                    <div className="text-[11px] text-ink-muted">
                      PF (総益/総損)
                    </div>
                    <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                      {stats.profitFactor === null
                        ? "—"
                        : !Number.isFinite(stats.profitFactor)
                          ? "∞"
                          : stats.profitFactor.toFixed(2)}
                    </div>
                    <div className="tabular-nums text-[10px] text-ink-muted">
                      RR比{" "}
                      {stats.payoffRatio !== null
                        ? stats.payoffRatio.toFixed(2)
                        : "—"}
                    </div>
                  </div>

                  <div className="rounded-lg border border-hairline bg-card p-2.5">
                    <div className="text-[11px] text-ink-muted">純実現損益</div>
                    <div
                      className={`tabular-nums mt-1 text-base font-bold ${
                        stats.netRealizedPnlJpy >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {formatJpyMasked(
                        stats.netRealizedPnlJpy,
                        privacyMode,
                        true,
                      )}
                    </div>
                    <div className="text-[10px] text-ink-muted">税引前ベース</div>
                  </div>
                </div>

                {/* Win vs Loss Visual Bar */}
                <div className="space-y-1.5 rounded-lg border border-hairline bg-card p-3 text-xs">
                  <div className="tabular-nums flex items-center justify-between text-[11px]">
                    <span className="text-gain">
                      総利益:{" "}
                      <strong>
                        {formatJpyMasked(
                          stats.grossProfitJpy,
                          privacyMode,
                          true,
                        )}
                      </strong>
                      {stats.avgWinJpy !== null && (
                        <span className="ml-1 text-ink-muted">
                          (平均 {formatJpyMasked(stats.avgWinJpy, privacyMode, true)})
                        </span>
                      )}
                    </span>
                    <span className="text-loss">
                      総損失:{" "}
                      <strong>
                        {formatJpyMasked(
                          -stats.grossLossAbsJpy,
                          privacyMode,
                          true,
                        )}
                      </strong>
                      {stats.avgLossJpy !== null && (
                        <span className="ml-1 text-ink-muted">
                          (平均 {formatJpyMasked(stats.avgLossJpy, privacyMode, true)})
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex h-2 w-full overflow-hidden rounded-full bg-subtle">
                    {stats.grossProfitJpy + stats.grossLossAbsJpy > 0 && (
                      <>
                        <div
                          className="bg-gain"
                          style={{
                            width: `${
                              (stats.grossProfitJpy /
                                (stats.grossProfitJpy + stats.grossLossAbsJpy)) *
                              100
                            }%`,
                          }}
                        />
                        <div
                          className="bg-loss"
                          style={{
                            width: `${
                              (stats.grossLossAbsJpy /
                                (stats.grossProfitJpy + stats.grossLossAbsJpy)) *
                              100
                            }%`,
                          }}
                        />
                      </>
                    )}
                  </div>
                </div>

                {/* Best / Worst Trade Highlights */}
                {(stats.bestTrade || stats.worstTrade) && (
                  <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
                    {stats.bestTrade && (
                      <div className="rounded-lg border border-hairline bg-card px-3 py-2">
                        <div className="text-[10px] font-semibold text-gain">
                          最大利益トレード
                        </div>
                        <div className="mt-0.5 truncate font-semibold text-ink">
                          {stats.bestTrade.symbol
                            ? `${stats.bestTrade.symbol} `
                            : ""}
                          {stats.bestTrade.name}
                        </div>
                        <div className="tabular-nums flex items-center justify-between text-ink-muted">
                          <span>{formatDateJP(stats.bestTrade.tradeDate)}</span>
                          <strong className="text-gain">
                            {formatJpyMasked(
                              stats.bestTrade.realizedPnlJpy ?? 0,
                              privacyMode,
                              true,
                            )}
                          </strong>
                        </div>
                      </div>
                    )}
                    {stats.worstTrade && (
                      <div className="rounded-lg border border-hairline bg-card px-3 py-2">
                        <div className="text-[10px] font-semibold text-loss">
                          最大損失トレード
                        </div>
                        <div className="mt-0.5 truncate font-semibold text-ink">
                          {stats.worstTrade.symbol
                            ? `${stats.worstTrade.symbol} `
                            : ""}
                          {stats.worstTrade.name}
                        </div>
                        <div className="tabular-nums flex items-center justify-between text-ink-muted">
                          <span>
                            {formatDateJP(stats.worstTrade.tradeDate)}
                          </span>
                          <strong className="text-loss">
                            {formatJpyMasked(
                              stats.worstTrade.realizedPnlJpy ?? 0,
                              privacyMode,
                              true,
                            )}
                          </strong>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Right: Strategy Tag Breakdown */}
          <div className="flex flex-col rounded-xl border border-hairline bg-subtle/45 p-4 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-secondary">
                戦略タグ別の売買実績・損益（タグクリックで一覧絞り込み）
              </span>
              <span className="text-[11px] text-ink-muted">
                {stats.tagStats.length}タグ
              </span>
            </div>

            {stats.tagStats.length === 0 ? (
              <div className="mt-3 flex flex-1 items-center justify-center rounded-lg border border-dashed border-border-strong bg-card p-6 text-center text-xs text-ink-muted">
                まだ売買記録に戦略タグ（#押し目買い・#利益確定・#高配当など）が付与されていません。売買詳細や登録画面からタグを追加できます。
              </div>
            ) : (
              <div className="mt-3 space-y-2">
                {stats.tagStats.map((item) => {
                  const barPct =
                    item.realizedCount > 0
                      ? Math.max(
                          6,
                          Math.round(
                            (Math.abs(item.realizedPnlJpy) / maxTagAbsPnl) *
                              100,
                          ),
                        )
                      : 0;
                  return (
                    <Link
                      key={item.tag}
                      href={`/trades?tag=${encodeURIComponent(item.tag)}`}
                      className="block rounded-lg border border-hairline bg-card p-3 transition-colors hover:border-brand/40 hover:bg-brand-soft/30"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-brand-soft px-2.5 py-0.5 font-semibold text-brand">
                            #{item.tag}
                          </span>
                          <span className="tabular-nums text-[11px] text-ink-muted">
                            買付 {item.buyCount}件 / 売却 {item.sellCount}件
                          </span>
                          {item.winRate !== null && (
                            <span className="tabular-nums rounded bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
                              勝率 {formatPercent(item.winRate, false)} (
                              {item.winCount}勝{item.lossCount}敗)
                            </span>
                          )}
                        </div>

                        <div className="tabular-nums text-right">
                          {item.realizedCount > 0 ? (
                            <span
                              className={`font-bold ${
                                item.realizedPnlJpy >= 0
                                  ? "text-gain"
                                  : "text-loss"
                              }`}
                            >
                              実現{" "}
                              {formatJpyMasked(
                                item.realizedPnlJpy,
                                privacyMode,
                                true,
                              )}
                            </span>
                          ) : (
                            <span className="text-[11px] text-ink-muted">
                              累計買付{" "}
                              {formatJpyMasked(item.buyAmountJpy, privacyMode)}
                            </span>
                          )}
                        </div>
                      </div>

                      {item.realizedCount > 0 && (
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                          <div
                            className={`h-full rounded-full ${
                              item.realizedPnlJpy >= 0
                                ? "bg-teal-600"
                                : "bg-loss"
                            }`}
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {reviewSummary.sellCount > 0 && (
        <div
          className="mt-4 rounded-xl border border-hairline bg-subtle/40 p-3.5"
          data-testid="trade-review-summary"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-secondary">
              売却の振り返り（仮説の的中度）
            </h3>
            <span className="text-[11px] text-ink-muted">
              記録済み {reviewSummary.reviewedCount} / 売却{" "}
              {reviewSummary.sellCount}件
            </span>
          </div>
          {reviewSummary.reviewedCount === 0 ? (
            <p className="mt-2 text-[11px] text-ink-muted">
              売却記録の詳細から「仮説どおり／一部想定どおり／想定外」を記録すると、仮説の精度ごとの勝率を確認できます。
            </p>
          ) : (
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {reviewSummary.stats.map((stat) => (
                <div
                  key={stat.review}
                  className="tabular-nums rounded-lg bg-card p-2.5 text-xs"
                >
                  <div className="text-[11px] font-semibold text-ink-secondary">
                    {TRADE_REVIEW_LABELS[stat.review]}
                  </div>
                  <div className="mt-1 font-bold text-ink">{stat.count}件</div>
                  <div className="mt-0.5 text-[11px] text-ink-muted">
                    勝率{" "}
                    {stat.winRate !== null
                      ? formatPercent(stat.winRate, false)
                      : "—"}
                    {" ・ 実現 "}
                    <span
                      className={
                        stat.realizedPnlJpy >= 0 ? "text-gain" : "text-loss"
                      }
                    >
                      {formatJpyMasked(stat.realizedPnlJpy, privacyMode, true)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
