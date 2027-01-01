"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_LABELS,
  SIDE_LABELS,
  formatCurrency,
  formatDateJP,
  formatPercent,
  formatQuantity,
  getDividendSymbolKey,
} from "@/lib/format";
import {
  buildPriceReferenceLines,
  resolveLabelPositions,
} from "@/lib/chart-lines";
import { resolveFundCode } from "@/lib/fund-nav";
import { usePortfolio } from "@/lib/portfolio-context";
import {
  buildAnchoredPriceSeries,
  computeCoarsePriceLookback,
} from "@/lib/price-series";
import {
  adjustTradeForSplits,
  formatSplitRatioLabel,
  mergeSplitEvents,
  type SplitAdjustedTrade,
} from "@/lib/stock-splits";
import type {
  Currency,
  DataMode,
  Market,
  PriceHistoryRange,
  PriceHistoryResponse,
  PricePoint,
  StockSplitEvent,
  Trade,
} from "@/lib/types";

const RANGE_OPTIONS: { value: PriceHistoryRange; label: string }[] = [
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1Y" },
  { value: "3y", label: "3Y" },
  { value: "all", label: "全期間" },
];

type ChartStyle = "line" | "candle";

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

function formatVolume(vol: number): string {
  if (vol >= 100_000_000) return `${(vol / 100_000_000).toFixed(2)}億`;
  if (vol >= 10_000) return `${(vol / 10_000).toFixed(1)}万`;
  return vol.toLocaleString("ja-JP");
}

function formatShortDate(isoDate: string, includeYear: boolean): string {
  const parts = isoDate.slice(0, 10).split("-");
  if (parts.length !== 3) return isoDate;
  return includeYear
    ? `${parts[0].slice(2)}/${Number(parts[1])}`
    : `${Number(parts[1])}/${Number(parts[2])}`;
}

interface MaSeries {
  period: number;
  label: string;
  color: string;
  path: string;
  latestValue: number | null;
}

function buildSmaPath(
  plottedPoints: Array<{ close: number; x: number }>,
  period: number,
  yOfPrice: (price: number) => number,
): { path: string; latestValue: number | null } {
  if (plottedPoints.length < period || period < 2) {
    return { path: "", latestValue: null };
  }
  let rollingSum = 0;
  const cmds: string[] = [];
  let latestValue: number | null = null;
  for (let i = 0; i < plottedPoints.length; i += 1) {
    rollingSum += plottedPoints[i].close;
    if (i >= period) {
      rollingSum -= plottedPoints[i - period].close;
    }
    if (i >= period - 1) {
      const avg = rollingSum / period;
      latestValue = avg;
      cmds.push(
        `${cmds.length === 0 ? "M" : "L"} ${plottedPoints[i].x.toFixed(1)} ${yOfPrice(avg).toFixed(1)}`,
      );
    }
  }
  return { path: cmds.join(" "), latestValue };
}

interface PlottedTrade {
  trade: Trade;
  ts: number;
  x: number;
  y: number;
}

interface TradeCluster {
  id: string;
  x: number;
  y: number;
  trades: Trade[];
  buyCount: number;
  sellCount: number;
  kind: "BUY" | "SELL" | "MIXED";
}

function clusterPlottedTrades(plotted: PlottedTrade[]): TradeCluster[] {
  const clusters: Array<{
    items: PlottedTrade[];
    xSum: number;
    ySum: number;
  }> = [];

  for (const pt of plotted) {
    let matched: (typeof clusters)[number] | null = null;
    for (const c of clusters) {
      const cx = c.xSum / c.items.length;
      const cy = c.ySum / c.items.length;
      const dx = Math.abs(cx - pt.x);
      const dy = Math.abs(cy - pt.y);
      if (dx <= 14 && dy <= 14) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.items.push(pt);
      matched.xSum += pt.x;
      matched.ySum += pt.y;
    } else {
      clusters.push({ items: [pt], xSum: pt.x, ySum: pt.y });
    }
  }

  return clusters.map((c) => {
    const trades = c.items.map((item) => item.trade);
    const buyCount = trades.filter((t) => t.side === "BUY").length;
    const sellCount = trades.filter((t) => t.side === "SELL").length;
    const kind: TradeCluster["kind"] =
      buyCount > 0 && sellCount > 0
        ? "MIXED"
        : buyCount > 0
          ? "BUY"
          : "SELL";
    return {
      id: trades.map((t) => t.id).join("|"),
      x: c.xSum / c.items.length,
      y: c.ySum / c.items.length,
      trades,
      buyCount,
      sellCount,
      kind,
    };
  });
}

function hasOhlcData(points: PricePoint[]): boolean {
  let count = 0;
  for (const p of points) {
    if (
      typeof p.open === "number" &&
      typeof p.high === "number" &&
      typeof p.low === "number"
    ) {
      count += 1;
      if (count >= 2) return true;
    }
  }
  return false;
}

