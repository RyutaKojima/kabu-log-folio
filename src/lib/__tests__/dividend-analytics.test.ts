import { describe, expect, it } from "vitest";
import {
  analyzeDividendPortfolio,
  buildRightsMonthCalendar,
  deriveDividendRightsMonths,
  detectThinMonths,
  findWatchlistCandidatesForMonth,
  simulateDividendCut,
  type DividendHoldingRowInput,
} from "../dividend-analytics";
import type { Holding, WatchlistItem } from "../types";

const makeHolding = (overrides: Partial<Holding>): Holding => ({
  id: "h1",
  symbol: "8306",
  name: "三菱UFJ",
  market: "JP",
  currency: "JPY",
  accountType: "SPECIFIC",
  quantity: 100,
  avgCost: 1500,
  currentPrice: 1800,
  sector: "銀行業",
  updatedAt: "2026-12-01",
  ...overrides,
});

const makeRow = (
  holding: Holding,
  symbolKey: string,
  annualNetJpy: number,
  paymentMonths: number[],
): DividendHoldingRowInput => ({
  holding,
  symbolKey,
  annualPerShare: 50,
  paymentMonths,
  annualGrossJpy: annualNetJpy / 0.8,
  annualNetJpy,
});

describe("analyzeDividendPortfolio & simulateDividendCut", () => {
  it("aggregates across axes, calculates HHI, flags concentration warnings, and simulates cuts", () => {
    const rows: DividendHoldingRowInput[] = [
      makeRow(makeHolding({ id: "h1", symbol: "8306", accountType: "SPECIFIC", sector: "銀行業" }), "8306", 20_000, [6, 12]),
      makeRow(makeHolding({ id: "h2", symbol: "8306", accountType: "NISA_GROWTH", sector: "銀行業" }), "8306", 20_000, [6, 12]),
      makeRow(makeHolding({ id: "h3", symbol: "7203", name: "トヨタ", sector: "輸送用機器" }), "7203", 10_000, [5, 11]),
    ];

    const analysis = analyzeDividendPortfolio(rows);
    expect(analysis.totalAnnualNetJpy).toBe(50_000);
    expect(analysis.bySymbol).toHaveLength(2);
    expect(analysis.bySymbol[0].key).toBe("8306");
    expect(analysis.bySymbol[0].annualNetJpy).toBe(40_000);
    expect(analysis.top1Share).toBeCloseTo(0.8, 6);
    // HHI = 80^2 + 20^2 = 6400 + 400 = 6800
    expect(analysis.hhi).toBe(6800);
    expect(analysis.concentrationLevel).toBe("concentrated");
    expect(analysis.warnings.some((w) => w.code === "top1_high")).toBe(true);
    expect(analysis.warnings.some((w) => w.code === "sector_high")).toBe(true);
    expect(analysis.warnings.some((w) => w.code === "currency_high")).toBe(true);

    const cut = simulateDividendCut(analysis.bySymbol, {
      mode: "symbol",
      targetKey: "8306",
      cutRate: 0.5,
    });
    expect(cut.annualDropJpy).toBe(20_000);
    expect(cut.afterAnnualNetJpy).toBe(30_000);
    expect(cut.dropRatio).toBeCloseTo(0.4, 6);

    const sectorCut = simulateDividendCut(analysis.bySymbol, {
      mode: "sector",
      targetKey: "輸送用機器",
      cutRate: 1,
    });
    expect(sectorCut.annualDropJpy).toBe(10_000);
    expect(sectorCut.afterAnnualNetJpy).toBe(40_000);
  });
});

describe("deriveDividendRightsMonths", () => {
  it("shifts JP payment months back 3 months while preserving custom weights", () => {
    const res = deriveDividendRightsMonths([6, 12], "JP", { 6: 30, 12: 70 });
    expect(res.months).toEqual([3, 9]);
    expect(res.weights.get(3)).toBeCloseTo(0.3, 6);
    expect(res.weights.get(9)).toBeCloseTo(0.7, 6);

    const usRes = deriveDividendRightsMonths([3, 6, 9, 12], "US");
    expect(usRes.months).toEqual([3, 6, 9, 12]);
  });
});

