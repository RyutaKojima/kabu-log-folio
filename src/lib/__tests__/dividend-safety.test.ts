import { describe, expect, it } from "vitest";
import {
  aggregateDividendByYear,
  evaluateDividendSafety,
} from "@/lib/dividend-safety";

const NOW = new Date("2026-12-22T00:00:00Z");

function yearly(amounts: Record<number, number[]>) {
  return Object.entries(amounts).flatMap(([year, list]) =>
    list.map((amount, i) => ({
      date: `${year}-${String((i % 12) + 1).padStart(2, "0")}-15`,
      amount,
    })),
  );
}

describe("aggregateDividendByYear", () => {
  it("sums by calendar year and drops incomplete current year", () => {
    const events = yearly({ 2024: [10, 10], 2025: [12, 12], 2026: [14] });
    const years = aggregateDividendByYear(events, NOW);
    expect(years.map((y) => y.year)).toEqual([2024, 2025]);
    expect(years[1].total).toBe(24);
  });

  it("keeps current year when payment count is already complete", () => {
    const events = yearly({ 2025: [12], 2026: [14] });
    const years = aggregateDividendByYear(events, NOW);
    expect(years.map((y) => y.year)).toEqual([2025, 2026]);
  });
});

describe("evaluateDividendSafety", () => {
  it("returns null without events", () => {
    expect(evaluateDividendSafety([], NOW)).toBeNull();
  });

  it("rates consecutive dividend growers as excellent", () => {
    const events = yearly({
      2018: [10],
      2019: [12],
      2020: [14],
      2021: [16],
      2022: [18],
      2023: [20],
      2024: [22],
      2025: [24],
    });
    const res = evaluateDividendSafety(events, NOW)!;
    expect(res.consecutiveIncreaseYears).toBe(7);
    expect(res.cutCount).toBe(0);
    expect(res.level).toBe("excellent");
    expect(res.cagr).toBeGreaterThan(0.1);
  });

  it("flags a recent dividend cut as risk", () => {
    const events = yearly({
      2021: [20],
      2022: [20],
      2023: [20],
      2024: [20],
      2025: [10],
    });
    const res = evaluateDividendSafety(events, NOW)!;
    expect(res.cutCount).toBe(1);
    expect(res.latestYoy).toBeCloseTo(-0.5);
    expect(res.level).toBe("risk");
  });

  it("treats small YoY dips as timing noise", () => {
    const events = yearly({ 2023: [100], 2024: [98], 2025: [100] });
    const res = evaluateDividendSafety(events, NOW)!;
    expect(res.cutCount).toBe(0);
  });

  it("caps score with short history", () => {
    const events = yearly({ 2024: [10], 2025: [20] });
    const res = evaluateDividendSafety(events, NOW)!;
    expect(res.score).toBeLessThanOrEqual(60);
    expect(res.reasons.join(" ")).toContain("実績年数が短く");
  });
});