function hasVolumeData(points: PricePoint[]): boolean {
  return points.some((p) => typeof p.volume === "number" && p.volume > 0);
}

export interface StockPriceChartProps {
  symbol: string;
  name: string;
  market: Market;
  currency: Currency;
  currentPrice: number;
  avgCost?: number;
  targetPrice?: number;
  stopPrice?: number;
  targetBuyPrice?: number;
  updatedAt?: string;
  trades: Trade[];
  dataMode: DataMode;
  compact?: boolean;
  defaultRange?: PriceHistoryRange;
  highlightedTradeId?: string | null;
  onSelectTrade?: (trade: Trade | null) => void;
  onSplitsDetected?: (splits: StockSplitEvent[]) => void;
}

export function StockPriceChart({
  symbol,
  name,
  market,
  currency,
  currentPrice,
  avgCost,
  targetPrice,
  stopPrice,
  targetBuyPrice,
  updatedAt,
  trades,
  dataMode,
  compact = false,
  defaultRange = "1y",
  highlightedTradeId = null,
  onSelectTrade,
  onSplitsDetected,
}: StockPriceChartProps) {
  const { stockSplits } = usePortfolio();
  const gradientId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const svgRectRef = useRef<{ left: number; width: number } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingClientXRef = useRef<number | null>(null);
  const [range, setRange] = useState<PriceHistoryRange>(defaultRange);
  const [chartStyle, setChartStyle] = useState<ChartStyle>("line");
  const [showAvgCost, setShowAvgCost] = useState(true);
  const [showPriceLines, setShowPriceLines] = useState(true);
  const [showTrades, setShowTrades] = useState(true);
  const [showMa, setShowMa] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [applySplitAdjustment, setApplySplitAdjustment] = useState(true);
  const [preferLiveInSample, setPreferLiveInSample] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [fetchResult, setFetchResult] = useState<{
    requestKey: string;
    data: PriceHistoryResponse | null;
    error: string | null;
  } | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);

  const earliestTradeDate = useMemo(() => {
    let min = "";
    for (const t of trades) {
      if (t.tradeDate && (!min || t.tradeDate < min)) {
        min = t.tradeDate.slice(0, 10);
      }
    }
    return min;
  }, [trades]);

  const resolvedFetchSymbol = useMemo(() => {
    if (market === "FUND") {
      return resolveFundCode({ market, symbol, name });
    }
    const trimmed = symbol.trim().toUpperCase();
    return trimmed || null;
  }, [market, symbol, name]);

  const canFetchLive = Boolean(resolvedFetchSymbol);
  const fetchSymbolParam = resolvedFetchSymbol ?? "";
  const shouldFetchLive =
    canFetchLive && (dataMode === "real" || preferLiveInSample);
  const lookback = useMemo(
    () => (range === "all" ? computeCoarsePriceLookback(earliestTradeDate) : null),
    [range, earliestTradeDate],
  );
  const lookbackKey = range === "all" ? (lookback ?? "max") : "";
  const cacheKey = `${fetchSymbolParam}|${market}|${range}|${lookbackKey}`;
  const requestKey = `${cacheKey}|${retryToken}`;
  const cachedLive =
    shouldFetchLive && retryToken === 0
      ? (liveHistoryCache.get(cacheKey) ?? null)
      : null;

  useEffect(() => {
    if (!shouldFetchLive || cachedLive || !fetchSymbolParam) return;

    const controller = new AbortController();
    const params = new URLSearchParams({
      symbol: fetchSymbolParam,
      market,
      range,
    });
    if (range === "all" && lookback) {
      params.set("lookback", lookback);
    }

    fetch(`/api/price-history?${params.toString()}`, {
      signal: controller.signal,
    })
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
  }, [
    shouldFetchLive,
    cachedLive,
    fetchSymbolParam,
    market,
    range,
    lookback,
    cacheKey,
    requestKey,
  ]);

  const matchingResult =
    shouldFetchLive && fetchResult?.requestKey === requestKey
      ? fetchResult
      : null;
  const liveData = shouldFetchLive
    ? (cachedLive ?? matchingResult?.data ?? null)
    : null;
  const liveError = shouldFetchLive ? (matchingResult?.error ?? null) : null;
  const liveLoading = shouldFetchLive && !cachedLive && !matchingResult;

  const fallbackSeries = useMemo<PriceHistoryResponse>(() => {
    const mode =
      dataMode === "sample" && !preferLiveInSample
        ? "simulated"
        : "trades_only";
    return buildAnchoredPriceSeries({
      symbol: symbol || resolvedFetchSymbol || "FUND",
      market,
      currency,
      currentPrice,
      updatedAt,
      trades,
      range,
      mode,
      note:
        market === "FUND" && !resolvedFetchSymbol
          ? "投信協会コード（8桁）が未設定のため、売買単価と現在値（基準価額）ベースで表示しています。"
          : liveError
            ? `市場データを取得できなかったため（${liveError}）、売買単価と現在値ベースで表示しています。`
            : undefined,
    });
  }, [
    dataMode,
    preferLiveInSample,
    symbol,
    resolvedFetchSymbol,
    market,
    currency,
    currentPrice,
    updatedAt,
    trades,
    range,
    liveError,
  ]);

  const series = liveData ?? fallbackSeries;
  const symbolKey = useMemo(
    () => getDividendSymbolKey({ market, symbol, name }),
    [market, symbol, name],
  );
  const mergedSplits = useMemo<StockSplitEvent[]>(() => {
    if (market === "FUND") return [];
    return mergeSplitEvents(series.splits, stockSplits[symbolKey]);
  }, [market, series.splits, stockSplits, symbolKey]);

  useEffect(() => {
    if (!onSplitsDetected) return;
    onSplitsDetected(series.splits ?? []);
  }, [onSplitsDetected, series.splits]);
  const effectiveSplits = useMemo(
    () => (applySplitAdjustment ? mergedSplits : []),
    [applySplitAdjustment, mergedSplits],
  );
  const adjustedTradesMap = useMemo(() => {
    const map = new Map<string, SplitAdjustedTrade>();
    if (effectiveSplits.length === 0) return map;
    for (const t of trades) {
      map.set(t.id, adjustTradeForSplits(t, effectiveSplits));
    }
    return map;
  }, [trades, effectiveSplits]);

  const points = series.points;
  const supportsOhlc = useMemo(() => hasOhlcData(points), [points]);
  const supportsVolume = useMemo(() => hasVolumeData(points), [points]);
  const effectiveChartStyle: ChartStyle =
    chartStyle === "candle" && supportsOhlc ? "candle" : "line";
  const effectiveShowVolume = showVolume && supportsVolume;

  // Chart geometry (viewBox coordinates)
  const width = 680;
  const height = compact ? 235 : effectiveShowVolume ? 336 : 304;
  const padLeft = 62;
  const padRight = 18;
  const padTop = 22;
  const padBottom = 30;
  const volumeGap = effectiveShowVolume ? 14 : 0;
  const volumeBandH = effectiveShowVolume ? (compact ? 42 : 56) : 0;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom - volumeGap - volumeBandH;
  const volumeTop = padTop + plotH + volumeGap;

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
    let maxVolume = 0;
    for (const p of points) {
      const lo =
        effectiveChartStyle === "candle" && typeof p.low === "number"
          ? Math.min(p.low, p.close)
          : p.close;
      const hi =
        effectiveChartStyle === "candle" && typeof p.high === "number"
          ? Math.max(p.high, p.close)
          : p.close;
      if (lo < minPrice) minPrice = lo;
      if (hi > maxPrice) maxPrice = hi;
      if (typeof p.volume === "number" && p.volume > maxVolume) {
        maxVolume = p.volume;
      }
    }
    const activeRefLines = buildPriceReferenceLines({
      avgCost,
      targetPrice,
      stopPrice,
      targetBuyPrice,
      showAvgCost,
      showPriceLines,
    });
    for (const refLine of activeRefLines) {
      minPrice = Math.min(minPrice, refLine.price);
      maxPrice = Math.max(maxPrice, refLine.price);
    }
    if (showTrades) {
      for (const t of visibleTrades) {
        const plotPrice = adjustedTradesMap.get(t.id)?.adjustedPrice ?? t.price;
        minPrice = Math.min(minPrice, plotPrice);
        maxPrice = Math.max(maxPrice, plotPrice);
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

    const visibleSplits = mergedSplits
      .map((s) => {
        const ts = toTimestamp(s.date);
        return { ...s, ts, x: xOfTs(ts), label: formatSplitRatioLabel(s.ratio) };
      })
      .filter((s) => s.ts >= minTs && s.ts <= maxTs);

    const plottedPoints = points.map((p, idx) => ({
      ...p,
      ts: timestamps[idx],
      x: xOfTs(timestamps[idx]),
      y: yOfPrice(p.close),
      yOpen: typeof p.open === "number" ? yOfPrice(p.open) : undefined,
      yHigh: typeof p.high === "number" ? yOfPrice(p.high) : undefined,
      yLow: typeof p.low === "number" ? yOfPrice(p.low) : undefined,
    }));

    const linePath = plottedPoints
      .map(
        (p, idx) =>
          `${idx === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`,
      )
      .join(" ");

    const areaPath =
      plottedPoints.length >= 2
        ? `${linePath} L ${plottedPoints[plottedPoints.length - 1].x.toFixed(1)} ${(
            padTop + plotH
          ).toFixed(1)} L ${plottedPoints[0].x.toFixed(1)} ${(
            padTop + plotH
          ).toFixed(1)} Z`
        : "";

    // Adaptive moving average windows based on average bar interval
    const avgGapDays =
      plottedPoints.length > 1
        ? tsSpan / 86400000 / (plottedPoints.length - 1)
        : 1;
    const maConfigs: Array<{ period: number; label: string; color: string }> =
      avgGapDays > 18
        ? [
            { period: 12, label: "12ヶ月MA", color: "#d97706" },
            { period: 24, label: "24ヶ月MA", color: "#7c3aed" },
          ]
        : avgGapDays > 4.5
          ? [
              { period: 13, label: "13週MA", color: "#d97706" },
              { period: 26, label: "26週MA", color: "#7c3aed" },
            ]
          : [
              { period: 25, label: "25日MA", color: "#d97706" },
              { period: 75, label: "75日MA", color: "#7c3aed" },
              { period: 200, label: "200日MA", color: "#0284c7" },
            ];

    const maSeries: MaSeries[] = showMa
      ? maConfigs
          .map((cfg) => {
            const res = buildSmaPath(plottedPoints, cfg.period, yOfPrice);
            return {
              ...cfg,
              path: res.path,
              latestValue: res.latestValue,
            };
          })
          .filter((m) => m.path.length > 0)
      : [];

    // Candle width scales cleanly with density
    const candleWidth = Math.max(
      2.2,
      Math.min(8.5, (plotW / Math.max(plottedPoints.length, 1)) * 0.62),
    );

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

    const plottedTrades: PlottedTrade[] = visibleTrades.map((trade) => {
      const ts = toTimestamp(trade.tradeDate);
      const plotPrice =
        adjustedTradesMap.get(trade.id)?.adjustedPrice ?? trade.price;
      return {
        trade,
        ts,
        x: xOfTs(ts),
        y: yOfPrice(plotPrice),
      };
    });

    const tradeClusters = clusterPlottedTrades(plottedTrades);

    const firstPrice = points[0].close;
    const lastPrice = points[points.length - 1].close;
    const periodHigh = Math.max(
      ...points.map((p) => (typeof p.high === "number" ? p.high : p.close)),
    );
    const periodLow = Math.min(
      ...points.map((p) => (typeof p.low === "number" ? p.low : p.close)),
    );
    const changeRatio =
      firstPrice > 0 ? (lastPrice - firstPrice) / firstPrice : 0;
    const buyCount = visibleTrades.filter((t) => t.side === "BUY").length;
    const sellCount = visibleTrades.filter((t) => t.side === "SELL").length;

    const pillHeight = 15;
    const rawRefLines = activeRefLines.map((line) => ({
      ...line,
      rawY: yOfPrice(line.price),
    }));
    const labelTops = resolveLabelPositions(
      rawRefLines.map((l) => ({ id: l.id, rawY: l.rawY })),
      padTop,
      padTop + plotH,
      pillHeight,
      2,
    );
    const positionedRefLines = rawRefLines.map((l) => ({
      ...l,
      y: l.rawY,
      labelTop: labelTops[l.id] ?? Math.max(padTop, l.rawY - pillHeight - 2),
      pillHeight,
    }));

    return {
      minTs,
      maxTs,
      tsSpan,
      yMin,
      yMax,
      maxVolume,
      yOfPrice,
      visibleSplits,
      referenceLines: positionedRefLines,
      plottedPoints,
      linePath,
      areaPath,
      maSeries,
      candleWidth,
      yTicks,
      xTicks,
      plottedTrades,
      tradeClusters,
      hiddenTradesCount,
      firstPrice,
      lastPrice,
      periodHigh,
      periodLow,
      changeRatio,
      buyCount,
      sellCount,
    };
  }, [
    points,
    trades,
    effectiveChartStyle,
    showAvgCost,
    showPriceLines,
    avgCost,
    targetPrice,
    stopPrice,
    targetBuyPrice,
    showTrades,
    showMa,
    plotW,
    plotH,
    compact,
    adjustedTradesMap,
    mergedSplits,
  ]);

  const activeClusterTrades = useMemo<Trade[]>(() => {
    if (!computed) return [];
    if (hoveredClusterId) {
      const found = computed.tradeClusters.find(
        (c) => c.id === hoveredClusterId,
      );
      if (found) return found.trades;
    }
    if (highlightedTradeId) {
      const found = computed.tradeClusters.find((c) =>
        c.trades.some((t) => t.id === highlightedTradeId),
      );
      if (found) return found.trades;
      const direct = trades.find((t) => t.id === highlightedTradeId);
      if (direct) return [direct];
    }
    return [];
  }, [computed, hoveredClusterId, highlightedTradeId, trades]);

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

  // Clean up any pending rAF on unmount
  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const refreshSvgRect = () => {
    if (!svgRef.current) return null;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const cached = { left: rect.left, width: rect.width };
    svgRectRef.current = cached;
    return cached;
  };

  const computeNearestIndex = (clientX: number): number | null => {
    if (!computed || computed.plottedPoints.length === 0) return null;
    const rect = svgRectRef.current ?? refreshSvgRect();
    if (!rect || rect.width <= 0) return null;
    const relX = ((clientX - rect.left) / rect.width) * width;
    if (relX < padLeft - 8 || relX > width - padRight + 8) {
      return null;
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
    return nearestIdx;
  };

  const scheduleInspect = (clientX: number) => {
    pendingClientXRef.current = clientX;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      const x = pendingClientXRef.current;
      if (x === null) return;
      const idx = computeNearestIndex(x);
      setHoverIndex((prev) => (prev === idx ? prev : idx));
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Capture pointer so horizontal dragging stays locked to the chart without
    // triggering browser native drag, text selection, or scroll/swipe handoff.
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported for synthetic events
    }
    refreshSvgRect();
    const idx = computeNearestIndex(e.clientX);
    setHoverIndex((prev) => (prev === idx ? prev : idx));
  };

  const handleSvgPointerEnter = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.pointerType !== "touch") {
      refreshSvgRect();
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (
      e.pointerType === "touch" &&
      activePointerIdRef.current !== e.pointerId
    ) {
      return;
    }
    scheduleInspect(e.clientX);
  };

  const handleSvgPointerEnd = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      activePointerIdRef.current = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }
    svgRectRef.current = null;
  };

  const lineColor = "var(--chart-line)";
  const hasAnyPriceLine =
    (typeof targetPrice === "number" && Number.isFinite(targetPrice) && targetPrice > 0) ||
    (typeof stopPrice === "number" && Number.isFinite(stopPrice) && stopPrice > 0) ||
    (typeof targetBuyPrice === "number" && Number.isFinite(targetBuyPrice) && targetBuyPrice > 0);

  // Memoize static SVG layers so dragging the crosshair at 60-120fps only
  // updates the lightweight crosshair overlay instead of re-diffing every bar/path.
  const staticChartLayers = useMemo(() => {
    if (!computed) return null;
    return (
      <>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-line)" stopOpacity="0.18" />
            <stop offset="100%" stopColor="var(--chart-line)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Solid opaque canvas backdrop inside SVG to prevent transparent frame flashes */}
        <rect x={0} y={0} width={width} height={height} fill="var(--chart-bg)" />

        {/* Horizontal Y Grid Lines */}
        {computed.yTicks.map((tick, idx) => (
          <g key={idx}>
            <line
              x1={padLeft}
              y1={tick.y}
              x2={width - padRight}
              y2={tick.y}
              stroke="var(--chart-grid)"
              strokeDasharray={idx === 0 ? undefined : "3 3"}
              strokeWidth={1}
            />
            <text
              x={padLeft - 8}
              y={tick.y + 4}
              textAnchor="end"
              fontSize={10.5}
              fill="var(--chart-axis)"
              className="tabular-nums"
            >
              {formatAxisPrice(tick.value, currency)}
            </text>
          </g>
        ))}

        {/* Volume Sub-chart */}
        {effectiveShowVolume && computed.maxVolume > 0 && (
          <g>
            <line
              x1={padLeft}
              y1={volumeTop}
              x2={width - padRight}
              y2={volumeTop}
              stroke="var(--chart-grid)"
              strokeWidth={0.8}
            />
            <text
              x={padLeft - 8}
              y={volumeTop + 10}
              textAnchor="end"
              fontSize={9.5}
              fill="var(--chart-axis)"
            >
              出来高
            </text>
            {computed.plottedPoints.map((p, idx) => {
              if (typeof p.volume !== "number" || p.volume <= 0) return null;
              const barH = Math.max(
                1,
                (p.volume / computed.maxVolume) * volumeBandH,
              );
              const prevClose =
                idx > 0 ? computed.plottedPoints[idx - 1].close : p.close;
              const isUp =
                typeof p.open === "number"
                  ? p.close >= p.open
                  : p.close >= prevClose;
              return (
                <rect
                  key={p.date}
                  x={p.x - computed.candleWidth / 2}
                  y={volumeTop + volumeBandH - barH}
                  width={computed.candleWidth}
                  height={barH}
                  rx={0.8}
                  fill={isUp ? "var(--gain-ink)" : "var(--loss-ink)"}
                  fillOpacity={0.32}
                />
              );
            })}
          </g>
        )}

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
            fill="var(--chart-axis)"
            className="tabular-nums"
          >
            {tick.label}
          </text>
        ))}

        {/* Price Series: Line OR Candlestick */}
        {effectiveChartStyle === "candle" ? (
          <g>
            {computed.plottedPoints.map((p) => {
              const open = p.open ?? p.close;
              const yOpen = p.yOpen ?? p.y;
              const yHigh = p.yHigh ?? Math.min(yOpen, p.y);
              const yLow = p.yLow ?? Math.max(yOpen, p.y);
              const isUp = p.close >= open;
              const color = isUp ? "var(--candle-up)" : "var(--candle-down)";
              const bodyTop = Math.min(yOpen, p.y);
              const bodyHeight = Math.max(1.4, Math.abs(p.y - yOpen));
              return (
                <g key={p.date}>
                  <line
                    x1={p.x}
                    y1={yHigh}
                    x2={p.x}
                    y2={yLow}
                    stroke={color}
                    strokeWidth={1.1}
                  />
                  <rect
                    x={p.x - computed.candleWidth / 2}
                    y={bodyTop}
                    width={computed.candleWidth}
                    height={bodyHeight}
                    fill={isUp ? "var(--chart-bg)" : color}
                    stroke={color}
                    strokeWidth={1.1}
                    rx={0.6}
                  />
                </g>
              );
            })}
          </g>
        ) : (
          <>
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
          </>
        )}

        {/* Moving Average Lines */}
        {computed.maSeries.map((ma) => (
          <path
            key={ma.period}
            d={ma.path}
            fill="none"
            stroke={ma.color}
            strokeWidth={1.4}
            strokeOpacity={0.85}
            strokeLinejoin="round"
            strokeLinecap="round"
            pointerEvents="none"
          />
        ))}

        {/* Price Reference Lines (Avg Cost / Target / Stop / Target Buy) */}
        {computed.referenceLines.map((line) => {
          const text = `${line.prefix} ${formatAxisPrice(line.price, currency)}`;
          const pillW = Math.max(92, text.length * 7.2 + 16);
          const pillX = width - padRight - pillW;
          return (
            <g key={line.id} pointerEvents="none">
              <line
                x1={padLeft}
                y1={line.y}
                x2={width - padRight}
                y2={line.y}
                stroke={line.stroke}
                strokeWidth={1.3}
                strokeDasharray={line.strokeDasharray}
              />
              <rect
                x={pillX}
                y={line.labelTop}
                width={pillW}
                height={line.pillHeight}
                rx={4}
                fill={line.pillBg}
                stroke={line.pillBorder}
                strokeWidth={0.8}
              />
              <text
                x={pillX + pillW / 2}
                y={line.labelTop + 11}
                textAnchor="middle"
                fontSize={9.5}
                fontWeight={600}
                fill={line.pillInk}
                className="tabular-nums"
              >
                {text}
              </text>
            </g>
          );
        })}
        {/* Stock Split Vertical Lines & Badges */}
        {computed.visibleSplits.map((s) => {
          const pillW = Math.max(54, s.label.length * 7.5 + 12);
          const pillX = Math.max(
            padLeft,
            Math.min(width - padRight - pillW, s.x - pillW / 2),
          );
          return (
            <g key={s.id} pointerEvents="none">
              <line
                x1={s.x}
                y1={padTop}
                x2={s.x}
                y2={effectiveShowVolume ? volumeTop + volumeBandH : padTop + plotH}
                stroke="#d97706"
                strokeWidth={1.2}
                strokeDasharray="4 3"
                strokeOpacity={0.75}
              />
              <rect
                x={pillX}
                y={padTop - 16}
                width={pillW}
                height={14}
                rx={4}
                fill="#fef3c7"
                stroke="#f59e0b"
                strokeWidth={0.8}
              />
              <text
                x={pillX + pillW / 2}
                y={padTop - 6}
                textAnchor="middle"
                fontSize={8.5}
                fontWeight={700}
                fill="#92400e"
              >
                {s.label}
              </text>
            </g>
          );
        })}
      </>
    );
  }, [
    computed,
    gradientId,
    width,
    height,
    currency,
    effectiveShowVolume,
    volumeTop,
    volumeBandH,
    plotH,
    effectiveChartStyle,
  ]);

  if (!computed) {
    return (
      <div className="rounded-xl border border-hairline bg-subtle/40 p-6 text-center text-xs text-ink-muted">
        価格推移データがありません。
      </div>
    );
  }

  const isPositive = computed.changeRatio >= 0;
  const displayPoint =
    activePoint ?? computed.plottedPoints[computed.plottedPoints.length - 1];
  const displayPrice = displayPoint.close;
  const displayDate = displayPoint.date;
  const vsAvgCost =
    typeof avgCost === "number" && avgCost > 0
      ? (displayPrice - avgCost) / avgCost
      : null;
  const calloutTrades =
    activeClusterTrades.length > 0 ? activeClusterTrades : tradesNearActivePoint;

  return (
    <div className="space-y-3">
      {/* Top Toolbar: Range, Chart Style & Source */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setRange(opt.value);
                  setHoverIndex(null);
                  setHoveredClusterId(null);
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

          {supportsOhlc && (
            <div
              role="group"
              aria-label="チャート表示形式"
              className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => setChartStyle("line")}
                className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                  effectiveChartStyle === "line"
                    ? "bg-card text-ink shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                折れ線
              </button>
              <button
                type="button"
                onClick={() => setChartStyle("candle")}
                className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                  effectiveChartStyle === "candle"
                    ? "bg-card text-ink shadow-2xs"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                ローソク足
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
              series.source === "yahoo" || series.source === "fund_nav"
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

      {/* Live Inspection Readout Bar (fixed single-line readout row so scrubbing never shifts SVG height) */}
      <div className="flex flex-col gap-1.5 rounded-lg border border-hairline bg-subtle/60 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-h-5 flex-nowrap items-baseline gap-x-2.5 overflow-hidden whitespace-nowrap">
          <span className="tabular-nums shrink-0 font-medium text-ink-muted">
            {formatDateJP(displayDate)}
          </span>
          <span className="tabular-nums shrink-0 text-sm font-bold text-ink">
            {formatCurrency(displayPrice, currency)}
          </span>
          {effectiveChartStyle === "candle" &&
            typeof displayPoint.open === "number" &&
            typeof displayPoint.high === "number" &&
            typeof displayPoint.low === "number" && (
              <span className="tabular-nums hidden shrink-0 text-[11px] text-ink-secondary sm:inline">
                始 {formatAxisPrice(displayPoint.open, currency)} / 高{" "}
                {formatAxisPrice(displayPoint.high, currency)} / 安{" "}
                {formatAxisPrice(displayPoint.low, currency)}
              </span>
            )}
          {effectiveShowVolume &&
            typeof displayPoint.volume === "number" &&
            displayPoint.volume > 0 && (
              <span className="tabular-nums shrink-0 text-[11px] text-ink-muted">
                出来高 {formatVolume(displayPoint.volume)}
              </span>
            )}
          {activePoint ? (
            vsAvgCost !== null && (
              <span
                className={`tabular-nums shrink-0 text-[11px] font-semibold ${
                  vsAvgCost >= 0 ? "text-gain" : "text-loss"
                }`}
              >
                取得比 {formatPercent(vsAvgCost)}
              </span>
            )
          ) : (
            <span
              className={`tabular-nums shrink-0 text-[11px] font-semibold ${
                isPositive ? "text-gain" : "text-loss"
              }`}
            >
              騰落 {formatPercent(computed.changeRatio)}
            </span>
          )}
        </div>

        {/* Overlay toggles */}
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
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
          {hasAnyPriceLine && (
            <label className="inline-flex cursor-pointer items-center gap-1 text-ink-secondary select-none">
              <input
                type="checkbox"
                checked={showPriceLines}
                onChange={(e) => setShowPriceLines(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-brand"
              />
              <span>目標・買値ライン</span>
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
          {points.length >= 13 && (
            <label className="inline-flex cursor-pointer items-center gap-1 text-ink-secondary select-none">
              <input
                type="checkbox"
                checked={showMa}
                onChange={(e) => setShowMa(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-brand"
              />
              <span>移動平均</span>
            </label>
          )}
          {supportsVolume && (
            <label className="inline-flex cursor-pointer items-center gap-1 text-ink-secondary select-none">
              <input
                type="checkbox"
                checked={showVolume}
                onChange={(e) => setShowVolume(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-brand"
              />
              <span>出来高</span>
            </label>
          )}
          {mergedSplits.length > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-1 text-amber-800 select-none">
              <input
                type="checkbox"
                checked={applySplitAdjustment}
                onChange={(e) => setApplySplitAdjustment(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-amber-600"
              />
              <span>分割補正</span>
            </label>
          )}
        </div>
      </div>

      {/* SVG Price Chart (isolated opaque layer, zero layout shift above SVG during drag) */}
      <div className="relative isolate overflow-hidden rounded-xl border border-hairline bg-card p-2 [backface-visibility:hidden] [transform:translateZ(0)]">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          className="block h-auto w-full touch-none select-none"
          role="img"
          aria-label={`${symbol}の価格推移と売買タイミングチャート`}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={handleSvgPointerDown}
          onPointerEnter={handleSvgPointerEnter}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerEnd}
          onPointerCancel={handleSvgPointerEnd}
          onPointerLeave={(e) => {
            if (
              e.pointerType !== "touch" &&
              activePointerIdRef.current === null
            ) {
              setHoverIndex(null);
              setHoveredClusterId(null);
              svgRectRef.current = null;
            }
          }}
        >
          {staticChartLayers}

          {/* Hover / Touch Crosshair */}
          {activePoint && (
            <g pointerEvents="none">
              <line
                x1={activePoint.x}
                y1={padTop}
                x2={activePoint.x}
                y2={effectiveShowVolume ? volumeTop + volumeBandH : padTop + plotH}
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

          {/* Clustered Trade Timing Markers */}
          {showTrades &&
            computed.tradeClusters.map((cluster) => {
              const isHighlighted =
                cluster.id === hoveredClusterId ||
                (highlightedTradeId !== null &&
                  cluster.trades.some((t) => t.id === highlightedTradeId));
              const fill =
                cluster.kind === "BUY"
                  ? "#047857"
                  : cluster.kind === "SELL"
                    ? "#be123c"
                    : "#4338ca";
              const haloFill =
                cluster.kind === "BUY"
                  ? "#d1fae5"
                  : cluster.kind === "SELL"
                    ? "#ffe4e6"
                    : "#e0e7ff";
              const isMulti = cluster.trades.length > 1;
              const label =
                cluster.kind === "MIXED"
                  ? `買売`
                  : isMulti
                    ? `${cluster.kind === "BUY" ? "買" : "売"}${cluster.trades.length}`
                    : cluster.kind === "BUY"
                      ? "買"
                      : "売";
              const r = isHighlighted ? 9 : 7;

              return (
                <g
                  key={cluster.id}
                  className="cursor-pointer"
                  onPointerEnter={() => setHoveredClusterId(cluster.id)}
                  onPointerLeave={() => setHoveredClusterId(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoveredClusterId((prev) =>
                      prev === cluster.id ? null : cluster.id,
                    );
                    onSelectTrade?.(cluster.trades[0]);
                  }}
                >
                  {/* Subtle vertical drop line */}
                  <line
                    x1={cluster.x}
                    y1={cluster.y}
                    x2={cluster.x}
                    y2={padTop + plotH}
                    stroke={fill}
                    strokeOpacity={isHighlighted ? 0.5 : 0.2}
                    strokeDasharray="2 3"
                    strokeWidth={isHighlighted ? 1.4 : 1}
                  />
                  {isMulti ? (
                    <>
                      {isHighlighted && (
                        <rect
                          x={cluster.x - 18}
                          y={cluster.y - 12}
                          width={36}
                          height={24}
                          rx={12}
                          fill={haloFill}
                        />
                      )}
                      <rect
                        x={cluster.x - 14}
                        y={cluster.y - 8.5}
                        width={28}
                        height={17}
                        rx={8.5}
                        fill={fill}
                        stroke="#ffffff"
                        strokeWidth={2}
                      />
                    </>
                  ) : (
                    <>
                      {isHighlighted && (
                        <circle
                          cx={cluster.x}
                          cy={cluster.y}
                          r={r + 5}
                          fill={haloFill}
                        />
                      )}
                      <circle
                        cx={cluster.x}
                        cy={cluster.y}
                        r={r}
                        fill={fill}
                        stroke="#ffffff"
                        strokeWidth={2}
                      />
                    </>
                  )}
                  <text
                    x={cluster.x}
                    y={cluster.y + 3.1}
                    textAnchor="middle"
                    fontSize={isMulti ? 8.2 : isHighlighted ? 9 : 8}
                    fontWeight={700}
                    fill="#ffffff"
                    pointerEvents="none"
                  >
                    {label}
                  </text>
                </g>
              );
            })}
        </svg>
      </div>

      {/* Active Trade Callout (placed below SVG so dragging never shifts the chart vertically) */}
      {calloutTrades.length > 0 && (
        <div className="rounded-lg border border-brand/25 bg-brand-soft/60 px-3 py-2 text-xs">
          {calloutTrades.length > 1 && (
            <div className="mb-1 text-[10px] font-semibold text-brand">
              この付近の売買記録（{calloutTrades.length}件）
            </div>
          )}
          {calloutTrades.map((t) => {
            const adj = adjustedTradesMap.get(t.id);
            const hasSplitAdj = Boolean(adj && Math.abs(adj.factor - 1) > 0.001);
            return (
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
                  {hasSplitAdj && adj ? (
                    <span className="tabular-nums font-medium text-ink">
                      補正後 {formatQuantity(adj.adjustedQuantity, t.market)} ×{" "}
                      {formatCurrency(adj.adjustedPrice, t.currency)}
                      <span className="ml-1 text-[11px] font-normal text-ink-muted">
                        （約定時 {formatQuantity(t.quantity, t.market)} ×{" "}
                        {formatCurrency(t.price, t.currency)}）
                      </span>
                    </span>
                  ) : (
                    <span className="tabular-nums font-medium text-ink">
                      {formatQuantity(t.quantity, t.market)} ×{" "}
                      {formatCurrency(t.price, t.currency)}
                    </span>
                  )}
                  <span className="rounded bg-card px-1.5 py-0.5 text-[10px] text-ink-secondary">
                    {ACCOUNT_LABELS[t.accountType]}
                  </span>
                </div>
                {t.memo && (
                  <span className="text-[11px] text-ink-secondary">{t.memo}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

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
          {computed.maSeries.map((ma) => (
            <span key={ma.period} className="inline-flex items-center gap-1">
              <span
                className="inline-block h-0.5 w-3 rounded-full"
                style={{ backgroundColor: ma.color }}
              />
              {ma.label}
            </span>
          ))}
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