describe("buildRightsMonthCalendar", () => {
  it("combines shifted JP dividends and deduplicated yutai values", () => {
    const rows: DividendHoldingRowInput[] = [
      makeRow(makeHolding({ id: "h1", symbol: "8306", accountType: "SPECIFIC" }), "8306", 12_000, [6, 12]),
      makeRow(makeHolding({ id: "h2", symbol: "8306", accountType: "NISA_GROWTH" }), "8306", 12_000, [6, 12]),
    ];

    const cal = buildRightsMonthCalendar({
      rows,
      shareholderBenefits: {
        "8306": {
          symbolKey: "8306",
          annualValueJpy: 4000,
          rightsMonths: [3, 9],
          description: "ギフト",
          updatedAt: "2026-12-01",
        },
      },
      taxMode: "net",
    });

    // March: 12,000 dividend + 2,000 yutai (deduplicated once) = 14,000
    expect(cal.buckets[2].dividendJpy).toBeCloseTo(12_000, 2);
    expect(cal.buckets[2].yutaiValueJpy).toBeCloseTo(2_000, 2);
    expect(cal.buckets[2].yutaiCount).toBe(1);
    expect(cal.buckets[2].amountJpy).toBeCloseTo(14_000, 2);
  });
});

describe("detectThinMonths", () => {
  it("flags zero and below-50%-average months", () => {
    const buckets = Array.from({ length: 12 }, (_, idx) => ({
      month: idx + 1,
      amountJpy: idx + 1 === 3 || idx + 1 === 9 ? 60_000 : idx + 1 === 6 ? 2_000 : 0,
    }));
    const res = detectThinMonths(buckets);
    // total = 122,000, avg = ~10,167, threshold = ~5,083
    expect(res.zeroMonths).toHaveLength(9);
    expect(res.thinMonths).toContain(6);
    expect(res.thinMonths).not.toContain(3);
  });
});

describe("findWatchlistCandidatesForMonth", () => {
  it("finds matching watchlist items for payment or rights basis sorted by total yield", () => {
    const watchlist: WatchlistItem[] = [
      {
        id: "w1",
        symbol: "2914",
        name: "JT",
        market: "JP",
        currency: "JPY",
        currentPrice: 4000,
        annualDividendPerShare: 200,
        addedAt: "2026-11-01",
        updatedAt: "2026-12-01",
      },
      {
        id: "w2",
        symbol: "9432",
        name: "NTT",
        market: "JP",
        currency: "JPY",
        currentPrice: 160,
        annualDividendPerShare: 5.2,
        addedAt: "2026-11-01",
        updatedAt: "2026-12-01",
      },
    ];

    const cands = findWatchlistCandidatesForMonth({
      month: 6,
      basis: "rights",
      watchlist,
      dividendForecasts: {
        "2914": {
          symbol: "2914",
          annualDividendPerShare: 200,
          currency: "JPY",
          paymentMonths: [3, 9], // rights = 12, 6
          updatedAt: "2026-12-01",
        },
        "9432": {
          symbol: "9432",
          annualDividendPerShare: 5.2,
          currency: "JPY",
          paymentMonths: [6, 12], // rights = 3, 9
          updatedAt: "2026-12-01",
        },
      },
      shareholderBenefits: {
        "9432": {
          symbolKey: "9432",
          annualValueJpy: 1500,
          rightsMonths: [6],
          description: "dポイント",
          minShares: 100,
          updatedAt: "2026-12-01",
        },
      },
      usdJpyRate: 150,
      heldSymbolKeys: new Set(["2914"]),
    });

    expect(cands).toHaveLength(2);
    expect(cands[0].symbol).toBe("9432");
    expect(cands[0].matchReason).toBe("yutai");
    expect(cands[1].symbol).toBe("2914");
    expect(cands[1].matchReason).toBe("dividend");
    expect(cands[1].alreadyHeld).toBe(true);
  });
});
