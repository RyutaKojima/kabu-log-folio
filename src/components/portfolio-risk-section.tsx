"use client";

import { useMemo, useState } from "react";
import {
  MARKET_LABELS,
  formatDateJP,
  formatJpyMasked,
  formatPercent,
} from "@/lib/format";
import {
  STRESS_PRESETS,
  computeRiskMetrics,
  simulateStressTest,
  type StressTestScenario,
} from "@/lib/portfolio-risk";
import type { BenchmarkId, DividendForecast, Holding } from "@/lib/types";

const BENCHMARK_LABELS: Record<BenchmarkId, { label: string; color: string }> = {
  SP500: { label: "S&P 500", color: "#2563eb" },
  NIKKEI225: { label: "日経平均", color: "#d97706" },
  TOPIX: { label: "TOPIX", color: "#7c3aed" },
};

interface RiskChartPoint {
  date: string;
  portfolioReturnRatio: number;
  benchmarks: Partial<Record<BenchmarkId, number>>;
}

interface PortfolioRiskSectionProps {
  chartSeries: RiskChartPoint[];
  activeBenchmarks: BenchmarkId[];
  rangeLabel: string;
  holdings: Holding[];
  dividendForecasts: Record<string, DividendForecast>;
  derivedFxMap: Map<string, number>;
  usdJpyRate: number;
  privacyMode: boolean;
}

const DEFAULT_SCENARIO: StressTestScenario = {
  jpEquityShockPct: 0,
  usEquityShockPct: 0,
  fundShockPct: 0,
  fxDeltaJpy: 0,
};

