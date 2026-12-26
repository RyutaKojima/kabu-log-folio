"use client";

import { useMemo, useState } from "react";
import {
  analyzeDividendPortfolio,
  simulateDividendCut,
  type DividendHoldingRowInput,
} from "@/lib/dividend-analytics";
import { formatJpyMasked, formatPercent } from "@/lib/format";

type CompositionAxis = "symbol" | "sector" | "currency" | "account";

const AXIS_TABS: Array<{ id: CompositionAxis; label: string }> = [
  { id: "symbol", label: "銘柄別" },
  { id: "sector", label: "セクター別" },
  { id: "currency", label: "通貨別" },
  { id: "account", label: "口座別" },
];

const SLICE_PALETTE = [
  "#0f766e", // teal-700
  "#2563eb", // blue-600
  "#d97706", // amber-600
  "#7c3aed", // violet-600
  "#059669", // emerald-600
  "#e11d48", // rose-600
  "#0284c7", // sky-600
  "#64748b", // slate-500 (その他)
];

const LEVEL_META = {
  diversified: {
    label: "分散良好",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  moderate: {
    label: "やや集中",
    className: "border-amber-200 bg-amber-50 text-amber-800",
  },
  concentrated: {
    label: "高集中",
    className: "border-rose-200 bg-loss-bg text-loss",
  },
} as const;

interface DividendCompositionSectionProps {
  rows: DividendHoldingRowInput[];
  privacyMode: boolean;
}

export function DividendCompositionSection({
  rows,
  privacyMode,
}: DividendCompositionSectionProps) {
  const [axis, setAxis] = useState<CompositionAxis>("symbol");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [cutMode, setCutMode] = useState<"symbol" | "sector">("symbol");
  const [cutTargetKey, setCutTargetKey] = useState<string>("");
  const [cutRatePct, setCutRatePct] = useState<number>(50);

  const analysis = useMemo(() => analyzeDividendPortfolio(rows), [rows]);

  const rawSlices = useMemo(() => {
    if (axis === "symbol") return analysis.bySymbol;
    if (axis === "sector") return analysis.bySector;
    if (axis === "currency") return analysis.byCurrency;
    return analysis.byAccount;
  }, [axis, analysis]);

  // Group slices beyond top 7 into "その他" for clean donut rendering
  const chartSlices = useMemo(() => {
    if (rawSlices.length === 0) return [];
    const top = rawSlices.slice(0, 7);
    const rest = rawSlices.slice(7);
    const mapped = top.map((s, idx) => ({
      key: s.key,
      label: s.label,
      valueJpy: s.annualNetJpy,
      share: s.shareNet,
      count: s.count,
      color: SLICE_PALETTE[idx % (SLICE_PALETTE.length - 1)],
    }));
    if (rest.length > 0) {
      const restVal = rest.reduce((sum, s) => sum + s.annualNetJpy, 0);
      const restShare = rest.reduce((sum, s) => sum + s.shareNet, 0);
      mapped.push({
        key: "__OTHERS__",
        label: `その他 (${rest.length}件)`,
        valueJpy: restVal,
        share: restShare,
        count: rest.reduce((sum, s) => sum + s.count, 0),
        color: SLICE_PALETTE[SLICE_PALETTE.length - 1],
      });
    }
    return mapped;
  }, [rawSlices]);

  // Compute SVG donut arc stroke-dasharray segments
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = useMemo(() => {
    return chartSlices.reduce<
      Array<(typeof chartSlices)[number] & { dashArray: string; dashOffset: number }>
    >((acc, s) => {
      const prevLen = acc.reduce(
        (sum, item) => sum + item.share * circumference,
        0,
      );
      const len = Math.max(0, s.share * circumference);
      acc.push({
        ...s,
        dashArray: `${len} ${circumference}`,
        dashOffset: -prevLen,
      });
      return acc;
    }, []);
  }, [chartSlices, circumference]);

  const activeSlice =
    hoveredKey !== null
      ? (chartSlices.find((s) => s.key === hoveredKey) ?? null)
      : null;

  const cutOptions = useMemo(
    () =>
      cutMode === "symbol"
        ? analysis.bySymbol.map((s) => ({
            key: s.key,
            label: `${s.label} (${(s.shareNet * 100).toFixed(1)}%)`,
          }))
        : analysis.bySector.map((s) => ({
            key: s.key,
            label: `${s.label} (${(s.shareNet * 100).toFixed(1)}%)`,
          })),
    [cutMode, analysis],
  );

  const effectiveTargetKey =
    cutOptions.some((o) => o.key === cutTargetKey)
      ? cutTargetKey
      : (cutOptions[0]?.key ?? "");

  const cutSimulation = useMemo(
    () =>
      simulateDividendCut(analysis.bySymbol, {
        mode: cutMode,
        targetKey: effectiveTargetKey,
        cutRate: cutRatePct / 100,
      }),
    [analysis.bySymbol, cutMode, effectiveTargetKey, cutRatePct],
  );

  if (analysis.totalAnnualNetJpy <= 0) {
    return null;
  }

  const levelMeta = LEVEL_META[analysis.concentrationLevel];

  return (
    <section
      id="section-dividend-composition"
      className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-ink sm:text-base">
            配当ベース構成比・減配集中リスク診断
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            年間予想配当（税引後）の偏りを4軸で確認し、主力銘柄・セクターが減配した際の影響額を試算できます。
          </p>
        </div>
        <div
          role="tablist"
          aria-label="配当構成比の集計軸"
          className="inline-flex rounded-lg border border-hairline bg-subtle p-0.5 text-xs"
        >
          {AXIS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={axis === tab.id}
              onClick={() => {
                setAxis(tab.id);
                setHoveredKey(null);
              }}
              className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                axis === tab.id
                  ? "bg-card text-brand shadow-2xs"
                  : "text-ink-secondary hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-5 lg:grid-cols-12">
        {/* Left: Donut + Breakdown Bars */}
        <div className="lg:col-span-7 flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="relative mx-auto h-40 w-40 shrink-0">
            <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
              <circle
                cx={80}
                cy={80}
                r={radius}
                fill="none"
                stroke="var(--surface-subtle)"
                strokeWidth={22}
              />
              {donutSegments.map((seg) => (
                <circle
                  key={seg.key}
                  cx={80}
                  cy={80}
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={hoveredKey === seg.key ? 26 : 22}
                  strokeDasharray={seg.dashArray}
                  strokeDashoffset={seg.dashOffset}
                  className="cursor-pointer transition-all"
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                />
              ))}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              <div className="max-w-full truncate text-[10px] font-medium text-ink-muted">
                {activeSlice ? activeSlice.label : "年間配当計"}
              </div>
              <div className="tabular-nums mt-0.5 text-sm font-bold text-ink">
                {formatJpyMasked(
                  activeSlice ? activeSlice.valueJpy : analysis.totalAnnualNetJpy,
                  privacyMode,
                )}
              </div>
              {activeSlice && (
                <div className="tabular-nums text-[10px] font-semibold text-brand">
                  {(activeSlice.share * 100).toFixed(1)}%
                </div>
              )}
            </div>
          </div>

          <ul className="min-w-0 flex-1 space-y-2 text-xs">
            {chartSlices.map((s) => (
              <li
                key={s.key}
                onMouseEnter={() => setHoveredKey(s.key)}
                onMouseLeave={() => setHoveredKey(null)}
                className={`rounded-lg px-2 py-1 transition-colors ${
                  hoveredKey === s.key ? "bg-subtle/80" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="truncate font-medium text-ink">
                      {s.label}
                    </span>
                  </div>
                  <div className="tabular-nums shrink-0 text-right">
                    <span className="font-semibold text-ink">
                      {(s.share * 100).toFixed(1)}%
                    </span>
                    <span className="ml-1.5 text-[11px] text-ink-muted">
                      {formatJpyMasked(s.valueJpy, privacyMode)}
                    </span>
                  </div>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(2, s.share * 100)}%`,
                      backgroundColor: s.color,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Right: Concentration Diagnosis & Dividend Cut Simulator */}
        <div className="lg:col-span-5 space-y-3 rounded-xl border border-hairline bg-subtle/35 p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-ink">集中リスク診断</h3>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${levelMeta.className}`}
            >
              {levelMeta.label}（HHI {analysis.hhi.toLocaleString("ja-JP")}）
            </span>
          </div>

          <div className="tabular-nums grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-card p-2">
              <div className="text-[10px] text-ink-muted">上位1銘柄</div>
              <div className="mt-0.5 font-bold text-ink">
                {(analysis.top1Share * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-card p-2">
              <div className="text-[10px] text-ink-muted">上位3銘柄</div>
              <div className="mt-0.5 font-bold text-ink">
                {(analysis.top3Share * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg bg-card p-2">
              <div className="text-[10px] text-ink-muted">最大セクター</div>
              <div className="mt-0.5 font-bold text-ink">
                {(analysis.topSectorShare * 100).toFixed(1)}%
              </div>
            </div>
          </div>

          {analysis.warnings.length > 0 ? (
            <ul className="space-y-1">
              {analysis.warnings.map((w) => (
                <li
                  key={w.code}
                  className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] text-amber-900"
                >
                  <span className="shrink-0 font-bold">[{w.label}]</span>
                  <span>{w.detail}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg bg-gain-bg/60 px-2.5 py-1.5 text-[11px] font-medium text-gain">
              特定の銘柄・セクター・通貨への極端な配当集中は検出されていません。
            </p>
          )}

          {/* Dividend Cut Impact Simulator */}
          <div className="border-t border-hairline pt-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-bold text-ink">減配インパクト試算</h4>
              <div className="inline-flex rounded-md border border-hairline bg-subtle p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    setCutMode("symbol");
                    setCutTargetKey("");
                  }}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    cutMode === "symbol"
                      ? "bg-card text-brand shadow-2xs"
                      : "text-ink-secondary"
                  }`}
                >
                  銘柄別
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCutMode("sector");
                    setCutTargetKey("");
                  }}
                  className={`rounded px-2 py-0.5 font-semibold ${
                    cutMode === "sector"
                      ? "bg-card text-brand shadow-2xs"
                      : "text-ink-secondary"
                  }`}
                >
                  セクター別
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                aria-label="減配試算の対象"
                value={effectiveTargetKey}
                onChange={(e) => setCutTargetKey(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-hairline bg-card px-2 py-1 text-xs text-ink focus:border-brand focus:outline-none"
              >
                {cutOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <div className="inline-flex shrink-0 rounded-lg border border-hairline bg-card p-0.5 text-[11px]">
                {[
                  { label: "-25%", value: 25 },
                  { label: "-50%", value: 50 },
                  { label: "無配", value: 100 },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => setCutRatePct(preset.value)}
                    className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                      cutRatePct === preset.value
                        ? "bg-loss-bg text-loss"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="tabular-nums mt-2.5 grid grid-cols-2 gap-2 rounded-lg bg-card p-2.5">
              <div>
                <div className="text-[10px] text-ink-muted">年間減少額（全体比）</div>
                <div className="mt-0.5 font-bold text-loss">
                  −{formatJpyMasked(cutSimulation.annualDropJpy, privacyMode)}
                </div>
                <div className="text-[10px] text-ink-muted">
                  月 −{formatJpyMasked(cutSimulation.monthlyDropJpy, privacyMode)} /{" "}
                  {formatPercent(-cutSimulation.dropRatio)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-ink-muted">試算後の年間配当</div>
                <div className="mt-0.5 font-bold text-ink">
                  {formatJpyMasked(cutSimulation.afterAnnualNetJpy, privacyMode)}
                </div>
                <div className="text-[10px] text-ink-muted">
                  現在 {formatJpyMasked(cutSimulation.beforeAnnualNetJpy, privacyMode)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
