import { describe, expect, it } from "vitest";
import { computeRiskMetrics, simulateStressTest } from "../portfolio-risk";
import type { Holding } from "../types";

describe("computeRiskMetrics", () => {
  it("returns null when fewer than 5 points are supplied", () => {
    expect(
      computeRiskMetrics([
        { date: "2026-01-01", cumulativeReturnRatio: 0 },
        { date: "2026-01-02", cumulativeReturnRatio: 0.01 },
        { date: "2026-01-03", cumulativeReturnRatio: -0.02 },
        { date: "2026-01-04", cumulativeReturnRatio: 0.03 },
      ]),
    ).toBeNull();
  });

  it("computes max drawdown, peak/trough/recovery dates, volatility, and Sharpe ratio", () => {
    const res = computeRiskMetrics([
      { date: "2026-01-01", cumulativeReturnRatio: 0 },
      { date: "2026-01-15", cumulativeReturnRatio: 0.2 }, // peak = 1.2
      { date: "2026-02-01", cumulativeReturnRatio: -0.04 }, // trough = 0.96 -> dd = -0.2
      { date: "2026-02-15", cumulativeReturnRatio: 0.08 }, // recovering
      { date: "2026-03-01", cumulativeReturnRatio: 0.25 }, // recovered = 1.25
    ]);

    expect(res).not.toBeNull();
    expect(res!.maxDrawdownRatio).toBeCloseTo(-0.2, 6);
    expect(res!.peakDate).toBe("2026-01-15");
    expect(res!.troughDate).toBe("2026-02-01");
    expect(res!.recoveryDate).toBe("2026-03-01");
    expect(res!.currentDrawdownRatio).toBe(0);
    expect(res!.annualizedVolatility).toBeGreaterThan(0);
    expect(res!.annualizedReturn).not.toBeNull();
    expect(res!.sharpeRatio).not.toBeNull();
  });

  it("keeps recoveryDate null when still below peak", () => {
    const res = computeRiskMetrics([
      { date: "2026-01-01", cumulativeReturnRatio: 0 },
      { date: "2026-01-02", cumulativeReturnRatio: 0.1 },
      { date: "2026-01-03", cumulativeReturnRatio: 0.0 },
      { date: "2026-01-04", cumulativeReturnRatio: -0.01 },
      { date: "2026-01-05", cumulativeReturnRatio: 0.02 },
    ]);

    expect(res).not.toBeNull();
    expect(res!.recoveryDate).toBeNull();
    expect(res!.currentDrawdownRatio).toBeLessThan(0);
    expect(res!.annualizedReturn).toBeNull(); // span < 30 days
  });
});

describe("simulateStressTest", () => {
  const holdings: Holding[] = [
    {
      id: "jp1",
      symbol: "7203",
      name: "トヨタ",
      market: "JP",
      currency: "JPY",
      accountType: "SPECIFIC",
      quantity: 100,
      avgCost: 2500,
      currentPrice: 3000,
      updatedAt: "2026-12-01",
    },
    {
      id: "us1",
      symbol: "AAPL",
      name: "Apple",
      market: "US",
      currency: "USD",
      accountType: "NISA_GROWTH",
      quantity: 10,
      avgCost: 150,
      avgFxRate: 140,
      currentPrice: 200,
      updatedAt: "2026-12-01",
    },
    {
      id: "fd1",
      symbol: "",
      name: "オルカン",
      market: "FUND",
      currency: "JPY",
      accountType: "NISA_TSUMITATE",
      quantity: 100_000,
      priceUnit: 10000,
      avgCost: 20000,
      currentPrice: 25000,
      updatedAt: "2026-12-01",
    },
  ];

  it("applies FX-only shock to USD holdings and USD dividends", () => {
    const res = simulateStressTest({
      holdings,
      dividendForecasts: {
        AAPL: {
          symbol: "AAPL",
          annualDividendPerShare: 2,
          currency: "USD",
          paymentMonths: [2, 5, 8, 11],
          updatedAt: "2026-12-01",
        },
      },
      derivedFxMap: new Map(),
      usdJpyRate: 150,
      scenario: {
        jpEquityShockPct: 0,
        usEquityShockPct: 0,
        fundShockPct: 0,
        fxDeltaJpy: -15,
      },
    });

    // Base: JP 300k + US 300k + FUND 250k = 850k
    expect(res.baseValueJpy).toBe(850_000);
    // Stressed: US 2000 * 135 = 270k -> delta = -30k
    expect(res.stressedValueJpy).toBe(820_000);
    expect(res.deltaValueJpy).toBe(-30_000);
    expect(res.staysInProfit).toBe(true);
    // US dividend in NISA (10% withholding): 20 * 0.9 = $18 -> -15 yen/USD = -270 yen
    expect(res.deltaAnnualDividendNetJpy).toBeCloseTo(-270, 2);
  });

  it("detects transition into unrealized loss under severe combined shock", () => {
    const res = simulateStressTest({
      holdings,
      dividendForecasts: {},
      derivedFxMap: new Map(),
      usdJpyRate: 150,
      scenario: {
        jpEquityShockPct: -30,
        usEquityShockPct: -30,
        fundShockPct: -30,
        fxDeltaJpy: -20,
      },
    });

    expect(res.basePnlJpy).toBeGreaterThan(0);
    expect(res.stressedPnlJpy).toBeLessThan(0);
    expect(res.staysInProfit).toBe(false);
    expect(res.topImpacted).toHaveLength(3);
  });
});
