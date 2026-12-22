import type { AutoDividendEvent } from "./types";

export type DividendSafetyLevel = "excellent" | "stable" | "caution" | "risk";

export interface DividendYearTotal {
  year: number;
  total: number;
  count: number;
}

export interface DividendSafetyResult {
  level: DividendSafetyLevel;
  score: number; // 0..100
  label: string;
  years: DividendYearTotal[]; // Complete calendar years (ascending)
  consecutiveIncreaseYears: number; // Streak of YoY increases ending at latest complete year
  noCutStreakYears: number; // Years since the last dividend cut (YoY decline beyond tolerance)
  cutCount: number; // Number of YoY cuts within the analyzed window
  cagr: number | null; // Compound annual growth rate over analyzed window (ratio)
  latestYoy: number | null; // Latest complete year vs previous (ratio)
  reasons: string[];
}

/** YoY drop smaller than this is treated as timing noise, not a cut. */
export const CUT_TOLERANCE = 0.03;
/** YoY rise smaller than this is treated as flat (not an increase). */
export const INCREASE_TOLERANCE = 0.005;

export function aggregateDividendByYear(
  events: AutoDividendEvent[],
  now: Date = new Date(),
): DividendYearTotal[] {
  const currentYear = now.getUTCFullYear();
  const map = new Map<number, DividendYearTotal>();
  for (const ev of events) {
    if (!ev || !Number.isFinite(ev.amount) || ev.amount <= 0) continue;
    const year = Number(ev.date.slice(0, 4));
    if (!Number.isInteger(year)) continue;
    const entry = map.get(year) ?? { year, total: 0, count: 0 };
    entry.total += ev.amount;
    entry.count += 1;
    map.set(year, entry);
  }
  const years = Array.from(map.values()).sort((a, b) => a.year - b.year);

  // Drop the in-progress current year when it has fewer payments than the previous
  // year, so a partially elapsed year is not mistaken for a dividend cut.
  const last = years[years.length - 1];
  if (last && last.year >= currentYear) {
    const prev = years[years.length - 2];
    if (!prev || last.count < prev.count) {
      years.pop();
    }
  }
  return years;
}

export function evaluateDividendSafety(
  events: AutoDividendEvent[],
  now: Date = new Date(),
): DividendSafetyResult | null {
  const years = aggregateDividendByYear(events, now);
  if (years.length === 0) return null;

  let cutCount = 0;
  let consecutiveIncreaseYears = 0;
  let noCutStreakYears = 0;

  // Only consecutive calendar years are comparable
  const isContiguous = (i: number) => years[i].year - years[i - 1].year === 1;

  for (let i = 1; i < years.length; i += 1) {
    if (!isContiguous(i)) continue;
    const ratio = years[i].total / years[i - 1].total - 1;
    if (ratio < -CUT_TOLERANCE) cutCount += 1;
  }

  for (let i = years.length - 1; i >= 1; i -= 1) {
    if (!isContiguous(i)) break;
    const ratio = years[i].total / years[i - 1].total - 1;
    if (ratio > INCREASE_TOLERANCE) consecutiveIncreaseYears += 1;
    else break;
  }

  for (let i = years.length - 1; i >= 1; i -= 1) {
    if (!isContiguous(i)) break;
    const ratio = years[i].total / years[i - 1].total - 1;
    if (ratio < -CUT_TOLERANCE) break;
    noCutStreakYears += 1;
  }

  const first = years[0];
  const last = years[years.length - 1];
  const span = last.year - first.year;
  const cagr =
    span >= 1 && first.total > 0
      ? Math.pow(last.total / first.total, 1 / span) - 1
      : null;
  const latestYoy =
    years.length >= 2 && isContiguous(years.length - 1)
      ? last.total / years[years.length - 2].total - 1
      : null;

  // Score: start at a neutral 50; reward growth & stability; penalize cuts & short history
  let score = 50;
  score += Math.min(consecutiveIncreaseYears, 10) * 4; // up to +40
  score += Math.min(noCutStreakYears, 8) * 2; // up to +16
  score -= cutCount * 15;
  if (latestYoy !== null && latestYoy < -CUT_TOLERANCE) score -= 15;
  if (cagr !== null && cagr > 0) score += Math.min(cagr * 100, 10);
  if (years.length < 3) score = Math.min(score, 60);
  score = Math.max(0, Math.min(100, Math.round(score)));

  const reasons: string[] = [];
  if (consecutiveIncreaseYears >= 1) {
    reasons.push(`${consecutiveIncreaseYears}年連続増配`);
  }
  if (cutCount > 0) {
    reasons.push(`減配 ${cutCount}回（直近${years.length}年）`);
  } else if (years.length >= 3) {
    reasons.push(`直近${years.length}年で減配なし`);
  }
  if (latestYoy !== null && latestYoy < -CUT_TOLERANCE) {
    reasons.push("直近年は前年比で減配");
  }
  if (years.length < 3) {
    reasons.push("実績年数が短く判定精度は限定的");
  }

  const level: DividendSafetyLevel =
    latestYoy !== null && latestYoy < -CUT_TOLERANCE
      ? "risk"
      : score >= 80
        ? "excellent"
        : score >= 55
          ? "stable"
          : score >= 35
            ? "caution"
            : "risk";

  const label =
    level === "excellent"
      ? "安定・増配傾向"
      : level === "stable"
        ? "概ね安定"
        : level === "caution"
          ? "要注意"
          : "減配リスク";

  return {
    level,
    score,
    label,
    years,
    consecutiveIncreaseYears,
    noCutStreakYears,
    cutCount,
    cagr,
    latestYoy,
    reasons,
  };
}
