"use client";

import { useMemo, useState } from "react";
import { formatJpyMasked, formatPercent } from "@/lib/format";
import { usePersistentState } from "@/lib/use-persistent-state";
import type { DividendRecord } from "@/lib/types";

const MONTHLY_GOAL_PRESETS = [
  { label: "月1万", value: 10_000 },
  { label: "月3万", value: 30_000 },
  { label: "月5万", value: 50_000 },
  { label: "月10万", value: 100_000 },
  { label: "月20万", value: 200_000 },
];

const CONTRIBUTION_PRESETS = [
  { label: "追加なし", value: 0 },
  { label: "年60万 (月5万)", value: 600_000 },
  { label: "年120万 (月10万)", value: 1_200_000 },
  { label: "年240万 (成長枠)", value: 2_400_000 },
  { label: "年360万 (NISA満額)", value: 3_600_000 },
];

export interface DividendProjectionYear {
  yearOffset: number;
  annualDividendJpy: number;
  monthlyDividendJpy: number;
  baseWithoutCompoundingJpy: number;
  compoundingBonusJpy: number;
}

/**
 * Projects future annual net dividends over `horizonYears` considering:
 * - Current annual net dividend (`initialAnnualDividendJpy`)
 * - Annual new capital contribution (`annualContributionJpy`) at `assumedNetYieldRatio`
 * - Annual dividend growth rate (`dividendGrowthRatio`, e.g. 0.03 for 3%)
 * - Optional dividend reinvestment (DRIP)
 */
export function projectFutureDividends(params: {
  initialAnnualDividendJpy: number;
  annualContributionJpy: number;
  assumedNetYieldRatio: number;
  dividendGrowthRatio: number;
  reinvestDividends: boolean;
  horizonYears: number;
}): DividendProjectionYear[] {
  const initialDiv = Math.max(0, params.initialAnnualDividendJpy);
  const contrib = Math.max(0, params.annualContributionJpy);
  const yieldRatio = Math.max(0, Math.min(0.25, params.assumedNetYieldRatio));
  const growthRatio = Math.max(-0.2, Math.min(0.3, params.dividendGrowthRatio));
  const years = Math.max(1, Math.min(30, Math.round(params.horizonYears)));

  const points: DividendProjectionYear[] = [];
  let currentAnnualDiv = initialDiv;
  let simpleBaseDiv = initialDiv;

  for (let y = 1; y <= years; y += 1) {
    // Existing dividend stream grows by dividendGrowthRatio, plus new contribution generates yield
    const grownDiv = currentAnnualDiv * (1 + growthRatio);
    const fromNewContrib = contrib * yieldRatio;
    const beforeDrip = grownDiv + fromNewContrib;
    const fromDrip = params.reinvestDividends ? beforeDrip * yieldRatio : 0;

    currentAnnualDiv = beforeDrip + fromDrip;
    simpleBaseDiv += contrib * yieldRatio;

    const roundedTotal = Math.round(currentAnnualDiv);
    const roundedBase = Math.round(Math.min(currentAnnualDiv, simpleBaseDiv));
    points.push({
      yearOffset: y,
      annualDividendJpy: roundedTotal,
      monthlyDividendJpy: Math.round(currentAnnualDiv / 12),
      baseWithoutCompoundingJpy: roundedBase,
      compoundingBonusJpy: Math.max(0, roundedTotal - roundedBase),
    });
  }

  return points;
}

interface DividendGoalSimulatorProps {
  annualNetJpy: number;
  marketYieldNet: number;
  scopedDividends: DividendRecord[];
  privacyMode: boolean;
}

