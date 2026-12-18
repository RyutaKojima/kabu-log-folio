"use client";

import { useMemo, useState } from "react";
import {
  evaluateHolding,
  evaluateHoldingDayChange,
  formatJpyMasked,
  formatPercent,
  getDividendSymbolKey,
  getHoldingAcquisitionFxRate,
} from "@/lib/format";
import type { Holding, Market } from "@/lib/types";

export type HeatmapMetric = "day_change" | "pnl_rate";

export interface HeatmapItem {
  key: string;
  symbol: string;
  name: string;
  market: Market;
  valueJpy: number;
  costJpy: number;
  pnlJpy: number;
  pnlRatio: number;
  dayPnlJpy: number | null;
  dayChangeRatio: number | null;
  weight: number;
}

export interface TreemapRect<T> {
  item: T;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Balanced binary-split treemap layout on normalized [0..width] x [0..height].
 * Produces clean, readable rectangular tiles proportional to `value`.
 */
export function computeTreemapLayout<T extends { valueJpy: number }>(
  items: T[],
  width: number,
  height: number,
): TreemapRect<T>[] {
  const positive = items
    .filter((it) => Number.isFinite(it.valueJpy) && it.valueJpy > 0)
    .sort((a, b) => b.valueJpy - a.valueJpy);

  if (positive.length === 0 || width <= 0 || height <= 0) return [];

  const result: TreemapRect<T>[] = [];

  function partition(
    slice: T[],
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    if (slice.length === 0) return;
    if (slice.length === 1) {
      result.push({ item: slice[0], x, y, w, h });
      return;
    }

    const total = slice.reduce((acc, s) => acc + s.valueJpy, 0);
    if (total <= 0) return;

    let running = 0;
    let splitIdx = 1;
    let bestDiff = Infinity;
    const half = total / 2;

    for (let i = 0; i < slice.length - 1; i += 1) {
      running += slice[i].valueJpy;
      const diff = Math.abs(running - half);
      if (diff < bestDiff) {
        bestDiff = diff;
        splitIdx = i + 1;
      }
    }

    const first = slice.slice(0, splitIdx);
    const second = slice.slice(splitIdx);
    const firstSum = first.reduce((acc, s) => acc + s.valueJpy, 0);
    const ratio = Math.min(0.92, Math.max(0.08, firstSum / total));

    if (w >= h) {
      const w1 = w * ratio;
      partition(first, x, y, w1, h);
      partition(second, x + w1, y, w - w1, h);
    } else {
      const h1 = h * ratio;
      partition(first, x, y, w, h1);
      partition(second, x, y + h1, w, h - h1);
    }
  }

  partition(positive, 0, 0, width, height);
  return result;
}

function getTileColors(
  ratio: number | null,
  metric: HeatmapMetric,
): { bg: string; text: string; subText: string } {
  if (ratio === null || !Number.isFinite(ratio)) {
    return {
      bg: "#475569",
      text: "#f8fafc",
      subText: "rgba(248, 250, 252, 0.78)",
    };
  }

  const fullScale = metric === "day_change" ? 0.03 : 0.25;
  const normalized = Math.max(-1, Math.min(1, ratio / fullScale));
  const absN = Math.abs(normalized);

  if (absN < 0.03) {
    return {
      bg: "#334155",
      text: "#f8fafc",
      subText: "rgba(248, 250, 252, 0.8)",
    };
  }

  if (normalized > 0) {
    if (absN >= 0.7) {
      return {
        bg: "#047857", // emerald-700
        text: "#ffffff",
        subText: "rgba(255, 255, 255, 0.86)",
      };
    }
    if (absN >= 0.32) {
      return {
        bg: "#0d9488", // teal-600
        text: "#ffffff",
        subText: "rgba(255, 255, 255, 0.86)",
      };
    }
    return {
      bg: "#115e59", // teal-800
      text: "#ecfdf5",
      subText: "rgba(236, 253, 245, 0.82)",
    };
  }

  if (absN >= 0.7) {
    return {
      bg: "#be123c", // rose-700
      text: "#ffffff",
      subText: "rgba(255, 255, 255, 0.86)",
    };
  }
  if (absN >= 0.32) {
    return {
      bg: "#e11d48", // rose-600
      text: "#ffffff",
      subText: "rgba(255, 255, 255, 0.86)",
    };
  }
  return {
    bg: "#881337", // rose-900
    text: "#fff1f2",
    subText: "rgba(255, 241, 242, 0.82)",
  };
}

interface PortfolioHeatmapProps {
  holdings: Holding[];
  usdJpyRate: number;
  usdJpyPrevClose?: number | null;
  derivedFxMap: Map<string, number>;
  privacyMode: boolean;
  onSelectSymbol?: (symbolKey: string) => void;
}

export function PortfolioHeatmap({
  holdings,
  usdJpyRate,
  usdJpyPrevClose,
  derivedFxMap,
  privacyMode,
  onSelectSymbol,
}: PortfolioHeatmapProps) {
  const [metric, setMetric] = useState<HeatmapMetric>("day_change");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const items = useMemo<HeatmapItem[]>(() => {
    const grouped = new Map<
      string,
      {
        symbol: string;
        name: string;
        market: Market;
        valueJpy: number;
        costJpy: number;
        dayPnlJpy: number;
        prevValForDayJpy: number;
        hasDay: boolean;
      }
    >();

    for (const h of holdings) {
      const key = getDividendSymbolKey(h);
      const acqFx = getHoldingAcquisitionFxRate(h, derivedFxMap);
      const val = evaluateHolding(h, usdJpyRate, acqFx?.rate);
      if (val.marketValueJpy <= 0) continue;

      const day = evaluateHoldingDayChange(h, usdJpyRate, usdJpyPrevClose);
      const existing = grouped.get(key);
      if (existing) {
        existing.valueJpy += val.marketValueJpy;
        existing.costJpy += val.costJpy;
        if (day) {
          existing.dayPnlJpy += day.dayPnlJpy;
          existing.prevValForDayJpy += val.marketValueJpy - day.dayPnlJpy;
          existing.hasDay = true;
        }
      } else {
        grouped.set(key, {
          symbol: h.market === "FUND" ? "" : h.symbol,
          name: h.name,
          market: h.market,
          valueJpy: val.marketValueJpy,
          costJpy: val.costJpy,
          dayPnlJpy: day ? day.dayPnlJpy : 0,
          prevValForDayJpy: day ? val.marketValueJpy - day.dayPnlJpy : 0,
          hasDay: Boolean(day),
        });
      }
    }

    const total = Array.from(grouped.values()).reduce(
      (sum, g) => sum + g.valueJpy,
      0,
    );
    if (total <= 0) return [];

    return Array.from(grouped.entries())
      .map(([key, g]) => {
        const pnlJpy = g.valueJpy - g.costJpy;
        const pnlRatio = g.costJpy > 0 ? pnlJpy / g.costJpy : 0;
        const dayChangeRatio =
          g.hasDay && g.prevValForDayJpy > 0
            ? g.dayPnlJpy / g.prevValForDayJpy
            : null;
        return {
          key,
          symbol: g.symbol,
          name: g.name,
          market: g.market,
          valueJpy: g.valueJpy,
          costJpy: g.costJpy,
          pnlJpy,
          pnlRatio,
          dayPnlJpy: g.hasDay ? g.dayPnlJpy : null,
          dayChangeRatio,
          weight: g.valueJpy / total,
        };
      })
      .sort((a, b) => b.valueJpy - a.valueJpy);
  }, [holdings, usdJpyRate, usdJpyPrevClose, derivedFxMap]);

  const hasAnyDayData = useMemo(
    () => items.some((it) => it.dayChangeRatio !== null),
    [items],
  );

  const effectiveMetric: HeatmapMetric =
    metric === "day_change" && !hasAnyDayData ? "pnl_rate" : metric;

  const rects = useMemo(
    () => computeTreemapLayout(items, 100, 100),
    [items],
  );

  const activeItem = useMemo(
    () => items.find((it) => it.key === hoveredKey) ?? items[0] ?? null,
    [items, hoveredKey],
  );

  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center py-10 text-xs text-ink-muted">
        保有データがないためヒートマップを表示できません。
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] text-ink-muted">
          <span>面積＝評価額・色＝騰落率</span>
          <span className="hidden items-center gap-1 sm:inline-flex">
            <span className="inline-block h-2 w-2 rounded-xs bg-[#be123c]" />
            <span>下落</span>
            <span className="ml-1 inline-block h-2 w-2 rounded-xs bg-[#334155]" />
            <span>横ばい</span>
            <span className="ml-1 inline-block h-2 w-2 rounded-xs bg-[#047857]" />
            <span>上昇</span>
          </span>
        </div>

