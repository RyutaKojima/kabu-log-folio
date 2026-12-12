"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  ACCOUNT_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatPercent,
  formatQuantity,
} from "@/lib/format";
import { buildAnchoredPriceSeries } from "@/lib/price-series";
import type {
  Currency,
  DataMode,
  Market,
  PriceHistoryRange,
  PriceHistoryResponse,
  Trade,
} from "@/lib/types";

const RANGE_OPTIONS: { value: PriceHistoryRange; label: string }[] = [
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1Y" },
  { value: "3y", label: "3Y" },
  { value: "all", label: "全期間" },
];

// Simple in-memory cache so toggling symbols or ranges feels instant
const liveHistoryCache = new Map<string, PriceHistoryResponse>();

function toTimestamp(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

function formatAxisPrice(price: number, currency: Currency): string {
  if (currency === "USD") {
    return price >= 1000
      ? `$${Math.round(price).toLocaleString("en-US")}`
      : `$${price.toFixed(price < 10 ? 2 : 0)}`;
  }
  if (price >= 10000) {
    return `¥${Math.round(price).toLocaleString("ja-JP")}`;
  }
  return `¥${price.toLocaleString("ja-JP", { maximumFractionDigits: 1 })}`;
}

function formatShortDate(isoDate: string, includeYear: boolean): string {
  const parts = isoDate.slice(0, 10).split("-");
  if (parts.length !== 3) return isoDate;
  return includeYear
    ? `${parts[0].slice(2)}/${Number(parts[1])}`
    : `${Number(parts[1])}/${Number(parts[2])}`;
}

export interface StockPriceChartProps {
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  currentPrice: number;
  avgCost?: number;
  updatedAt?: string;
  trades: Trade[];
  dataMode: DataMode;
  compact?: boolean;
  highlightedTradeId?: string | null;
  onSelectTrade?: (trade: Trade | null) => void;
}

export function StockPriceChart({
  symbol,
  market,
  currency,
  currentPrice,
  avgCost,
  updatedAt,
  trades,
  dataMode,
  compact = false,
  highlightedTradeId = null,
  onSelectTrade,
}: StockPriceChartProps) {
  const gradientId = useId();
  const [range, setRange] = useState<PriceHistoryRange>("1y");
  const [showAvgCost, setShowAvgCost] = useState(true);
  const [showTrades, setShowTrades] = useState(true);
  const [preferLiveInSample, setPreferLiveInSample] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [fetchResult, setFetchResult] = useState<{
    requestKey: string;
    data: PriceHistoryResponse | null;
    error: string | null;
  } | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hoveredTradeId, setHoveredTradeId] = useState<string | null>(null);

  const canFetchLive = market !== "FUND" && Boolean(symbol.trim());
  const shouldFetchLive =
    canFetchLive && (dataMode === "real" || preferLiveInSample);
  const cacheKey = `${symbol.toUpperCase()}|${market}|${range}`;
  const requestKey = `${cacheKey}|${retryToken}`;
  const cachedLive =
    shouldFetchLive && retryToken === 0
      ? (liveHistoryCache.get(cacheKey) ?? null)
      : null;

  useEffect(() => {
    if (!shouldFetchLive || cachedLive) return;

    const controller = new AbortController();

    fetch(
      `/api/price-history?symbol=${encodeURIComponent(
        symbol,
      )}&market=${encodeURIComponent(market)}&range=${encodeURIComponent(range)}`,
      { signal: controller.signal },
    )
      .then(async (res) => {
        const body = (await res.json()) as PriceHistoryResponse & {
          error?: string;
        };
        if (!res.ok || !Array.isArray(body.points) || body.points.length < 2) {
          throw new Error(
            body.error || "市場データの取得に失敗しました。",
          );
        }
        liveHistoryCache.set(cacheKey, body);
        if (!controller.signal.aborted) {
          setFetchResult({ requestKey, data: body, error: null });
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setFetchResult({
          requestKey,
          data: null,
          error:
            err instanceof Error
              ? err.message
              : "市場データの取得に失敗しました。",
        });
      });

    return () => controller.abort();
  }, [shouldFetchLive, cachedLive, symbol, market, range, cacheKey, requestKey]);

  const matchingResult =
    shouldFetchLive && fetchResult?.requestKey === requestKey
      ? fetchResult
      : null;
  const liveData = shouldFetchLive ? (cachedLive ?? matchingResult?.data ?? null) : null;
  const liveError = shouldFetchLive ? (matchingResult?.error ?? null) : null;
  const liveLoading = shouldFetchLive && !cachedLive && !matchingResult;

  const fallbackSeries = useMemo<PriceHistoryResponse>(() => {
    const mode =
      dataMode === "sample" && !preferLiveInSample
        ? "simulated"
        : "trades_only";
    return buildAnchoredPriceSeries({
      symbol: symbol || "FUND",
      market,
      currency,
      currentPrice,
      updatedAt,
      trades,
      range,
      mode,
      note:
        market === "FUND"
          ? "投資信託は外部株価APIの対象外のため、売買単価と現在値（基準価額）ベースで表示しています。"
          : liveError
            ? `市場データを取得できなかったため（${liveError}）、売買単価と現在値ベースで表示しています。`
            : undefined,
    });
  }, [
    dataMode,
    preferLiveInSample,
    symbol,
    market,
    currency,
    currentPrice,
    updatedAt,
    trades,
    range,
    liveError,
  ]);

  const series = liveData ?? fallbackSeries;
  const points = series.points;

  // Chart geometry (viewBox coordinates)
  const width = 680;
  const height = compact ? 225 : 300;
  const padLeft = 62;
  const padRight = 18;
  const padTop = 22;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const computed = useMemo(() => {
    if (points.length === 0) return null;

    const timestamps = points.map((p) => toTimestamp(p.date));
    const minTs = timestamps[0];
    const maxTs = timestamps[timestamps.length - 1];
    const tsSpan = Math.max(86400000, maxTs - minTs);

    const visibleTrades = trades
      .filter((t) => {
        const ts = toTimestamp(t.tradeDate);
        return ts >= minTs && ts <= maxTs && t.price > 0;
      })
      .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

    const hiddenTradesCount = trades.length - visibleTrades.length;

    let minPrice = Infinity;
    let maxPrice = -Infinity;
    for (const p of points) {
      if (p.close < minPrice) minPrice = p.close;
      if (p.close > maxPrice) maxPrice = p.close;
    }
    if (showAvgCost && typeof avgCost === "number" && avgCost > 0) {
      minPrice = Math.min(minPrice, avgCost);
      maxPrice = Math.max(maxPrice, avgCost);
    }
    if (showTrades) {
      for (const t of visibleTrades) {
        minPrice = Math.min(minPrice, t.price);
        maxPrice = Math.max(maxPrice, t.price);
      }
    }

    if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
      return null;
    }

    const rawSpan = maxPrice - minPrice;
    const margin = rawSpan > 0 ? rawSpan * 0.14 : Math.max(1, maxPrice * 0.08);
    const yMin = Math.max(0, minPrice - margin);
    const yMax = maxPrice + margin;
    const ySpan = Math.max(0.01, yMax - yMin);

    const xOfTs = (ts: number) => padLeft + ((ts - minTs) / tsSpan) * plotW;
    const yOfPrice = (price: number) =>
      padTop + (1 - (price - yMin) / ySpan) * plotH;

    const plottedPoints = points.map((p, idx) => ({
      ...p,
      ts: timestamps[idx],
      x: xOfTs(timestamps[idx]),
      y: yOfPrice(p.close),
    }));

    const linePath = plottedPoints
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");

    const areaPath =
      plottedPoints.length >= 2
        ? `${linePath} L ${plottedPoints[plottedPoints.length - 1].x.toFixed(1)} ${(
            padTop + plotH
          ).toFixed(1)} L ${plottedPoints[0].x.toFixed(1)} ${(
            padTop + plotH
          ).toFixed(1)} Z`
        : "";

    // Y grid ticks (4 levels)
    const yTicks = [0, 0.33, 0.66, 1].map((frac) => {
      const value = yMin + ySpan * frac;
      return { value, y: yOfPrice(value) };
    });

    // X date ticks (up to 5 evenly spaced)
    const includeYear = maxTs - minTs > 300 * 86400000;
    const xTickCount = compact ? 4 : 5;
    const xTicks = Array.from({ length: xTickCount }, (_, idx) => {
      const frac = idx / (xTickCount - 1);
      const ts = minTs + tsSpan * frac;
      const d = new Date(ts);
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
        2,
        "0",
      )}-${String(d.getUTCDate()).padStart(2, "0")}`;
      return {
        label: formatShortDate(iso, includeYear),
        x: xOfTs(ts),
      };
    });

    const plottedTrades = visibleTrades.map((trade) => {
      const ts = toTimestamp(trade.tradeDate);
      return {
        trade,
        ts,
        x: xOfTs(ts),
        y: yOfPrice(trade.price),
      };
    });

    const firstPrice = points[0].close;
    const lastPrice = points[points.length - 1].close;
    const periodHigh = Math.max(...points.map((p) => p.close));
    const periodLow = Math.min(...points.map((p) => p.close));
    const changeRatio = firstPrice > 0 ? (lastPrice - firstPrice) / firstPrice : 0;
    const buyCount = visibleTrades.filter((t) => t.side === "BUY").length;
    const sellCount = visibleTrades.filter((t) => t.side === "SELL").length;

    return {
      minTs,
      maxTs,
      tsSpan,
      yMin,
      yMax,
      yOfPrice,
      plottedPoints,
      linePath,
      areaPath,
      yTicks,
      xTicks,
      plottedTrades,
      hiddenTradesCount,
      firstPrice,
      lastPrice,
      periodHigh,
      periodLow,
      changeRatio,
      buyCount,
      sellCount,
    };
  }, [points, trades, showAvgCost, avgCost, showTrades, plotW, plotH, compact]);

  const activeTrade = useMemo(() => {
    const targetId = hoveredTradeId ?? highlightedTradeId;
    if (!targetId) return null;
    return trades.find((t) => t.id === targetId) ?? null;
  }, [hoveredTradeId, highlightedTradeId, trades]);

  const activePoint =
    computed && hoverIndex !== null
      ? (computed.plottedPoints[hoverIndex] ?? null)
      : null;

  // Trades occurring near the hovered point date
  const tradesNearActivePoint = useMemo(() => {
    if (!activePoint || !computed) return [];
    return computed.plottedTrades
      .filter((pt) => Math.abs(pt.ts - activePoint.ts) <= 3 * 86400000)
      .map((pt) => pt.trade);
  }, [activePoint, computed]);

  const handleSvgPointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!computed || computed.plottedPoints.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    if (relX < padLeft - 8 || relX > width - padRight + 8) {
      setHoverIndex(null);
      return;
    }
    let nearestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < computed.plottedPoints.length; i += 1) {
      const dist = Math.abs(computed.plottedPoints[i].x - relX);
      if (dist < bestDist) {
        bestDist = dist;
        nearestIdx = i;
      }
    }
    setHoverIndex(nearestIdx);
  };

  if (!computed) {
    return (
      <div className="rounded-xl border border-hairline bg-subtle/40 p-6 text-center text-xs text-ink-muted">
        価格推移データがありません。
      </div>
    );
  }

  const avgCostY =
    showAvgCost && typeof avgCost === "number" && avgCost > 0
      ? computed.yOfPrice(avgCost)
      : null;

  const isPositive = computed.changeRatio >= 0;
  const lineColor = "#16324f";
  const displayPrice = activePoint ? activePoint.close : computed.lastPrice;
  const displayDate = activePoint
    ? activePoint.date
    : computed.plottedPoints[computed.plottedPoints.length - 1].date;
  const vsAvgCost =
    typeof avgCost === "number" && avgCost > 0
      ? (displayPrice - avgCost) / avgCost
      : null;

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Range & Source */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                setRange(opt.value);
                setHoverIndex(null);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                range === opt.value
                  ? "bg-card text-brand shadow-2xs"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
              series.source === "yahoo"
                ? "border-emerald-200 bg-gain-bg text-gain"
                : "border-hairline bg-subtle text-ink-secondary"
            }`}
          >
            {liveLoading ? "市場データ取得中..." : series.sourceLabel}
          </span>

          {dataMode === "sample" && canFetchLive && (
            <button
              type="button"
              onClick={() => {
                setPreferLiveInSample((prev) => !prev);
                setRetryToken((n) => n + 1);
              }}
              className="rounded-md border border-hairline bg-card px-2 py-0.5 font-semibold text-brand transition-colors hover:border-brand hover:bg-brand-soft"
            >
              {preferLiveInSample ? "サンプル推移に戻す" : "市場データを取得"}
            </button>
          )}

          {dataMode === "real" && canFetchLive && liveError && (
            <button
              type="button"
              onClick={() => setRetryToken((n) => n + 1)}
              className="rounded-md border border-hairline bg-card px-2 py-0.5 font-semibold text-brand hover:bg-brand-soft"
            >
              再取得
            </button>
          )}
        </div>
      </div>

      {/* Live Inspection Readout Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-subtle/60 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="tabular-nums font-medium text-ink-muted">
            {formatDateJP(displayDate)}
          </span>
          <span className="tabular-nums text-sm font-bold text-ink">
            {formatCurrency(displayPrice, currency)}
          </span>
          {activePoint ? (
            vsAvgCost !== null && (
              <span
                className={`tabular-nums text-[11px] font-semibold ${
                  vsAvgCost >= 0 ? "text-gain" : "text-loss"
                }`}
              >
                平均取得単価比 {formatPercent(vsAvgCost)}
              </span>
            )
          ) : (
            <span
              className={`tabular-nums text-[11px] font-semibold ${
                isPositive ? "text-gain" : "text-loss"
              }`}
            >
              期間騰落 {formatPercent(computed.changeRatio)}
            </span>
          )}
        </div>

        {/* Overlay toggles */}
        <div className="flex items-center gap-2 text-[11px]">
          {typeof avgCost === "number" && avgCost > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1 text-ink-secondary select-none">
              <input
                type="checkbox"
                checked={showAvgCost}
                onChange={(e) => setShowAvgCost(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-brand"
              />
              <span>平均取得単価</span>
            </label>
          )}
          <label className="inline-flex cursor-pointer items-center gap-1 text-ink-secondary select-none">
            <input
              type="checkbox"
              checked={showTrades}
              onChange={(e) => setShowTrades(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-brand"
            />
            <span>売買マーカー</span>
          </label>
        </div>
      </div>

      {/* Active Trade Callout (when hovering a trade marker or nearby date) */}
      {(activeTrade || tradesNearActivePoint.length > 0) && (
        <div className="rounded-lg border border-brand/25 bg-brand-soft/60 px-3 py-2 text-xs">
          {(activeTrade ? [activeTrade] : tradesNearActivePoint).map((t) => (
            <div
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-2 py-0.5"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    t.side === "BUY"
                      ? "bg-gain text-white"
                      : "bg-loss text-white"
                  }`}
                >
                  {SIDE_LABELS[t.side]}
                </span>
                <span className="tabular-nums font-semibold text-ink">
                  {formatDateJP(t.tradeDate)}
                </span>
                <span className="tabular-nums font-medium text-ink">
                  {formatQuantity(t.quantity, t.market)} ×{" "}
                  {formatCurrency(t.price, t.currency)}
                </span>
                <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-secondary">
                  {ACCOUNT_LABELS[t.accountType]}
                </span>
              </div>
              {t.memo && (
                <span className="text-[11px] text-ink-secondary">{t.memo}</span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* SVG Price Chart */}
      <div className="relative overflow-hidden rounded-xl border border-hairline bg-card p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full touch-pan-y select-none"
          role="img"
          aria-label={`${symbol}の価格推移と売買タイミングチャート`}
          onMouseMove={handleSvgPointerMove}
          onMouseLeave={() => {
            setHoverIndex(null);
            setHoveredTradeId(null);
          }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.16" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Y Grid Lines */}
          {computed.yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={width - padRight}
                y2={tick.y}
                stroke="#e4e7ec"
                strokeDasharray={idx === 0 ? undefined : "3 3"}
                strokeWidth={1}
              />
              <text
                x={padLeft - 8}
                y={tick.y + 4}
                textAnchor="end"
                fontSize={10.5}
                fill="#596375"
                className="tabular-nums"
              >
                {formatAxisPrice(tick.value, currency)}
              </text>
            </g>
          ))}

          {/* X Axis Labels */}
          {computed.xTicks.map((tick, idx) => (
            <text
              key={idx}
              x={tick.x}
              y={height - 8}
              textAnchor={
                idx === 0
                  ? "start"
                  : idx === computed.xTicks.length - 1
                    ? "end"
                    : "middle"
              }
              fontSize={10.5}
              fill="#596375"
              className="tabular-nums"
            >
              {tick.label}
            </text>
          ))}

          {/* Area Fill & Price Line */}
          {computed.areaPath && (
            <path d={computed.areaPath} fill={`url(#${gradientId})`} />
          )}
          {computed.linePath && (
            <path
              d={computed.linePath}
              fill="none"
              stroke={lineColor}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* Average Cost Reference Line */}
          {avgCostY !== null && typeof avgCost === "number" && (
            <g>
              <line
                x1={padLeft}
                y1={avgCostY}
                x2={width - padRight}
                y2={avgCostY}
                stroke="#6366f1"
                strokeWidth={1.3}
                strokeDasharray="5 4"
              />
              <rect
                x={width - padRight - 108}
                y={Math.max(padTop, avgCostY - 17)}
                width={106}
                height={15}
                rx={4}
                fill="#eef2ff"
                stroke="#c7d2fe"
                strokeWidth={0.8}
              />
              <text
                x={width - padRight - 55}
                y={Math.max(padTop, avgCostY - 17) + 11}
                textAnchor="middle"
                fontSize={9.5}
                fontWeight={600}
                fill="#4338ca"
                className="tabular-nums"
              >
                取得 {formatAxisPrice(avgCost, currency)}
              </text>
            </g>
          )}

          {/* Hover Crosshair */}
          {activePoint && (
            <g pointerEvents="none">
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={padTop + plotH}
                stroke="#94a3b8"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <circle
                cx={activePoint.x}
                cy={activePoint.y}
                r={4.5}
                fill="#ffffff"
                stroke={lineColor}
                strokeWidth={2.2}
              />
            </g>
          )}

          {/* Trade Timing Markers */}
          {showTrades &&
            computed.plottedTrades.map(({ trade, x, y }) => {
              const isBuy = trade.side === "BUY";
              const isHighlighted =
                trade.id === hoveredTradeId || trade.id === highlightedTradeId;
              const fill = isBuy ? "#047857" : "#be123c";
              const haloFill = isBuy ? "#d1fae5" : "#ffe4e6";
              const r = isHighlighted ? 8.5 : 6.5;

              return (
                <g
                  key={trade.id}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredTradeId(trade.id)}
                  onMouseLeave={() => setHoveredTradeId(null)}
                  onClick={() => onSelectTrade?.(trade)}
                >
                  {/* Subtle vertical drop line */}
                  <line
                    x1={x}
                    y1={y}
                    x2={x}
                    y2={padTop + plotH}
                    stroke={fill}
                    strokeOpacity={isHighlighted ? 0.5 : 0.2}
                    strokeDasharray="2 3"
                    strokeWidth={isHighlighted ? 1.4 : 1}
                  />
                  {/* Highlight Halo */}
                  {isHighlighted && (
                    <circle cx={x} cy={y} r={r + 5} fill={haloFill} />
                  )}
                  {/* Outer white ring + solid badge */}
                  <circle
                    cx={x}
                    cy={y}
                    r={r}
                    fill={fill}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                  <text
                    x={x}
                    y={y + 3.2}
                    textAnchor="middle"
                    fontSize={isHighlighted ? 9 : 8}
                    fontWeight={700}
                    fill="#ffffff"
                    pointerEvents="none"
                  >
                    {isBuy ? "買" : "売"}
                  </text>
                </g>
              );
            })}
        </svg>
      </div>

      {/* Legend & Period Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-gain text-[9px] font-bold text-white">
              買
            </span>
            買付 ({computed.buyCount})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-loss text-[9px] font-bold text-white">
              売
            </span>
            売却 ({computed.sellCount})
          </span>
          {computed.hiddenTradesCount > 0 && (
            <button
              type="button"
              onClick={() => setRange("all")}
              className="font-medium text-brand hover:underline"
            >
              期間外の売買 {computed.hiddenTradesCount}件を表示
            </button>
          )}
        </div>

        <div className="tabular-nums flex flex-wrap items-center gap-3">
          <span>
            高値{" "}
            <strong className="text-ink">
              {formatCurrency(computed.periodHigh, currency)}
            </strong>
          </span>
          <span>
            安値{" "}
            <strong className="text-ink">
              {formatCurrency(computed.periodLow, currency)}
            </strong>
          </span>
        </div>
      </div>

      {series.note && (
        <p className="text-[11px] leading-relaxed text-ink-muted">
          ※ {series.note}
        </p>
      )}
    </div>
  );
}