export function DividendGoalSimulator({
  annualNetJpy,
  marketYieldNet,
  scopedDividends,
  privacyMode,
}: DividendGoalSimulatorProps) {
  const [monthlyGoalJpy, setMonthlyGoalJpy] = usePersistentState<number>(
    "dividends.monthlyGoalJpy",
    30_000,
  );
  const [editingCustomGoal, setEditingCustomGoal] = useState(false);
  const [customGoalDraft, setCustomGoalDraft] = useState("");

  const [showSimulator, setShowSimulator] = usePersistentState<boolean>(
    "dividends.showSimulator",
    false,
  );
  const [annualContribJpy, setAnnualContribJpy] = usePersistentState<number>(
    "dividends.simAnnualContribJpy",
    1_200_000,
  );
  const [assumedYieldPct, setAssumedYieldPct] = usePersistentState<number>(
    "dividends.simAssumedYieldPct",
    3.2,
  );
  const [growthRatePct, setGrowthRatePct] = usePersistentState<number>(
    "dividends.simGrowthRatePct",
    3.0,
  );
  const [reinvestDividends, setReinvestDividends] = usePersistentState<boolean>(
    "dividends.simReinvest",
    true,
  );
  const [horizonYears, setHorizonYears] = usePersistentState<5 | 10 | 15 | 20>(
    "dividends.simHorizonYears",
    10,
  );

  const safeMonthlyGoal =
    Number.isFinite(monthlyGoalJpy) && monthlyGoalJpy >= 1000
      ? monthlyGoalJpy
      : 30_000;
  const annualGoalJpy = safeMonthlyGoal * 12;
  const achievementRatio =
    annualGoalJpy > 0 ? annualNetJpy / annualGoalJpy : 0;
  const progressWidthPct = Math.min(100, Math.max(0, achievementRatio * 100));
  const shortfallAnnualJpy = Math.max(0, annualGoalJpy - annualNetJpy);
  const effectivePortfolioYield =
    marketYieldNet > 0.001 ? marketYieldNet : assumedYieldPct / 100;
  const requiredCapitalForGoalJpy =
    shortfallAnnualJpy > 0 && effectivePortfolioYield > 0
      ? Math.round(shortfallAnnualJpy / effectivePortfolioYield)
      : 0;

  // Annual actual received history for YoY badge strip
  const yearlyActuals = useMemo(() => {
    const byYear = new Map<string, number>();
    for (const d of scopedDividends) {
      const y = d.paymentDate.slice(0, 4);
      if (/^\d{4}$/.test(y)) {
        byYear.set(y, (byYear.get(y) ?? 0) + d.netAmountJpy);
      }
    }
    return Array.from(byYear.entries())
      .map(([year, amountJpy]) => ({ year, amountJpy: Math.round(amountJpy) }))
      .sort((a, b) => a.year.localeCompare(b.year));
  }, [scopedDividends]);

  const projection = useMemo(
    () =>
      projectFutureDividends({
        initialAnnualDividendJpy: annualNetJpy,
        annualContributionJpy: annualContribJpy,
        assumedNetYieldRatio: assumedYieldPct / 100,
        dividendGrowthRatio: growthRatePct / 100,
        reinvestDividends,
        horizonYears,
      }),
    [
      annualNetJpy,
      annualContribJpy,
      assumedYieldPct,
      growthRatePct,
      reinvestDividends,
      horizonYears,
    ],
  );

  const finalPoint = projection[projection.length - 1] ?? null;
  const maxProjectedAnnual = useMemo(
    () =>
      Math.max(
        1,
        annualNetJpy,
        ...projection.map((p) => p.annualDividendJpy),
      ),
    [annualNetJpy, projection],
  );

  const goalReachedYear = useMemo(() => {
    if (annualNetJpy >= annualGoalJpy) return 0;
    const hit = projection.find((p) => p.annualDividendJpy >= annualGoalJpy);
    return hit ? hit.yearOffset : null;
  }, [annualNetJpy, annualGoalJpy, projection]);

  const commitCustomGoal = () => {
    const num = Number(customGoalDraft);
    if (Number.isFinite(num) && num >= 1000 && num <= 10_000_000) {
      setMonthlyGoalJpy(Math.round(num));
    }
    setEditingCustomGoal(false);
  };

  return (
    <section className="rounded-xl border border-hairline bg-card p-4 shadow-2xs sm:p-5">
      {/* Top: Dividend Milestone Progress */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-ink sm:text-base">
              配当目標マイルストーン（税引後）
            </h2>
            <span
              className={`tabular-nums rounded-full px-2 py-0.5 text-[11px] font-bold ${
                achievementRatio >= 1
                  ? "bg-gain-bg text-gain"
                  : "bg-brand-soft text-brand"
              }`}
            >
              達成率 {(achievementRatio * 100).toFixed(1)}%
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">
            月平均の目標配当額を設定して進捗と必要投資額の目安を確認できます。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {MONTHLY_GOAL_PRESETS.map((preset) => {
            const active =
              !editingCustomGoal && safeMonthlyGoal === preset.value;
            return (
              <button
                key={preset.value}
                type="button"
                onClick={() => {
                  setMonthlyGoalJpy(preset.value);
                  setEditingCustomGoal(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-brand text-white"
                    : "border border-hairline bg-subtle/70 text-ink-secondary hover:bg-subtle hover:text-ink"
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          {editingCustomGoal ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitCustomGoal();
              }}
              className="inline-flex items-center gap-1"
            >
              <input
                type="number"
                min="1000"
                step="1000"
                value={customGoalDraft}
                onChange={(e) => setCustomGoalDraft(e.target.value)}
                onBlur={commitCustomGoal}
                autoFocus
                aria-label="カスタム月間配当目標（円）"
                className="tabular-nums w-24 rounded-lg border border-brand bg-card px-2 py-1 text-right text-xs font-semibold text-ink focus:outline-none"
              />
              <span className="text-[11px] text-ink-muted">円/月</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setCustomGoalDraft(String(safeMonthlyGoal));
                setEditingCustomGoal(true);
              }}
              className="rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
            >
              自由設定
            </button>
          )}
        </div>
      </div>

      {/* Progress Gauge */}
      <div className="mt-3.5">
        <div className="tabular-nums flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <div>
            <span className="text-ink-muted">現在: </span>
            <strong className="text-sm font-bold text-ink">
              {formatJpyMasked(annualNetJpy / 12, privacyMode)}/月
            </strong>
            <span className="ml-1.5 text-ink-muted">
              （年 {formatJpyMasked(annualNetJpy, privacyMode)}）
            </span>
          </div>
          <div>
            <span className="text-ink-muted">目標: </span>
            <strong className="font-bold text-ink">
              {formatJpyMasked(safeMonthlyGoal, privacyMode)}/月
            </strong>
            <span className="ml-1 text-ink-muted">
              （年 {formatJpyMasked(annualGoalJpy, privacyMode)}）
            </span>
          </div>
        </div>

        <div className="mt-2 h-3 w-full overflow-hidden rounded-full bg-subtle">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              achievementRatio >= 1 ? "bg-emerald-600" : "bg-brand"
            }`}
            style={{ width: `${progressWidthPct}%` }}
          />
        </div>

        <div className="tabular-nums mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
          {shortfallAnnualJpy <= 0 ? (
            <span className="font-semibold text-gain">
              目標達成済みです！次のマイルストーンを設定してみましょう。
            </span>
          ) : (
            <span>
              目標まであと{" "}
              <strong className="text-ink">
                年 {formatJpyMasked(shortfallAnnualJpy, privacyMode)}
              </strong>{" "}
              （月 {formatJpyMasked(shortfallAnnualJpy / 12, privacyMode)}）
            </span>
          )}

          {shortfallAnnualJpy > 0 && requiredCapitalForGoalJpy > 0 && (
            <span className="text-[11px] text-ink-muted">
              利回り {formatPercent(effectivePortfolioYield, false)} 換算で追加元本{" "}
              <strong className="text-ink-secondary">
                約 {formatJpyMasked(requiredCapitalForGoalJpy, privacyMode)}
              </strong>{" "}
              相当
            </span>
          )}
        </div>
      </div>

      {/* Yearly Actual Dividend Growth Strip (if actual records exist) */}
      {yearlyActuals.length > 0 && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-hairline pt-3 text-xs">
          <span className="text-[11px] font-semibold text-ink-muted">
            年別受取実績:
          </span>
          {yearlyActuals.map((item, idx) => {
            const prev = idx > 0 ? yearlyActuals[idx - 1] : null;
            const yoy =
              prev && prev.amountJpy > 0
                ? (item.amountJpy - prev.amountJpy) / prev.amountJpy
                : null;
            return (
              <span
                key={item.year}
                className="tabular-nums inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-subtle/50 px-2.5 py-1 text-[11px]"
              >
                <span className="font-semibold text-ink-secondary">
                  {item.year}年
                </span>
                <strong className="text-ink">
                  {formatJpyMasked(item.amountJpy, privacyMode)}
                </strong>
                {yoy !== null && (
                  <span
                    className={`font-semibold ${
                      yoy >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    ({formatPercent(yoy)})
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Collapsible Future Dividend (DRIP & Growth) Simulator */}
      <div className="mt-3.5 border-t border-hairline pt-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            id="toggle-dividend-drip-simulator"
            onClick={() => setShowSimulator((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-brand hover:underline"
          >
            <span>
              将来配当シミュレーター（増配・配当再投資 DRIP 複利試算）
            </span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`transition-transform ${showSimulator ? "rotate-180" : ""}`}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>

          {!showSimulator && finalPoint && (
            <span className="tabular-nums hidden text-[11px] text-ink-muted sm:inline">
              {horizonYears}年後試算:{" "}
              <strong className="text-ink-secondary">
                {formatJpyMasked(finalPoint.monthlyDividendJpy, privacyMode)}/月
              </strong>
            </span>
          )}
        </div>

        {showSimulator && (
          <div className="mt-3.5 space-y-4 rounded-xl border border-hairline bg-subtle/45 p-3.5 sm:p-4">
            {/* Controls */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-[11px] font-semibold text-ink-secondary">
                  年間追加投資額
                </label>
                <select
                  value={annualContribJpy}
                  onChange={(e) => setAnnualContribJpy(Number(e.target.value))}
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none"
                >
                  {CONTRIBUTION_PRESETS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <label className="font-semibold text-ink-secondary">
                    新規投資の税引後利回り
                  </label>
                  {marketYieldNet > 0.001 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAssumedYieldPct(
                          Number((marketYieldNet * 100).toFixed(1)),
                        )
                      }
                      className="text-[10px] font-semibold text-brand hover:underline"
                    >
                      現在値({(marketYieldNet * 100).toFixed(1)}%)を反映
                    </button>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="range"
                    min="1"
                    max="8"
                    step="0.1"
                    value={assumedYieldPct}
                    onChange={(e) => setAssumedYieldPct(Number(e.target.value))}
                    aria-label="想定税引後配当利回り"
                    className="flex-1 accent-brand"
                  />
                  <span className="tabular-nums w-12 text-right text-xs font-bold text-ink">
                    {assumedYieldPct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-ink-secondary">
                  年間平均増配率
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="range"
                    min="0"
                    max="10"
                    step="0.5"
                    value={growthRatePct}
                    onChange={(e) => setGrowthRatePct(Number(e.target.value))}
                    aria-label="年間平均増配率"
                    className="flex-1 accent-brand"
                  />
                  <span className="tabular-nums w-12 text-right text-xs font-bold text-ink">
                    {growthRatePct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-ink-secondary">
                    試算期間
                  </span>
                  <div className="inline-flex rounded-lg border border-hairline bg-card p-0.5 text-[11px]">
                    {([5, 10, 15, 20] as const).map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        onClick={() => setHorizonYears(yr)}
                        className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                          horizonYears === yr
                            ? "bg-brand text-white"
                            : "text-ink-secondary hover:text-ink"
                        }`}
                      >
                        {yr}年
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={reinvestDividends}
                    onChange={(e) => setReinvestDividends(e.target.checked)}
                    className="accent-brand"
                  />
                  <span>受取配当を全額再投資（DRIP）</span>
                </label>
              </div>
            </div>

            {/* Projection Result Strip */}
            {finalPoint && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-lg border border-hairline bg-card p-3">
                  <div className="text-[11px] text-ink-muted">
                    {horizonYears}年後の予想年間配当（税引後）
                  </div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                    {formatJpyMasked(finalPoint.annualDividendJpy, privacyMode)}
                    <span className="ml-1 text-xs font-normal text-ink-muted">
                      /年
                    </span>
                  </div>
                  <div className="tabular-nums text-[11px] text-ink-secondary">
                    月平均{" "}
                    <strong className="text-brand">
                      {formatJpyMasked(
                        finalPoint.monthlyDividendJpy,
                        privacyMode,
                      )}
                      /月
                    </strong>
                  </div>
                </div>

                <div className="rounded-lg border border-hairline bg-card p-3">
                  <div className="text-[11px] text-ink-muted">
                    増配・再投資による複利上乗せ分
                  </div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-gain">
                    {formatJpyMasked(
                      finalPoint.compoundingBonusJpy,
                      privacyMode,
                      true,
                    )}
                    <span className="ml-1 text-xs font-normal text-ink-muted">
                      /年
                    </span>
                  </div>
                  <div className="tabular-nums text-[11px] text-ink-muted">
                    単利積立のみ比{" "}
                    {finalPoint.baseWithoutCompoundingJpy > 0
                      ? formatPercent(
                          finalPoint.compoundingBonusJpy /
                            finalPoint.baseWithoutCompoundingJpy,
                        )
                      : "—"}
                  </div>
                </div>

                <div className="rounded-lg border border-hairline bg-card p-3">
                  <div className="text-[11px] text-ink-muted">
                    現在の目標（月{formatJpyMasked(safeMonthlyGoal, privacyMode)}
                    ）到達目安
                  </div>
                  <div className="tabular-nums mt-1 text-lg font-bold text-ink">
                    {goalReachedYear === 0
                      ? "達成済み"
                      : goalReachedYear !== null
                        ? `約 ${goalReachedYear} 年後`
                        : `${horizonYears}年超`}
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    {goalReachedYear === null
                      ? "積立額または期間を増やすと到達年を確認できます"
                      : "現在の試算条件で目標ラインに到達"}
                  </div>
                </div>
              </div>
            )}

            {/* Stacked Bar Chart */}
            <div className="rounded-lg border border-hairline bg-card p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                <span>年次推移（年間予想配当・税引後）</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-xs bg-brand" />
                    <span>現在保有＋追加元本分</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                    <span>増配・再投資の複利効果</span>
                  </span>
                </div>
              </div>

              <div
                className="mt-3 grid items-end gap-1 sm:gap-1.5"
                style={{
                  gridTemplateColumns: `repeat(${projection.length}, minmax(0, 1fr))`,
                }}
              >
                {projection.map((pt) => {
                  const totalPct =
                    (pt.annualDividendJpy / maxProjectedAnnual) * 100;
                  const bonusShare =
                    pt.annualDividendJpy > 0
                      ? (pt.compoundingBonusJpy / pt.annualDividendJpy) * 100
                      : 0;
                  const baseShare = 100 - bonusShare;
                  const reachedGoal = pt.annualDividendJpy >= annualGoalJpy;
                  const showLabel =
                    projection.length <= 10 ||
                    pt.yearOffset === 1 ||
                    pt.yearOffset % 5 === 0;

                  return (
                    <div
                      key={pt.yearOffset}
                      title={`${pt.yearOffset}年後: 年 ${formatJpyMasked(pt.annualDividendJpy, privacyMode)}（月 ${formatJpyMasked(pt.monthlyDividendJpy, privacyMode)}）`}
                      className="flex min-w-0 flex-col items-center"
                    >
                      <div className="flex h-28 w-full items-end justify-center">
                        <div
                          className={`flex w-full max-w-[26px] flex-col overflow-hidden rounded-t-sm transition-all ${
                            reachedGoal ? "ring-1 ring-emerald-500/50" : ""
                          }`}
                          style={{
                            height: `${Math.max(pt.annualDividendJpy > 0 ? 6 : 0, totalPct)}%`,
                          }}
                        >
                          {bonusShare > 0 && (
                            <div
                              className="w-full bg-emerald-500"
                              style={{ height: `${bonusShare}%` }}
                            />
                          )}
                          <div
                            className="w-full bg-brand"
                            style={{ height: `${baseShare}%` }}
                          />
                        </div>
                      </div>
                      <span className="tabular-nums mt-1.5 text-[10px] text-ink-muted">
                        {showLabel ? `${pt.yearOffset}年` : ""}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