export function PortfolioRiskSection({
  chartSeries,
  activeBenchmarks,
  rangeLabel,
  holdings,
  dividendForecasts,
  derivedFxMap,
  usdJpyRate,
  privacyMode,
}: PortfolioRiskSectionProps) {
  const [scenario, setScenario] = useState<StressTestScenario>(DEFAULT_SCENARIO);

  const portfolioRisk = useMemo(
    () =>
      computeRiskMetrics(
        chartSeries.map((p) => ({
          date: p.date,
          cumulativeReturnRatio: p.portfolioReturnRatio,
        })),
      ),
    [chartSeries],
  );

  const benchmarkRisks = useMemo(() => {
    const out: Array<{
      id: BenchmarkId;
      label: string;
      color: string;
      metrics: NonNullable<ReturnType<typeof computeRiskMetrics>>;
    }> = [];
    for (const bId of activeBenchmarks) {
      const pts = chartSeries
        .filter((p) => typeof p.benchmarks[bId] === "number")
        .map((p) => ({
          date: p.date,
          cumulativeReturnRatio: p.benchmarks[bId] as number,
        }));
      const metrics = computeRiskMetrics(pts);
      if (metrics) {
        out.push({
          id: bId,
          label: BENCHMARK_LABELS[bId].label,
          color: BENCHMARK_LABELS[bId].color,
          metrics,
        });
      }
    }
    return out;
  }, [chartSeries, activeBenchmarks]);

  const stressResult = useMemo(
    () =>
      simulateStressTest({
        holdings,
        dividendForecasts,
        derivedFxMap,
        usdJpyRate,
        scenario,
      }),
    [holdings, dividendForecasts, derivedFxMap, usdJpyRate, scenario],
  );

  const isScenarioActive =
    scenario.jpEquityShockPct !== 0 ||
    scenario.usEquityShockPct !== 0 ||
    scenario.fundShockPct !== 0 ||
    scenario.fxDeltaJpy !== 0;

  // Underwater SVG geometry
  const ddGeometry = useMemo(() => {
    if (!portfolioRisk || portfolioRisk.drawdownSeries.length < 2) return null;
    const series = portfolioRisk.drawdownSeries;
    const svgW = 680;
    const svgH = 120;
    const padL = 44;
    const padR = 12;
    const padT = 10;
    const padB = 22;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;

    const minDd = Math.min(-0.02, ...series.map((p) => p.drawdownRatio));
    const yMin = minDd * 1.15;
    const xAt = (i: number) => padL + (i / (series.length - 1)) * plotW;
    const yAt = (dd: number) => padT + (dd / yMin) * plotH;

    const lineCmds = series.map(
      (p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(p.drawdownRatio).toFixed(1)}`,
    );
    const areaPath = `${lineCmds.join(" ")} L ${xAt(series.length - 1).toFixed(1)} ${padT.toFixed(1)} L ${xAt(0).toFixed(1)} ${padT.toFixed(1)} Z`;

    return {
      svgW,
      svgH,
      padL,
      padR,
      padT,
      plotH,
      minDd,
      xAt,
      yAt,
      linePath: lineCmds.join(" "),
      areaPath,
      firstDate: series[0].date,
      midDate: series[Math.floor((series.length - 1) / 2)].date,
      lastDate: series[series.length - 1].date,
    };
  }, [portfolioRisk]);

  const maxMarketDeltaAbs = useMemo(
    () =>
      Math.max(
        1,
        ...stressResult.byMarket.map((m) => Math.abs(m.deltaValueJpy)),
      ),
    [stressResult.byMarket],
  );

  return (
    <section
      id="section-risk-stress"
      className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5 space-y-6"
    >
      {/* Part A: Risk Metrics & Benchmark Comparison */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-ink">
              リスク指標・ドローダウン分析（{rangeLabel}）
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              資産推移グラフの時間加重リターンから最大下落幅・価格変動の大きさ・リスク調整後リターンを算出しています。
            </p>
          </div>
        </div>

        {!portfolioRisk ? (
          <div className="mt-3 rounded-xl border border-hairline bg-subtle/40 p-6 text-center text-xs text-ink-muted">
            リスク指標の算出には5日分以上の推移データが必要です。
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="tabular-nums grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  最大ドローダウン (MDD)
                </div>
                <div className="mt-1 text-xl font-bold text-loss">
                  {formatPercent(portfolioRisk.maxDrawdownRatio)}
                </div>
                <div className="mt-1 text-[10px] text-ink-secondary">
                  {portfolioRisk.maxDrawdownRatio < 0 ? (
                    <>
                      {formatDateJP(portfolioRisk.peakDate)} →{" "}
                      {formatDateJP(portfolioRisk.troughDate)}
                      <br />
                      {portfolioRisk.recoveryDate
                        ? `回復: ${formatDateJP(portfolioRisk.recoveryDate)}`
                        : "まだピーク未回復"}
                    </>
                  ) : (
                    "期間中の下落なし"
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  現在のピーク比
                </div>
                <div
                  className={`mt-1 text-xl font-bold ${
                    portfolioRisk.currentDrawdownRatio < -0.001
                      ? "text-loss"
                      : "text-gain"
                  }`}
                >
                  {portfolioRisk.currentDrawdownRatio < -0.0005
                    ? formatPercent(portfolioRisk.currentDrawdownRatio)
                    : "高値圏 (0.00%)"}
                </div>
                <div className="mt-1 text-[10px] text-ink-secondary">
                  期間騰落 {formatPercent(portfolioRisk.totalReturnRatio)}
                </div>
              </div>

              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  年率ボラティリティ
                </div>
                <div className="mt-1 text-xl font-bold text-ink">
                  {formatPercent(portfolioRisk.annualizedVolatility, false)}
                </div>
                <div className="mt-1 text-[10px] text-ink-secondary">
                  {portfolioRisk.pointCount}データ点より年率換算
                </div>
              </div>

              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  シャープレシオ（参考）
                </div>
                <div className="mt-1 text-xl font-bold text-ink">
                  {portfolioRisk.sharpeRatio !== null
                    ? portfolioRisk.sharpeRatio.toFixed(2)
                    : "—"}
                </div>
                <div className="mt-1 text-[10px] text-ink-secondary">
                  {portfolioRisk.annualizedReturn !== null
                    ? `年率 ${formatPercent(portfolioRisk.annualizedReturn)} / Rf 0.5%`
                    : "30日以上で算出"}
                </div>
              </div>
            </div>

            {/* Underwater Chart */}
            {ddGeometry && (
              <div className="rounded-xl border border-hairline bg-canvas/30 p-3">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink-secondary">
                    ドローダウン推移（ピークからの下落率）
                  </span>
                  <span className="tabular-nums text-ink-muted">
                    最深 {formatPercent(ddGeometry.minDd)}
                  </span>
                </div>
                <svg
                  viewBox={`0 0 ${ddGeometry.svgW} ${ddGeometry.svgH}`}
                  className="h-28 w-full"
                  role="img"
                  aria-label="ドローダウン推移グラフ"
                >
                  <line
                    x1={ddGeometry.padL}
                    x2={ddGeometry.svgW - ddGeometry.padR}
                    y1={ddGeometry.padT}
                    y2={ddGeometry.padT}
                    stroke="var(--chart-axis)"
                    strokeWidth={0.8}
                    opacity={0.5}
                  />
                  <line
                    x1={ddGeometry.padL}
                    x2={ddGeometry.svgW - ddGeometry.padR}
                    y1={ddGeometry.yAt(ddGeometry.minDd)}
                    y2={ddGeometry.yAt(ddGeometry.minDd)}
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={ddGeometry.padL - 5}
                    y={ddGeometry.padT + 4}
                    textAnchor="end"
                    fontSize={9}
                    fill="var(--chart-axis)"
                  >
                    0%
                  </text>
                  <text
                    x={ddGeometry.padL - 5}
                    y={ddGeometry.yAt(ddGeometry.minDd) + 3}
                    textAnchor="end"
                    fontSize={9}
                    fill="var(--chart-axis)"
                    className="tabular-nums"
                  >
                    {(ddGeometry.minDd * 100).toFixed(1)}%
                  </text>
                  <path
                    d={ddGeometry.areaPath}
                    fill="var(--loss-ink)"
                    fillOpacity={0.14}
                  />
                  <path
                    d={ddGeometry.linePath}
                    fill="none"
                    stroke="var(--loss-ink)"
                    strokeWidth={1.6}
                  />
                  <text
                    x={ddGeometry.padL}
                    y={ddGeometry.svgH - 5}
                    fontSize={9}
                    fill="var(--chart-axis)"
                  >
                    {formatDateJP(ddGeometry.firstDate)}
                  </text>
                  <text
                    x={ddGeometry.padL + (ddGeometry.svgW - ddGeometry.padL - ddGeometry.padR) / 2}
                    y={ddGeometry.svgH - 5}
                    textAnchor="middle"
                    fontSize={9}
                    fill="var(--chart-axis)"
                  >
                    {formatDateJP(ddGeometry.midDate)}
                  </text>
                  <text
                    x={ddGeometry.svgW - ddGeometry.padR}
                    y={ddGeometry.svgH - 5}
                    textAnchor="end"
                    fontSize={9}
                    fill="var(--chart-axis)"
                  >
                    {formatDateJP(ddGeometry.lastDate)}
                  </text>
                </svg>
              </div>
            )}

            {/* Benchmark Risk Comparison Table */}
            {benchmarkRisks.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-hairline">
                <table className="w-full min-w-[480px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-hairline bg-subtle/60 text-[11px] font-semibold text-ink-muted">
                      <th className="px-3 py-2">対象</th>
                      <th className="px-3 py-2 text-right">期間騰落率</th>
                      <th className="px-3 py-2 text-right">最大ドローダウン</th>
                      <th className="px-3 py-2 text-right">年率ボラティリティ</th>
                      <th className="px-3 py-2 text-right">シャープレシオ</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums divide-y divide-hairline">
                    <tr className="bg-brand-soft/25 font-semibold">
                      <td className="px-3 py-2 text-ink">
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-teal-600" />
                        ポートフォリオ
                      </td>
                      <td
                        className={`px-3 py-2 text-right ${
                          portfolioRisk.totalReturnRatio >= 0
                            ? "text-gain"
                            : "text-loss"
                        }`}
                      >
                        {formatPercent(portfolioRisk.totalReturnRatio)}
                      </td>
                      <td className="px-3 py-2 text-right text-loss">
                        {formatPercent(portfolioRisk.maxDrawdownRatio)}
                      </td>
                      <td className="px-3 py-2 text-right text-ink">
                        {formatPercent(portfolioRisk.annualizedVolatility, false)}
                      </td>
                      <td className="px-3 py-2 text-right text-ink">
                        {portfolioRisk.sharpeRatio !== null
                          ? portfolioRisk.sharpeRatio.toFixed(2)
                          : "—"}
                      </td>
                    </tr>
                    {benchmarkRisks.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 text-ink-secondary">
                          <span
                            className="mr-1.5 inline-block h-2 w-2 rounded-full"
                            style={{ backgroundColor: b.color }}
                          />
                          {b.label}
                        </td>
                        <td
                          className={`px-3 py-2 text-right ${
                            b.metrics.totalReturnRatio >= 0
                              ? "text-gain"
                              : "text-loss"
                          }`}
                        >
                          {formatPercent(b.metrics.totalReturnRatio)}
                        </td>
                        <td className="px-3 py-2 text-right text-loss">
                          {formatPercent(b.metrics.maxDrawdownRatio)}
                        </td>
                        <td className="px-3 py-2 text-right text-ink-secondary">
                          {formatPercent(b.metrics.annualizedVolatility, false)}
                        </td>
                        <td className="px-3 py-2 text-right text-ink-secondary">
                          {b.metrics.sharpeRatio !== null
                            ? b.metrics.sharpeRatio.toFixed(2)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Part B: Market & FX Stress Test */}
      <div className="border-t border-hairline pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-ink">
              相場・為替ストレステスト
            </h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              急激な株安や円高／円安が起きた場合の評価額・含み損益・年間予想配当（円換算）への影響を即座に試算できます。
            </p>
          </div>
          {isScenarioActive && (
            <button
              type="button"
              onClick={() => setScenario(DEFAULT_SCENARIO)}
              className="rounded-lg border border-hairline px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand-soft"
            >
              基準値に戻す
            </button>
          )}
        </div>

        {holdings.length === 0 ? (
          <div className="mt-3 rounded-xl border border-hairline bg-subtle/40 p-6 text-center text-xs text-ink-muted">
            保有銘柄を登録するとストレステストを利用できます。
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {/* Scenario Presets */}
            <div className="flex flex-wrap gap-1.5">
              {STRESS_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    setScenario({
                      jpEquityShockPct: preset.jpEquityShockPct,
                      usEquityShockPct: preset.usEquityShockPct,
                      fundShockPct: preset.fundShockPct,
                      fxDeltaJpy: preset.fxDeltaJpy,
                    })
                  }
                  className="rounded-full border border-hairline bg-subtle/60 px-3 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Sliders */}
            <div className="grid gap-3 rounded-xl bg-subtle/40 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-ink-secondary">日本株</span>
                  <span
                    className={`tabular-nums font-bold ${
                      scenario.jpEquityShockPct > 0
                        ? "text-gain"
                        : scenario.jpEquityShockPct < 0
                          ? "text-loss"
                          : "text-ink"
                    }`}
                  >
                    {scenario.jpEquityShockPct > 0 ? "+" : ""}
                    {scenario.jpEquityShockPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={30}
                  step={1}
                  value={scenario.jpEquityShockPct}
                  onChange={(e) =>
                    setScenario((prev) => ({
                      ...prev,
                      jpEquityShockPct: Number(e.target.value),
                    }))
                  }
                  className="mt-2 w-full accent-brand"
                />
              </label>

              <label className="block text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-ink-secondary">米国株</span>
                  <span
                    className={`tabular-nums font-bold ${
                      scenario.usEquityShockPct > 0
                        ? "text-gain"
                        : scenario.usEquityShockPct < 0
                          ? "text-loss"
                          : "text-ink"
                    }`}
                  >
                    {scenario.usEquityShockPct > 0 ? "+" : ""}
                    {scenario.usEquityShockPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={30}
                  step={1}
                  value={scenario.usEquityShockPct}
                  onChange={(e) =>
                    setScenario((prev) => ({
                      ...prev,
                      usEquityShockPct: Number(e.target.value),
                    }))
                  }
                  className="mt-2 w-full accent-brand"
                />
              </label>

              <label className="block text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-ink-secondary">投資信託</span>
                  <span
                    className={`tabular-nums font-bold ${
                      scenario.fundShockPct > 0
                        ? "text-gain"
                        : scenario.fundShockPct < 0
                          ? "text-loss"
                          : "text-ink"
                    }`}
                  >
                    {scenario.fundShockPct > 0 ? "+" : ""}
                    {scenario.fundShockPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={30}
                  step={1}
                  value={scenario.fundShockPct}
                  onChange={(e) =>
                    setScenario((prev) => ({
                      ...prev,
                      fundShockPct: Number(e.target.value),
                    }))
                  }
                  className="mt-2 w-full accent-brand"
                />
              </label>

              <label className="block text-xs">
                <div className="flex justify-between">
                  <span className="font-semibold text-ink-secondary">
                    USD/JPY（¥{stressResult.stressedUsdJpyRate.toFixed(1)}）
                  </span>
                  <span
                    className={`tabular-nums font-bold ${
                      scenario.fxDeltaJpy > 0
                        ? "text-gain"
                        : scenario.fxDeltaJpy < 0
                          ? "text-loss"
                          : "text-ink"
                    }`}
                  >
                    {scenario.fxDeltaJpy > 0 ? "+" : ""}
                    {scenario.fxDeltaJpy}円
                  </span>
                </div>
                <input
                  type="range"
                  min={-40}
                  max={40}
                  step={1}
                  value={scenario.fxDeltaJpy}
                  onChange={(e) =>
                    setScenario((prev) => ({
                      ...prev,
                      fxDeltaJpy: Number(e.target.value),
                    }))
                  }
                  className="mt-2 w-full accent-brand"
                />
              </label>
            </div>

            {/* Result Summary Cards */}
            <div className="tabular-nums grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  試算後の評価額合計
                </div>
                <div className="mt-1 text-xl font-bold text-ink">
                  {formatJpyMasked(stressResult.stressedValueJpy, privacyMode)}
                </div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    stressResult.deltaValueJpy >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {formatJpyMasked(stressResult.deltaValueJpy, privacyMode, true)} (
                  {formatPercent(stressResult.deltaValueRatio)})
                </div>
              </div>

              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-ink-muted">
                  <span>試算後の含み損益</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      stressResult.staysInProfit
                        ? "bg-gain-bg text-gain"
                        : "bg-loss-bg text-loss"
                    }`}
                  >
                    {stressResult.staysInProfit ? "黒字維持" : "含み損転落"}
                  </span>
                </div>
                <div
                  className={`mt-1 text-xl font-bold ${
                    stressResult.stressedPnlJpy >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {formatJpyMasked(stressResult.stressedPnlJpy, privacyMode, true)}
                </div>
                <div className="mt-1 text-[11px] text-ink-muted">
                  現在 {formatJpyMasked(stressResult.basePnlJpy, privacyMode, true)}
                </div>
              </div>

              <div className="rounded-xl bg-subtle/60 p-3.5">
                <div className="text-[11px] font-medium text-ink-muted">
                  試算後の年間予想配当（税引後）
                </div>
                <div className="mt-1 text-xl font-bold text-ink">
                  {formatJpyMasked(
                    stressResult.stressedAnnualDividendNetJpy,
                    privacyMode,
                  )}
                </div>
                <div
                  className={`mt-1 text-xs font-semibold ${
                    stressResult.deltaAnnualDividendNetJpy >= 0
                      ? "text-gain"
                      : "text-loss"
                  }`}
                >
                  為替影響{" "}
                  {formatJpyMasked(
                    stressResult.deltaAnnualDividendNetJpy,
                    privacyMode,
                    true,
                  )}
                  /年
                </div>
              </div>
            </div>

            {/* Market Impact Bars + Top 5 Impacted Holdings */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-hairline p-3.5">
                <h3 className="text-xs font-bold text-ink-secondary">
                  資産区分別の影響額
                </h3>
                <ul className="tabular-nums mt-2.5 space-y-2.5 text-xs">
                  {stressResult.byMarket.map((m) => {
                    const widthPct =
                      (Math.abs(m.deltaValueJpy) / maxMarketDeltaAbs) * 100;
                    const positive = m.deltaValueJpy >= 0;
                    return (
                      <li key={m.market} className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-ink">
                            {MARKET_LABELS[m.market]}
                          </span>
                          <span
                            className={`font-bold ${
                              positive ? "text-gain" : "text-loss"
                            }`}
                          >
                            {formatJpyMasked(m.deltaValueJpy, privacyMode, true)}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                          <div
                            className={`h-full rounded-full transition-all ${
                              positive ? "bg-gain/75" : "bg-loss/75"
                            }`}
                            style={{
                              width: `${m.deltaValueJpy === 0 ? 0 : Math.max(3, widthPct)}%`,
                            }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="rounded-xl border border-hairline p-3.5">
                <h3 className="text-xs font-bold text-ink-secondary">
                  影響額の大きい銘柄（上位5件）
                </h3>
                <ul className="tabular-nums mt-2 divide-y divide-hairline text-xs">
                  {stressResult.topImpacted.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {item.market !== "FUND" && item.symbol && (
                          <span className="font-mono font-bold text-brand">
                            {item.symbol}
                          </span>
                        )}
                        <span className="truncate text-ink">{item.name}</span>
                      </div>
                      <span
                        className={`shrink-0 font-semibold ${
                          item.deltaValueJpy >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
                        {formatJpyMasked(item.deltaValueJpy, privacyMode, true)} (
                        {formatPercent(item.deltaRatio)})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
