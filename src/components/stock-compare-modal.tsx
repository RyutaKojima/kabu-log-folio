"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  evaluateDividendSafety,
  type DividendSafetyLevel,
  type DividendSafetyResult,
} from "@/lib/dividend-safety";
import {
  MARKET_LABELS,
  formatCurrency,
  formatDateJP,
  formatJpyMasked,
  formatPaymentMonths,
  formatPercent,
} from "@/lib/format";
import { resolveFundCode } from "@/lib/fund-nav";
import { buildAnchoredPriceSeries } from "@/lib/price-series";
import {
  COMPARE_COLORS,
  MAX_COMPARE_ITEMS,
  findBestIndices,
  normalizeComparisonSeries,
  type CompareCandidate,
} from "@/lib/stock-compare";
import type {
  DataMode,
  DividendHistoryResponse,
  PriceHistoryRange,
  PriceHistoryResponse,
  PricePoint,
} from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

type CompareRange = Exclude<PriceHistoryRange, "all">;

const RANGE_OPTIONS: Array<{ value: CompareRange; label: string }> = [
  { value: "3m", label: "3M" },
  { value: "6m", label: "6M" },
  { value: "1y", label: "1Y" },
  { value: "3y", label: "3Y" },
];

const SAFETY_LEVEL_CLASSES: Record<DividendSafetyLevel, string> = {
  excellent: "bg-emerald-50 text-emerald-800 border-emerald-200",
  stable: "bg-subtle text-ink-secondary border-hairline",
  caution: "bg-amber-50 text-amber-800 border-amber-200",
  risk: "bg-loss-bg text-loss border-rose-200",
};

const SOURCE_LABELS: Record<CompareCandidate["source"], string> = {
  holding: "保有中",
  watchlist: "ウォッチ",
  both: "保有・ウォッチ",
};

// Module-level caches keep re-opening or toggling ranges fast without extra API hits
const priceHistoryCache = new Map<string, PricePoint[]>();
const dividendHistoryCache = new Map<string, DividendHistoryResponse>();

interface StockCompareModalProps {
  open: boolean;
  candidates: CompareCandidate[];
  selectedKeys: string[];
  dataMode: DataMode;
  privacyMode: boolean;
  onAddKey: (symbolKey: string) => void;
  onRemoveKey: (symbolKey: string) => void;
  onClearKeys: () => void;
  onClose: () => void;
}

