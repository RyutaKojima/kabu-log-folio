import { describe, expect, it } from "vitest";
import {
  buildCompareCandidates,
  findBestIndices,
  normalizeComparisonSeries,
} from "../stock-compare";
import type { Holding, WatchlistItem } from "../types";

const sampleHolding: Holding = {
  id: "h1",
  symbol: "7203",
  name: "トヨタ自動車",
  market: "JP",
  currency: "JPY",
  accountType: "SPECIFIC",
  quantity: 100,
  avgCost: 2500,
  currentPrice: 3000,
  prevClose: 2900,
  sector: "輸送用機器",
  updatedAt: "2026-12-01",
};

const sampleWatch: WatchlistItem = {
  id: "w1",
  symbol: "7203",
  name: "トヨタ自動車",
  market: "JP",
  currency: "JPY",
  currentPrice: 3000,
  targetBuyPrice: 2700,
  addedAt: "2026-11-01",
  updatedAt: "2026-12-01",
};

const watchOnly: WatchlistItem = {
  id: "w2",
  symbol: "8306",
  name: "三菱UFJ",
  market: "JP",
  currency: "JPY",
  currentPrice: 2000,
  prevClose: 2000,
  annualDividendPerShare: 60,
  addedAt: "2026-11-01",
  updatedAt: "2026-12-01",
};

describe("buildCompareCandidates", () => {
  it("merges duplicate symbolKey across holdings and watchlist and enriches yield/yutai", () => {
    const candidates = buildCompareCandidates({
      holdings: [sampleHolding],
      watchlist: [sampleWatch, watchOnly],
      dividendForecasts: {
        "7203": {
          symbol: "7203",
          annualDividendPerShare: 90,
          currency: "JPY",
          paymentMonths: [5, 11],
          updatedAt: "2026-12-01",
        },
      },
      shareholderBenefits: {
        "7203": {
          symbolKey: "7203",
          annualValueJpy: 3000,
          rightsMonths: [3],
          description: "優待",
          minShares: 100,
          updatedAt: "2026-12-01",
        },
      },
      symbolNotes: {
        "7203": {
          symbolKey: "7203",
          targetPrice: 3500,
          stopPrice: 2400,
          updatedAt: "2026-12-01",
        },
      },
      usdJpyRate: 150,
    });

    expect(candidates).toHaveLength(2);
    const toyota = candidates.find((c) => c.symbolKey === "7203")!;
    expect(toyota.source).toBe("both");
    expect(toyota.targetBuyPrice).toBe(2700);
    expect(toyota.targetPrice).toBe(3500);
    expect(toyota.stopPrice).toBe(2400);
    expect(toyota.dividendYieldGross).toBeCloseTo(90 / 3000, 6);
    expect(toyota.dividendYieldNet).toBeCloseTo((90 / 3000) * (1 - 0.20315), 6);
    // Benefit yield on 100 shares = 3,000 / 300,000 = 1%
    expect(toyota.totalYieldNet).toBeCloseTo(
      (90 / 3000) * (1 - 0.20315) + 0.01,
      6,
    );

    const mufg = candidates.find((c) => c.symbolKey === "8306")!;
    expect(mufg.source).toBe("watchlist");
    expect(mufg.annualDividendPerShare).toBe(60);
  });
});

describe("normalizeComparisonSeries", () => {
  it("normalizes each series to base 100 and computes return and 52w position", () => {
    const res = normalizeComparisonSeries(
      {
        A: [
          { date: "2026-01-01", close: 200 },
          { date: "2026-06-01", close: 250, high: 260, low: 180 },
          { date: "2026-12-01", close: 240 },
        ],
        B: [
          { date: "2026-06-01", close: 100 },
          { date: "2026-12-01", close: 90 },
        ],
      },
      ["A", "B"],
    );

    expect(res.dates).toEqual(["2026-01-01", "2026-06-01", "2026-12-01"]);
    expect(res.series.A.values).toEqual([100, 125, 120]);
    expect(res.series.A.periodReturnRatio).toBeCloseTo(0.2, 6);
    expect(res.series.A.high52w).toBe(260);
    expect(res.series.A.low52w).toBe(180);
    expect(res.series.A.rangePosition52w).toBeCloseTo((240 - 180) / (260 - 180), 6);

    expect(res.series.B.values).toEqual([null, 100, 90]);
    expect(res.series.B.periodReturnRatio).toBeCloseTo(-0.1, 6);
  });
});

describe("findBestIndices", () => {
  it("highlights max or min indices including ties and ignores single values", () => {
    expect(Array.from(findBestIndices([0.02, 0.05, 0.05, null], "max"))).toEqual([
      1, 2,
    ]);
    expect(Array.from(findBestIndices([10, 3, 7], "min"))).toEqual([1]);
    expect(Array.from(findBestIndices([0.03, null], "max"))).toEqual([]);
  });
});