        <div
          role="group"
          aria-label="ヒートマップ色分け基準"
          className="inline-flex rounded-lg border border-hairline bg-card p-0.5 text-[11px]"
        >
          <button
            type="button"
            disabled={!hasAnyDayData}
            onClick={() => setMetric("day_change")}
            title={
              hasAnyDayData
                ? "前日比（円換算）で色分け"
                : "「株価・為替を更新」を実行すると前日比ヒートマップが有効になります"
            }
            className={`rounded-md px-2.5 py-0.5 font-semibold transition-colors disabled:opacity-45 ${
              effectiveMetric === "day_change"
                ? "bg-brand text-white"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            前日比
          </button>
          <button
            type="button"
            onClick={() => setMetric("pnl_rate")}
            className={`rounded-md px-2.5 py-0.5 font-semibold transition-colors ${
              effectiveMetric === "pnl_rate"
                ? "bg-brand text-white"
                : "text-ink-secondary hover:text-ink"
            }`}
          >
            評価損益率
          </button>
        </div>
      </div>

      {/* Treemap Canvas */}
      <div
        role="list"
        aria-label="銘柄別ヒートマップ"
        className="relative h-56 w-full overflow-hidden rounded-xl border border-hairline bg-slate-900 p-0.5 sm:h-64"
      >
        {rects.map(({ item, x, y, w, h }) => {
          const ratio =
            effectiveMetric === "day_change"
              ? item.dayChangeRatio
              : item.pnlRatio;
          const colors = getTileColors(ratio, effectiveMetric);
          const isHovered = hoveredKey === item.key;
          const showPrimaryLabel = w >= 12 && h >= 14;
          const showRatioLabel = w >= 15 && h >= 22;
          const showSubName = w >= 26 && h >= 30;
          const primaryTitle = item.symbol || item.name.slice(0, 8);

          return (
            <button
              key={item.key}
              type="button"
              role="listitem"
              onMouseEnter={() => setHoveredKey(item.key)}
              onFocus={() => setHoveredKey(item.key)}
              onClick={() => {
                setHoveredKey(item.key);
                onSelectSymbol?.(item.key);
              }}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${w}%`,
                height: `${h}%`,
              }}
              title={`${item.symbol ? `${item.symbol} ` : ""}${item.name} (${(item.weight * 100).toFixed(1)}%)`}
              className="group absolute p-[1.5px] text-left focus:outline-none"
            >
              <div
                style={{
                  backgroundColor: colors.bg,
                  color: colors.text,
                }}
                className={`flex h-full w-full flex-col justify-between overflow-hidden rounded-md px-2 py-1.5 transition-all ${
                  isHovered
                    ? "ring-2 ring-white/90 brightness-110"
                    : "hover:brightness-105"
                }`}
              >
                {showPrimaryLabel && (
                  <div className="min-w-0">
                    <div className="truncate text-xs leading-tight font-bold tracking-tight">
                      {primaryTitle}
                    </div>
                    {showSubName && item.symbol && (
                      <div
                        style={{ color: colors.subText }}
                        className="mt-0.5 truncate text-[10px] leading-tight"
                      >
                        {item.name}
                      </div>
                    )}
                  </div>
                )}

                {showRatioLabel && (
                  <div className="tabular-nums">
                    <div className="text-[11px] leading-tight font-bold">
                      {ratio !== null ? formatPercent(ratio) : "前日比なし"}
                    </div>
                    {w >= 24 && h >= 36 && (
                      <div
                        style={{ color: colors.subText }}
                        className="text-[10px] leading-tight"
                      >
                        比率 {(item.weight * 100).toFixed(1)}%
                      </div>
                    )}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Active Tile Inspector Bar */}
      {activeItem && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-card px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            {activeItem.symbol && (
              <span className="shrink-0 font-mono font-bold text-brand">
                {activeItem.symbol}
              </span>
            )}
            <span className="truncate font-semibold text-ink">
              {activeItem.name}
            </span>
            <span className="tabular-nums shrink-0 rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
              構成比 {(activeItem.weight * 100).toFixed(1)}%
            </span>
          </div>

          <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
            <span className="text-ink-secondary">
              評価額{" "}
              <strong className="text-ink">
                {formatJpyMasked(activeItem.valueJpy, privacyMode)}
              </strong>
            </span>
            {activeItem.dayChangeRatio !== null &&
              activeItem.dayPnlJpy !== null && (
                <span>
                  前日比{" "}
                  <strong
                    className={
                      activeItem.dayPnlJpy >= 0 ? "text-gain" : "text-loss"
                    }
                  >
                    {formatJpyMasked(activeItem.dayPnlJpy, privacyMode, true)} (
                    {formatPercent(activeItem.dayChangeRatio)})
                  </strong>
                </span>
              )}
            <span>
              損益{" "}
              <strong
                className={activeItem.pnlJpy >= 0 ? "text-gain" : "text-loss"}
              >
                {formatJpyMasked(activeItem.pnlJpy, privacyMode, true)} (
                {formatPercent(activeItem.pnlRatio)})
              </strong>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