export function StockCompareModal({
  open,
  candidates,
  selectedKeys,
  dataMode,
  privacyMode,
  onAddKey,
  onRemoveKey,
  onClearKeys,
  onClose,
}: StockCompareModalProps) {
  useBodyScrollLock(open, onClose);

  const [range, setRange] = useState<CompareRange>("1y");
  const [preferLiveInSample, setPreferLiveInSample] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [priceFetchMap, setPriceFetchMap] = useState<
    Record<string, { points: PricePoint[]; error?: boolean }>
  >({});
  const [divFetchMap, setDivFetchMap] = useState<
    Record<string, DividendHistoryResponse | "error">
  >({});
  const svgRef = useRef<SVGSVGElement | null>(null);

  const selectedCandidates = useMemo(() => {
    const byKey = new Map(candidates.map((c) => [c.symbolKey, c]));
    return selectedKeys
      .map((k) => byKey.get(k))
      .filter((c): c is CompareCandidate => Boolean(c));
  }, [candidates, selectedKeys]);

  const unselectedHoldingOptions = useMemo(
    () =>
      candidates.filter(
        (c) =>
          !selectedKeys.includes(c.symbolKey) &&
          (c.source === "holding" || c.source === "both"),
      ),
    [candidates, selectedKeys],
  );
  const unselectedWatchOptions = useMemo(
    () =>
      candidates.filter(
        (c) => !selectedKeys.includes(c.symbolKey) && c.source === "watchlist",
      ),
    [candidates, selectedKeys],
  );

  const shouldFetchLive = dataMode === "real" || preferLiveInSample;

  // Fetch price histories for selected candidates
  useEffect(() => {
    if (!open || !shouldFetchLive || selectedCandidates.length === 0) return;
    const controllers: AbortController[] = [];

    for (const c of selectedCandidates) {
      const fetchSymbol =
        c.market === "FUND"
          ? resolveFundCode({ symbol: c.symbol, name: c.name, market: c.market })
          : c.symbol.trim().toUpperCase();
      if (!fetchSymbol) continue;
      const reqKey = `${c.symbolKey}|${range}`;
      if (priceHistoryCache.has(reqKey)) continue;

      const controller = new AbortController();
      controllers.push(controller);
      const params = new URLSearchParams({
        symbol: fetchSymbol,
        market: c.market,
        range,
      });

      fetch(`/api/price-history?${params.toString()}`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          const body = (await res.json()) as PriceHistoryResponse;
          if (!res.ok || !Array.isArray(body.points) || body.points.length < 2) {
            if (!controller.signal.aborted) {
              setPriceFetchMap((prev) => ({
                ...prev,
                [reqKey]: { points: [], error: true },
              }));
            }
            return;
          }
          priceHistoryCache.set(reqKey, body.points);
          if (!controller.signal.aborted) {
            setPriceFetchMap((prev) => ({
              ...prev,
              [reqKey]: { points: body.points },
            }));
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setPriceFetchMap((prev) => ({
            ...prev,
            [reqKey]: { points: [], error: true },
          }));
        });
    }

    return () => {
      for (const ctrl of controllers) ctrl.abort();
    };
  }, [open, shouldFetchLive, selectedCandidates, range]);

  // Fetch dividend histories for safety comparison (JP & US only)
  useEffect(() => {
    if (!open || selectedCandidates.length === 0) return;
    const controllers: AbortController[] = [];

    for (const c of selectedCandidates) {
      if (c.market === "FUND" || !c.symbol.trim()) continue;
      if (dividendHistoryCache.has(c.symbolKey)) continue;

      const controller = new AbortController();
      controllers.push(controller);
      fetch(
        `/api/dividend-history?symbol=${encodeURIComponent(c.symbol)}&market=${c.market}`,
        { signal: controller.signal },
      )
        .then(async (res) => {
          const body = (await res.json()) as DividendHistoryResponse;
          if (!res.ok || body.status === "error") {
            if (!controller.signal.aborted) {
              setDivFetchMap((prev) => ({ ...prev, [c.symbolKey]: "error" }));
            }
            return;
          }
          dividendHistoryCache.set(c.symbolKey, body);
          if (!controller.signal.aborted) {
            setDivFetchMap((prev) => ({ ...prev, [c.symbolKey]: body }));
          }
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setDivFetchMap((prev) => ({ ...prev, [c.symbolKey]: "error" }));
        });
    }

    return () => {
      for (const ctrl of controllers) ctrl.abort();
    };
  }, [open, selectedCandidates]);

  const seriesByKey = useMemo<Record<string, PricePoint[]>>(() => {
    const out: Record<string, PricePoint[]> = {};
    for (const c of selectedCandidates) {
      const reqKey = `${c.symbolKey}|${range}`;
      const cached = shouldFetchLive
        ? (priceHistoryCache.get(reqKey) ?? priceFetchMap[reqKey]?.points)
        : undefined;
      if (cached && cached.length >= 2) {
        out[c.symbolKey] = cached;
      } else {
        const simulated = buildAnchoredPriceSeries({
          symbol: c.symbol || "FUND",
          market: c.market,
          currency: c.currency,
          currentPrice: c.currentPrice > 0 ? c.currentPrice : 1000,
          updatedAt: c.updatedAt,
          trades: [],
          range,
          mode: "simulated",
        });
        out[c.symbolKey] = simulated.points;
      }
    }
    return out;
  }, [selectedCandidates, range, shouldFetchLive, priceFetchMap]);

  const normalized = useMemo(
    () =>
      normalizeComparisonSeries(
        seriesByKey,
        selectedCandidates.map((c) => c.symbolKey),
      ),
    [seriesByKey, selectedCandidates],
  );

  const safetyByKey = useMemo(() => {
    const map: Record<string, DividendSafetyResult | null | "loading" | "error"> =
      {};
    for (const c of selectedCandidates) {
      if (c.market === "FUND" || !c.symbol.trim()) {
        map[c.symbolKey] = null;
        continue;
      }
      const cached = dividendHistoryCache.get(c.symbolKey);
      const fetched = divFetchMap[c.symbolKey];
      if (cached) {
        map[c.symbolKey] = evaluateDividendSafety(cached.events);
      } else if (fetched === "error") {
        map[c.symbolKey] = "error";
      } else if (fetched) {
        map[c.symbolKey] = evaluateDividendSafety(fetched.events);
      } else {
        map[c.symbolKey] = "loading";
      }
    }
    return map;
  }, [selectedCandidates, divFetchMap]);

  const bestDivYieldIdx = useMemo(
    () =>
      findBestIndices(
        selectedCandidates.map((c) => c.dividendYieldNet),
        "max",
      ),
    [selectedCandidates],
  );
  const bestTotalYieldIdx = useMemo(
    () =>
      findBestIndices(
        selectedCandidates.map((c) => c.totalYieldNet),
        "max",
      ),
    [selectedCandidates],
  );
  const bestSafetyIdx = useMemo(
    () =>
      findBestIndices(
        selectedCandidates.map((c) => {
          const s = safetyByKey[c.symbolKey];
          return s && typeof s === "object" ? s.score : null;
        }),
        "max",
      ),
    [selectedCandidates, safetyByKey],
  );
  const bestReturnIdx = useMemo(
    () =>
      findBestIndices(
        selectedCandidates.map(
          (c) => normalized.series[c.symbolKey]?.periodReturnRatio ?? null,
        ),
        "max",
      ),
    [selectedCandidates, normalized],
  );

  const isAnyUsingFallback = useMemo(() => {
    if (!shouldFetchLive) return true;
    return selectedCandidates.some((c) => {
      const reqKey = `${c.symbolKey}|${range}`;
      const pts = priceHistoryCache.get(reqKey) ?? priceFetchMap[reqKey]?.points;
      return !pts || pts.length < 2;
    });
  }, [selectedCandidates, range, shouldFetchLive, priceFetchMap]);

  // Chart geometry
  const svgW = 720;
  const svgH = 240;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const chartGeometry = useMemo(() => {
    const count = normalized.dates.length;
    if (count < 2 || selectedCandidates.length === 0) return null;

    let minV = 100;
    let maxV = 100;
    for (const c of selectedCandidates) {
      const vals = normalized.series[c.symbolKey]?.values ?? [];
      for (const v of vals) {
        if (typeof v === "number" && Number.isFinite(v)) {
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }
    const span = Math.max(4, maxV - minV);
    const pad = span * 0.12;
    const yMin = minV - pad;
    const yMax = maxV + pad;
    const ySpan = Math.max(1, yMax - yMin);

    const xAt = (i: number) => padL + (i / (count - 1)) * plotW;
    const yAt = (v: number) => padT + (1 - (v - yMin) / ySpan) * plotH;

    const paths = selectedCandidates.map((c, idx) => {
      const vals = normalized.series[c.symbolKey]?.values ?? [];
      let started = false;
      const cmds: string[] = [];
      for (let i = 0; i < vals.length; i += 1) {
        const v = vals[i];
        if (typeof v !== "number" || !Number.isFinite(v)) continue;
        cmds.push(
          `${started ? "L" : "M"} ${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`,
        );
        started = true;
      }
      return {
        symbolKey: c.symbolKey,
        color: COMPARE_COLORS[idx % COMPARE_COLORS.length],
        d: cmds.join(" "),
      };
    });

    const ticks = [0, 0.33, 0.66, 1].map((f) => {
      const value = yMin + ySpan * f;
      return { value, y: yAt(value) };
    });

    return {
      count,
      xAt,
      yAt,
      base100Y: yAt(100),
      ticks,
      paths,
    };
  }, [normalized, selectedCandidates, plotW, plotH]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!chartGeometry || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * svgW;
    const ratio = (relX - padL) / plotW;
    const idx = Math.round(ratio * (chartGeometry.count - 1));
    const clamped = Math.max(0, Math.min(chartGeometry.count - 1, idx));
    setHoverIdx(clamped);
  };

  if (!open) return null;

  const activeDateIdx =
    hoverIdx !== null && hoverIdx < normalized.dates.length
      ? hoverIdx
      : normalized.dates.length - 1;
  const activeDate =
    activeDateIdx >= 0 ? normalized.dates[activeDateIdx] : null;

  return (
    <div
      className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stock-compare-title"
      onClick={onClose}
    >
      <div aria-hidden="true" className="fixed inset-0 bg-ink/45" />
      <div
        className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[92dvh] sm:max-w-5xl sm:rounded-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="stock-compare-title"
              className="text-base font-bold text-ink sm:text-lg"
            >
              銘柄の横並び比較（最大{MAX_COMPARE_ITEMS}銘柄）
            </h2>
            <p className="mt-0.5 text-xs text-ink-secondary">
              正規化価格推移（開始点=100）・配当・株主優待・配当安全性・52週レンジを横並びで比較できます。
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {selectedKeys.length > 0 && (
              <button
                type="button"
                onClick={onClearKeys}
                className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle hover:text-ink"
              >
                全解除
              </button>
            )}
            <button
              type="button"
              id="close-stock-compare"
              onClick={onClose}
              aria-label="閉じる"
              className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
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
        </div>

        {/* Selected Slots Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-subtle/60 p-3">
          {selectedCandidates.map((c, idx) => (
            <span
              key={c.symbolKey}
              className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-ink shadow-2xs"
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{
                  backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length],
                }}
              />
              {c.market !== "FUND" && c.symbol && (
                <span className="font-mono text-[11px] text-brand">
                  {c.symbol}
                </span>
              )}
              <span className="max-w-[140px] truncate">{c.name}</span>
              <button
                type="button"
                onClick={() => onRemoveKey(c.symbolKey)}
                aria-label={`${c.name}を比較から外す`}
                className="ml-0.5 rounded-full px-1 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ×
              </button>
            </span>
          ))}

          {selectedCandidates.length < MAX_COMPARE_ITEMS &&
            (unselectedHoldingOptions.length > 0 ||
              unselectedWatchOptions.length > 0) && (
              <select
                aria-label="比較銘柄を追加"
                value=""
                onChange={(e) => {
                  if (e.target.value) onAddKey(e.target.value);
                }}
                className="rounded-lg border border-dashed border-border-strong bg-card px-2.5 py-1 text-xs font-semibold text-ink-secondary focus:border-brand focus:outline-none"
              >
                <option value="">＋ 銘柄を追加...</option>
                {unselectedHoldingOptions.length > 0 && (
                  <optgroup label="保有中銘柄">
                    {unselectedHoldingOptions.map((c) => (
                      <option key={c.symbolKey} value={c.symbolKey}>
                        {c.market !== "FUND" && c.symbol ? `${c.symbol} ` : ""}
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {unselectedWatchOptions.length > 0 && (
                  <optgroup label="ウォッチリスト">
                    {unselectedWatchOptions.map((c) => (
                      <option key={c.symbolKey} value={c.symbolKey}>
                        {c.market !== "FUND" && c.symbol ? `${c.symbol} ` : ""}
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            )}
        </div>

        {selectedCandidates.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-border-strong p-10 text-center text-xs text-ink-muted">
            比較する銘柄を上部の「＋ 銘柄を追加...」から選んでください（2〜4銘柄）。
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* Normalized Price Comparison Chart */}
            <section className="rounded-xl border border-hairline bg-canvas/40 p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-ink">
                    正規化価格推移（基準日 = 100）
                  </h3>
                  {isAnyUsingFallback && (
                    <p className="mt-0.5 text-[10px] text-ink-muted">
                      ※ 市場履歴が未取得またはサンプル表示のため、一部銘柄は参考シミュレーション推移を含みます。
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {dataMode === "sample" && (
                    <button
                      type="button"
                      onClick={() => setPreferLiveInSample((prev) => !prev)}
                      className="rounded-md border border-hairline bg-card px-2 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft"
                    >
                      {preferLiveInSample ? "参考推移に戻す" : "市場データを取得"}
                    </button>
                  )}
                  <div className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs">
                    {RANGE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setRange(opt.value);
                          setHoverIdx(null);
                        }}
                        className={`rounded-md px-2 py-1 font-semibold transition-colors ${
                          range === opt.value
                            ? "bg-card text-brand shadow-2xs"
                            : "text-ink-secondary hover:text-ink"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Readout Bar */}
              <div className="tabular-nums mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                {activeDate && (
                  <span className="font-semibold text-ink-muted">
                    {formatDateJP(activeDate)}
                  </span>
                )}
                {selectedCandidates.map((c, idx) => {
                  const val =
                    activeDateIdx >= 0
                      ? normalized.series[c.symbolKey]?.values[activeDateIdx]
                      : null;
                  const diffRatio =
                    typeof val === "number" ? (val - 100) / 100 : null;
                  return (
                    <span key={c.symbolKey} className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor:
                            COMPARE_COLORS[idx % COMPARE_COLORS.length],
                        }}
                      />
                      <span className="max-w-[110px] truncate text-ink-secondary">
                        {c.symbol || c.name}
                      </span>
                      {typeof val === "number" ? (
                        <>
                          <strong className="text-ink">{val.toFixed(1)}</strong>
                          {diffRatio !== null && (
                            <span
                              className={`font-semibold ${
                                diffRatio >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
                              ({formatPercent(diffRatio)})
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </span>
                  );
                })}
              </div>

              {chartGeometry && (
                <div className="mt-2">
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="h-52 w-full touch-none select-none sm:h-56"
                    onPointerMove={handlePointerMove}
                    onPointerLeave={() => setHoverIdx(null)}
                  >
                    <rect
                      x={padL}
                      y={padT}
                      width={plotW}
                      height={plotH}
                      fill="var(--chart-bg)"
                      rx={6}
                    />
                    {chartGeometry.ticks.map((t, idx) => (
                      <g key={idx}>
                        <line
                          x1={padL}
                          x2={svgW - padR}
                          y1={t.y}
                          y2={t.y}
                          stroke="var(--chart-grid)"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={padL - 6}
                          y={t.y + 3.5}
                          textAnchor="end"
                          fontSize="10"
                          fill="var(--chart-axis)"
                          className="tabular-nums"
                        >
                          {t.value.toFixed(0)}
                        </text>
                      </g>
                    ))}
                    <line
                      x1={padL}
                      x2={svgW - padR}
                      y1={chartGeometry.base100Y}
                      y2={chartGeometry.base100Y}
                      stroke="var(--chart-axis)"
                      strokeWidth={1}
                      opacity={0.45}
                    />
                    {[0, Math.floor((chartGeometry.count - 1) / 2), chartGeometry.count - 1].map(
                      (i, idx) => (
                        <text
                          key={idx}
                          x={chartGeometry.xAt(i)}
                          y={svgH - 6}
                          textAnchor={
                            idx === 0 ? "start" : idx === 2 ? "end" : "middle"
                          }
                          fontSize="10"
                          fill="var(--chart-axis)"
                        >
                          {formatDateJP(normalized.dates[i])}
                        </text>
                      ),
                    )}
                    {chartGeometry.paths.map((p) => (
                      <path
                        key={p.symbolKey}
                        d={p.d}
                        fill="none"
                        stroke={p.color}
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ))}
                    {hoverIdx !== null && hoverIdx < chartGeometry.count && (
                      <line
                        x1={chartGeometry.xAt(hoverIdx)}
                        x2={chartGeometry.xAt(hoverIdx)}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="var(--chart-axis)"
                        strokeDasharray="3 3"
                      />
                    )}
                  </svg>
                </div>
              )}
            </section>

            {/* Side-by-side Matrix Table */}
            <div className="overflow-x-auto rounded-xl border border-hairline">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline bg-subtle/70">
                    <th className="sticky left-0 z-10 w-36 bg-subtle/95 px-3 py-3 font-semibold text-ink-secondary">
                      比較項目
                    </th>
                    {selectedCandidates.map((c, idx) => (
                      <th key={c.symbolKey} className="min-w-[160px] px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor:
                                COMPARE_COLORS[idx % COMPARE_COLORS.length],
                            }}
                          />
                          {c.market !== "FUND" && c.symbol && (
                            <span className="font-mono text-[11px] font-bold text-brand">
                              {c.symbol}
                            </span>
                          )}
                          <span className="rounded bg-card px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                            {SOURCE_LABELS[c.source]}
                          </span>
                        </div>
                        <div className="mt-1 line-clamp-2 font-bold text-ink">
                          {c.name}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular-nums divide-y divide-hairline">
                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      市場 / セクター
                    </th>
                    {selectedCandidates.map((c) => (
                      <td key={c.symbolKey} className="px-3 py-2.5 text-ink">
                        <div>{MARKET_LABELS[c.market]}</div>
                        <div className="text-[11px] text-ink-muted">
                          {c.sector || "未分類"}
                        </div>
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      現在値 / 前日比
                    </th>
                    {selectedCandidates.map((c) => (
                      <td key={c.symbolKey} className="px-3 py-2.5">
                        <div className="font-bold text-ink">
                          {c.currentPrice > 0
                            ? formatCurrency(c.currentPrice, c.currency)
                            : "未設定"}
                        </div>
                        {c.dayChangeRatio !== null && (
                          <div
                            className={`text-[11px] font-semibold ${
                              c.dayChangeRatio >= 0 ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatPercent(c.dayChangeRatio)}
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      期間騰落率 ({range.toUpperCase()})
                    </th>
                    {selectedCandidates.map((c, idx) => {
                      const ret =
                        normalized.series[c.symbolKey]?.periodReturnRatio ?? null;
                      const isBest = bestReturnIdx.has(idx);
                      return (
                        <td
                          key={c.symbolKey}
                          className={`px-3 py-2.5 ${isBest ? "bg-gain-bg/50" : ""}`}
                        >
                          {ret !== null ? (
                            <span
                              className={`font-bold ${
                                ret >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
                              {formatPercent(ret)}
                              {isBest && (
                                <span className="ml-1 rounded bg-gain-bg px-1 py-0.5 text-[10px] text-gain">
                                  TOP
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      予想配当利回り
                    </th>
                    {selectedCandidates.map((c, idx) => {
                      const isBest = bestDivYieldIdx.has(idx);
                      return (
                        <td
                          key={c.symbolKey}
                          className={`px-3 py-2.5 ${isBest ? "bg-gain-bg/50" : ""}`}
                        >
                          {c.dividendYieldNet !== null ? (
                            <>
                              <div className="font-bold text-gain">
                                {formatPercent(c.dividendYieldNet, false)}
                                <span className="ml-1 text-[10px] font-normal text-ink-muted">
                                  税引後
                                </span>
                                {isBest && (
                                  <span className="ml-1 rounded bg-gain-bg px-1 py-0.5 text-[10px] text-gain">
                                    TOP
                                  </span>
                                )}
                              </div>
                              {c.dividendYieldGross !== null && (
                                <div className="text-[10px] text-ink-muted">
                                  税引前 {formatPercent(c.dividendYieldGross, false)}
                                </div>
                              )}
                            </>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      優待 / 総合利回り
                    </th>
                    {selectedCandidates.map((c, idx) => {
                      const isBest = bestTotalYieldIdx.has(idx);
                      return (
                        <td
                          key={c.symbolKey}
                          className={`px-3 py-2.5 ${isBest ? "bg-gain-bg/50" : ""}`}
                        >
                          <div className="font-bold text-ink">
                            {c.totalYieldNet !== null
                              ? formatPercent(c.totalYieldNet, false)
                              : "—"}
                            {isBest && (
                              <span className="ml-1 rounded bg-gain-bg px-1 py-0.5 text-[10px] text-gain">
                                TOP
                              </span>
                            )}
                          </div>
                          {c.annualBenefitJpy > 0 ? (
                            <div className="text-[10px] text-amber-800">
                              優待 {formatJpyMasked(c.annualBenefitJpy, privacyMode)}/年
                              {c.yutaiMinShares ? ` (${c.yutaiMinShares}株)` : ""}
                            </div>
                          ) : (
                            <div className="text-[10px] text-ink-muted">
                              {c.market === "JP" ? "優待未登録" : "対象外"}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      配当安全性（履歴）
                    </th>
                    {selectedCandidates.map((c, idx) => {
                      const s = safetyByKey[c.symbolKey];
                      const isBest = bestSafetyIdx.has(idx);
                      return (
                        <td
                          key={c.symbolKey}
                          className={`px-3 py-2.5 ${isBest ? "bg-gain-bg/50" : ""}`}
                        >
                          {s === null ? (
                            <span className="text-ink-muted">対象外</span>
                          ) : s === "loading" ? (
                            <span className="text-ink-muted">取得中...</span>
                          ) : s === "error" ? (
                            <span className="text-ink-muted">取得不可</span>
                          ) : (
                            <div className="space-y-0.5">
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${SAFETY_LEVEL_CLASSES[s.level]}`}
                              >
                                {s.label} {s.score}点
                              </span>
                              <div className="text-[10px] text-ink-muted">
                                連続増配 {s.consecutiveIncreaseYears}年 / 減配{" "}
                                {s.cutCount}回
                              </div>
                              {s.cagr !== null && (
                                <div className="text-[10px] text-ink-muted">
                                  CAGR {formatPercent(s.cagr)}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      52週レンジ位置
                    </th>
                    {selectedCandidates.map((c) => {
                      const stat = normalized.series[c.symbolKey];
                      const pos = stat?.rangePosition52w ?? null;
                      return (
                        <td key={c.symbolKey} className="px-3 py-2.5">
                          {pos !== null &&
                          stat.low52w !== null &&
                          stat.high52w !== null ? (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10px] text-ink-muted">
                                <span>{formatCurrency(stat.low52w, c.currency)}</span>
                                <span className="font-bold text-ink">
                                  {(pos * 100).toFixed(0)}%
                                </span>
                                <span>{formatCurrency(stat.high52w, c.currency)}</span>
                              </div>
                              <div className="relative h-2 w-full rounded-full bg-subtle">
                                <div
                                  className="absolute top-1/2 h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand"
                                  style={{ left: `${Math.min(100, Math.max(0, pos * 100))}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-ink-muted">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      支払月 / 優待権利
                    </th>
                    {selectedCandidates.map((c) => (
                      <td key={c.symbolKey} className="px-3 py-2.5 text-[11px]">
                        <div>
                          配当:{" "}
                          <span className="font-medium text-ink">
                            {c.paymentMonths.length > 0
                              ? formatPaymentMonths(c.paymentMonths)
                              : "未設定"}
                          </span>
                        </div>
                        {c.market === "JP" && (
                          <div className="text-ink-muted">
                            優待:{" "}
                            {c.yutaiRightsMonths.length > 0
                              ? formatPaymentMonths(c.yutaiRightsMonths)
                              : "—"}
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      設定ライン
                    </th>
                    {selectedCandidates.map((c) => (
                      <td
                        key={c.symbolKey}
                        className="px-3 py-2.5 text-[11px] space-y-0.5"
                      >
                        <div>
                          買値目安:{" "}
                          <span className="font-semibold text-ink">
                            {typeof c.targetBuyPrice === "number" &&
                            c.targetBuyPrice > 0
                              ? formatCurrency(c.targetBuyPrice, c.currency)
                              : "—"}
                          </span>
                        </div>
                        <div>
                          目標株価:{" "}
                          <span className="font-semibold text-gain">
                            {typeof c.targetPrice === "number" && c.targetPrice > 0
                              ? formatCurrency(c.targetPrice, c.currency)
                              : "—"}
                          </span>
                        </div>
                        <div>
                          見直し:{" "}
                          <span className="font-semibold text-loss">
                            {typeof c.stopPrice === "number" && c.stopPrice > 0
                              ? formatCurrency(c.stopPrice, c.currency)
                              : "—"}
                          </span>
                        </div>
                      </td>
                    ))}
                  </tr>

                  <tr>
                    <th className="sticky left-0 bg-card px-3 py-2.5 font-medium text-ink-muted">
                      詳細チャート
                    </th>
                    {selectedCandidates.map((c) => (
                      <td key={c.symbolKey} className="px-3 py-2.5">
                        <Link
                          href={`/charts?symbol=${encodeURIComponent(c.symbolKey)}`}
                          className="font-semibold text-brand hover:underline"
                        >
                          チャートを開く →
                        </Link>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
