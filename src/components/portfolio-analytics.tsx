"use client";

import { useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  MARKET_LABELS,
  evaluateHolding,
  estimateHoldingDividend,
  formatJpyMasked,
  formatPercent,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import type {
  DividendForecast,
  DividendRecord,
  Holding,
  Trade,
} from "@/lib/types";
import { PortfolioHeatmap } from "./portfolio-heatmap";

type AllocationTab =
  | "market"
  | "account"
  | "currency"
  | "sector"
  | "symbol"
  | "yield";

type AnalyticsVisualMode = "donut" | "heatmap";

interface AllocationSlice {
  key: string;
  label: string;
  valueJpy: number;
  ratio: number;
  count: number;
  color: string;
}

const SLICE_PALETTE = [
  "#0f766e", // teal-700
  "#2563eb", // blue-600
  "#d97706", // amber-600
  "#7c3aed", // violet-600
  "#059669", // emerald-600
  "#e11d48", // rose-600
  "#0284c7", // sky-600
  "#64748b", // slate-500 (for "その他")
];

interface PortfolioAnalyticsProps {
  holdings: Holding[];
  trades: Trade[];
  dividends: DividendRecord[];
  dividendForecasts: Record<string, DividendForecast>;
  usdJpyRate: number;
  usdJpyPrevClose?: number | null;
  derivedFxMap: Map<string, number>;
  totalCostJpy: number;
  totalValueJpy: number;
  totalPnlJpy: number;
  privacyMode: boolean;
  unclassifiedSectorCount?: number;
  onAutoFillSectors?: () => void;
  isAutoFillingSectors?: boolean;
  onSelectSymbol?: (symbolKey: string) => void;
}

const TAB_LABELS: { id: AllocationTab; label: string }[] = [
  { id: "market", label: "資産区分" },
  { id: "account", label: "口座区分" },
  { id: "currency", label: "通貨" },
  { id: "sector", label: "セクター" },
  { id: "symbol", label: "個別" },
  { id: "yield", label: "利回り" },
];

export function PortfolioAnalytics({
  holdings,
  trades,
  dividends,
  dividendForecasts,
  usdJpyRate,
  usdJpyPrevClose,
  derivedFxMap,
  totalCostJpy,
  totalValueJpy,
  totalPnlJpy,
  privacyMode,
  unclassifiedSectorCount = 0,
  onAutoFillSectors,
  isAutoFillingSectors = false,
  onSelectSymbol,
}: PortfolioAnalyticsProps) {
  const [visualMode, setVisualMode] = useState<AnalyticsVisualMode>("donut");
  const [activeTab, setActiveTab] = useState<AllocationTab>("market");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [symbolThreshold, setSymbolThreshold] = useState(5);

  const totalReturnStats = useMemo(() => {
    let realizedPnlJpy = 0;
    let realizedCount = 0;
    for (const t of trades) {
      if (
        typeof t.realizedPnlJpy === "number" &&
        Number.isFinite(t.realizedPnlJpy)
      ) {
        realizedPnlJpy += t.realizedPnlJpy;
        realizedCount += 1;
      }
    }

    let receivedDividendsJpy = 0;
    for (const d of dividends) {
      if (typeof d.netAmountJpy === "number" && Number.isFinite(d.netAmountJpy)) {
        receivedDividendsJpy += d.netAmountJpy;
      }
    }

    const totalReturnJpy = totalPnlJpy + realizedPnlJpy + receivedDividendsJpy;
    const totalReturnRatio = totalCostJpy > 0 ? totalReturnJpy / totalCostJpy : 0;

    return {
      unrealizedPnlJpy: totalPnlJpy,
      realizedPnlJpy,
      realizedCount,
      receivedDividendsJpy,
      dividendCount: dividends.length,
      totalReturnJpy,
      totalReturnRatio,
    };
  }, [trades, dividends, totalPnlJpy, totalCostJpy]);

  const slices = useMemo<AllocationSlice[]>(() => {
    if (holdings.length === 0) return [];

    const buckets = new Map<
      string,
      { label: string; valueJpy: number; count: number }
    >();

    for (const h of holdings) {
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      if (val.marketValueJpy <= 0) continue;

      let key: string;
      let label: string;

      if (activeTab === "market") {
        key = h.market;
        label = MARKET_LABELS[h.market];
      } else if (activeTab === "account") {
        key = h.accountType;
        label = ACCOUNT_LABELS[h.accountType];
      } else if (activeTab === "currency") {
        key = h.currency;
        label = h.currency === "USD" ? "米ドル (USD)" : "日本円 (JPY)";
      } else if (activeTab === "sector") {
        const rawSector = h.sector?.trim();
        key = rawSector || "未分類";
        label = rawSector || "未分類";
      } else if (activeTab === "symbol") {
        key = getDividendSymbolKey(h);
        label = h.name || h.symbol;
      } else {
        const forecast =
          dividendForecasts[getDividendSymbolKey(h)];
        const yieldRatio =
          forecast && forecast.annualDividendPerShare > 0
            ? estimateHoldingDividend(
                h,
                forecast.annualDividendPerShare,
                usdJpyRate,
                acqFx?.rate,
              ).yieldOnMarketNet
            : null;

        if (yieldRatio === null || yieldRatio <= 0) {
          key = "__NO_YIELD__";
          label = "利回り未設定";
        } else {
          const yieldPercent = yieldRatio * 100;
          const bandStart = Math.floor(yieldPercent);
          key = `${bandStart}`;
          label = `${bandStart}–${bandStart + 1}%未満`;
        }
      }

      const prev = buckets.get(key);
      if (prev) {
        prev.valueJpy += val.marketValueJpy;
        prev.count += 1;
      } else {
        buckets.set(key, {
          label,
          valueJpy: val.marketValueJpy,
          count: 1,
        });
      }
    }

    const sorted = Array.from(buckets.entries())
      .map(([key, item]) => ({ key, ...item }))
      .sort((a, b) => b.valueJpy - a.valueJpy);

    const total = sorted.reduce((acc, s) => acc + s.valueJpy, 0);
    if (total <= 0) return [];

    // Cap to 7 primary slices + "その他" when sector list is long
    const MAX_PRIMARY = 7;
    const grouped =
      activeTab === "symbol"
        ? [
            ...sorted.filter(
              (item) => item.valueJpy / total * 100 >= symbolThreshold,
            ),
            sorted
              .filter(
                (item) => item.valueJpy / total * 100 < symbolThreshold,
              )
              .reduce(
                (acc, item) => ({
                  key: "__OTHER__",
                  label: "その他",
                  valueJpy: acc.valueJpy + item.valueJpy,
                  count: acc.count + item.count,
                }),
                { key: "__OTHER__", label: "その他", valueJpy: 0, count: 0 },
              ),
          ].filter((item) => item.valueJpy > 0)
        : sorted.length > MAX_PRIMARY + 1
        ? [
            ...sorted.slice(0, MAX_PRIMARY),
            sorted.slice(MAX_PRIMARY).reduce(
              (acc, item) => ({
                key: "__OTHER__",
                label: "その他",
                valueJpy: acc.valueJpy + item.valueJpy,
                count: acc.count + item.count,
              }),
              { key: "__OTHER__", label: "その他", valueJpy: 0, count: 0 },
            ),
          ]
        : sorted;

    return grouped.map((item, idx) => ({
      ...item,
      ratio: item.valueJpy / total,
      color: SLICE_PALETTE[idx % SLICE_PALETTE.length],
    }));
  }, [
    holdings,
    usdJpyRate,
    derivedFxMap,
    activeTab,
    dividendForecasts,
    symbolThreshold,
  ]);

  const activeSlice = useMemo(() => {
    if (!hoveredKey) return null;
    return slices.find((s) => s.key === hoveredKey) ?? null;
  }, [slices, hoveredKey]);

  // SVG Donut geometry
  const radius = 58;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  const donutSegments = useMemo(() => {
    const segments: Array<
      AllocationSlice & { dashArray: string; dashOffset: number }
    > = [];
    let offset = 0;
    for (const slice of slices) {
      const segLen = slice.ratio * circumference;
      segments.push({
        ...slice,
        dashArray: `${Math.max(0, segLen - 1.2)} ${circumference}`,
        dashOffset: -offset,
      });
      offset += segLen;
    }
    return segments;
  }, [slices, circumference]);

  const breakdownMaxAbs = Math.max(
    1,
    Math.abs(totalReturnStats.unrealizedPnlJpy),
    Math.abs(totalReturnStats.realizedPnlJpy),
    Math.abs(totalReturnStats.receivedDividendsJpy),
  );

  if (holdings.length === 0 && trades.length === 0 && dividends.length === 0) {
    return null;
  }

  return (
    <section className="rounded-xl border border-hairline bg-card shadow-2xs">
      <div className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold tracking-wider text-ink-muted">
            ポートフォリオ分析
          </h2>
          <span className="hidden rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-ink-secondary sm:inline">
            トータルリターン・構成比・ヒートマップ
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsCollapsed((prev) => !prev)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
        >
          {isCollapsed ? "展開する" : "折りたたむ"}
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-transform ${isCollapsed ? "" : "rotate-180"}`}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>

      {!isCollapsed && (
        <div className="grid grid-cols-1 gap-4 border-t border-hairline p-4 sm:p-5 lg:grid-cols-12">
          {/* Left: Total Return Breakdown */}
          <div className="flex flex-col justify-between rounded-xl border border-hairline bg-subtle/45 p-4 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink-muted">
                  トータルリターン（含み＋実現＋配当）
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                    totalReturnStats.totalReturnJpy >= 0
                      ? "bg-gain-bg text-gain"
                      : "bg-loss-bg text-loss"
                  }`}
                >
                  {formatPercent(totalReturnStats.totalReturnRatio)}
                </span>
              </div>

              <div
                className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${
                  totalReturnStats.totalReturnJpy >= 0
                    ? "text-gain"
                    : "text-loss"
                }`}
              >
                {formatJpyMasked(
                  totalReturnStats.totalReturnJpy,
                  privacyMode,
                  true,
                )}
              </div>
              <p className="mt-1 text-[11px] text-ink-muted">
                現在保有の評価損益に、これまでの実現損益と税引後受取配当を加算した総合損益
              </p>
            </div>

            <div className="mt-4 space-y-3 border-t border-hairline pt-3.5">
              {/* Unrealized PnL */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-ink-secondary">
                    <span className="h-2 w-2 rounded-full bg-teal-600" />
                    評価損益（含み）
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      totalReturnStats.unrealizedPnlJpy >= 0
                        ? "text-gain"
                        : "text-loss"
                    }`}
                  >
                    {formatJpyMasked(
                      totalReturnStats.unrealizedPnlJpy,
                      privacyMode,
                      true,
                    )}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className={`h-full rounded-full ${
                      totalReturnStats.unrealizedPnlJpy >= 0
                        ? "bg-teal-600"
                        : "bg-loss"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        (Math.abs(totalReturnStats.unrealizedPnlJpy) /
                          breakdownMaxAbs) *
                          100,
                      )}%`,
                    }}
                  />
                </div>
              </div>

              {/* Realized PnL */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-ink-secondary">
                    <span className="h-2 w-2 rounded-full bg-blue-600" />
                    累計実現損益
                    <span className="text-[10px] text-ink-muted">
                      ({totalReturnStats.realizedCount}件)
                    </span>
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      totalReturnStats.realizedPnlJpy >= 0
                        ? "text-gain"
                        : "text-loss"
                    }`}
                  >
                    {formatJpyMasked(
                      totalReturnStats.realizedPnlJpy,
                      privacyMode,
                      true,
                    )}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className={`h-full rounded-full ${
                      totalReturnStats.realizedPnlJpy >= 0
                        ? "bg-blue-600"
                        : "bg-loss"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        (Math.abs(totalReturnStats.realizedPnlJpy) /
                          breakdownMaxAbs) *
                          100,
                      )}%`,
                    }}
                  />
                </div>
              </div>

              {/* Received Dividends */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-ink-secondary">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    累計受取配当（税引後）
                    <span className="text-[10px] text-ink-muted">
                      ({totalReturnStats.dividendCount}件)
                    </span>
                  </span>
                  <span className="font-semibold text-gain tabular-nums">
                    {formatJpyMasked(
                      totalReturnStats.receivedDividendsJpy,
                      privacyMode,
                      true,
                    )}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-amber-500"
                    style={{
                      width: `${Math.min(
                        100,
                        (Math.abs(totalReturnStats.receivedDividendsJpy) /
                          breakdownMaxAbs) *
                          100,
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right: Allocation Donut Chart / Heatmap */}
          <div className="flex flex-col rounded-xl border border-hairline bg-subtle/45 p-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="可視化モード切替"
                  className="inline-flex rounded-lg border border-hairline bg-card p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    id="analytics-visual-donut"
                    onClick={() => setVisualMode("donut")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      visualMode === "donut"
                        ? "bg-brand text-white"
                        : "text-ink-secondary hover:bg-subtle hover:text-ink"
                    }`}
                  >
                    構成比
                  </button>
                  <button
                    type="button"
                    id="analytics-visual-heatmap"
                    onClick={() => setVisualMode("heatmap")}
                    className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                      visualMode === "heatmap"
                        ? "bg-brand text-white"
                        : "text-ink-secondary hover:bg-subtle hover:text-ink"
                    }`}
                  >
                    ヒートマップ
                  </button>
                </div>

                {visualMode === "donut" &&
                  activeTab === "sector" &&
                  unclassifiedSectorCount > 0 &&
                  onAutoFillSectors && (
                    <button
                      type="button"
                      disabled={isAutoFillingSectors}
                      onClick={onAutoFillSectors}
                      className="rounded-md border border-brand/30 bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
                    >
                      {isAutoFillingSectors
                        ? "セクター取得中..."
                        : `未分類(${unclassifiedSectorCount}件)を自動補完`}
                    </button>
                  )}
                {visualMode === "donut" && activeTab === "symbol" && (
                  <label className="flex items-center gap-1 text-[10px] text-ink-muted">
                    未満をその他:
                    <select
                      value={symbolThreshold}
                      onChange={(event) =>
                        setSymbolThreshold(Number(event.target.value))
                      }
                      className="rounded-md border border-hairline bg-card px-1.5 py-1 text-[10px] text-ink"
                      aria-label="個別銘柄のその他集約閾値"
                    >
                      <option value={3}>3%</option>
                      <option value={5}>5%</option>
                      <option value={10}>10%</option>
                    </select>
                  </label>
                )}
              </div>

              {visualMode === "donut" && (
                <div className="inline-flex flex-wrap rounded-lg border border-hairline bg-card p-0.5">
                  {TAB_LABELS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(tab.id);
                        setHoveredKey(null);
                      }}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        activeTab === tab.id
                          ? "bg-brand text-white"
                          : "text-ink-secondary hover:bg-subtle hover:text-ink"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {visualMode === "heatmap" ? (
              <PortfolioHeatmap
                holdings={holdings}
                usdJpyRate={usdJpyRate}
                usdJpyPrevClose={usdJpyPrevClose}
                derivedFxMap={derivedFxMap}
                privacyMode={privacyMode}
                onSelectSymbol={onSelectSymbol}
              />
            ) : slices.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-10 text-xs text-ink-muted">
                保有データがないため構成比を表示できません。
              </div>
            ) : (
              <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row sm:items-center">
                {/* SVG Donut */}
                <div className="relative h-40 w-40 shrink-0">
                  <svg
                    viewBox="0 0 160 160"
                    className="h-full w-full -rotate-90"
                    aria-label="ポートフォリオ構成比グラフ"
                  >
                    <circle
                      cx="80"
                      cy="80"
                      r={radius}
                      fill="none"
                      stroke="var(--border-hairline)"
                      strokeWidth={strokeWidth}
                      opacity={0.5}
                    />
                    {donutSegments.map((seg) => {
                      const isActive =
                        hoveredKey === null || hoveredKey === seg.key;
                      return (
                        <circle
                          key={seg.key}
                          cx="80"
                          cy="80"
                          r={radius}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth={
                            hoveredKey === seg.key ? strokeWidth + 3 : strokeWidth
                          }
                          strokeDasharray={seg.dashArray}
                          strokeDashoffset={seg.dashOffset}
                          opacity={isActive ? 1 : 0.35}
                          className="cursor-pointer transition-all duration-150"
                          onMouseEnter={() => setHoveredKey(seg.key)}
                          onMouseLeave={() => setHoveredKey(null)}
                          onClick={() =>
                            setHoveredKey((prev) =>
                              prev === seg.key ? null : seg.key,
                            )
                          }
                        />
                      );
                    })}
                  </svg>

                  {/* Center label */}
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
                    <span className="max-w-[92px] truncate text-[10px] font-medium text-ink-muted">
                      {activeSlice ? activeSlice.label : "評価額合計"}
                    </span>
                    <span className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                      {activeSlice
                        ? `${(activeSlice.ratio * 100).toFixed(1)}%`
                        : `${slices.length}区分`}
                    </span>
                    <span className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                      {formatJpyMasked(
                        activeSlice ? activeSlice.valueJpy : totalValueJpy,
                        privacyMode,
                      )}
                    </span>
                  </div>
                </div>

                {/* Legend */}
                <div className="w-full flex-1 space-y-1.5">
                  {slices.map((slice) => {
                    const isSelected = hoveredKey === slice.key;
                    return (
                      <button
                        key={slice.key}
                        type="button"
                        onMouseEnter={() => setHoveredKey(slice.key)}
                        onMouseLeave={() => setHoveredKey(null)}
                        onClick={() =>
                          setHoveredKey((prev) =>
                            prev === slice.key ? null : slice.key,
                          )
                        }
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${
                          isSelected
                            ? "bg-card ring-1 ring-hairline"
                            : "hover:bg-card/80"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-sm"
                            style={{ backgroundColor: slice.color }}
                          />
                          <span className="truncate text-xs font-medium text-ink">
                            {slice.label}
                          </span>
                          <span className="shrink-0 text-[10px] text-ink-muted">
                            ({slice.count})
                          </span>
                        </div>
                        <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
                          <span className="text-xs font-semibold text-ink">
                            {(slice.ratio * 100).toFixed(1)}%
                          </span>
                          <span className="w-24 text-right text-[11px] text-ink-muted">
                            {formatJpyMasked(slice.valueJpy, privacyMode)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
