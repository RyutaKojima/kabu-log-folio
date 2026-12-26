import { describe, expect, it } from "vitest";
import {
  computeCurrentYearNisaRemaining,
  simulatePurchase,
} from "../buy-simulator";
import type { Trade } from "../types";

const baseInput = {
  mode: "add" as const,
  inputMode: "quantity" as const,
  market: "JP" as const,
  currency: "JPY" as const,
  accountType: "SPECIFIC" as const,
  currentQuantity: 100,
  currentAvgCost: 3000,
  currentPrice: 2500,
  addQuantity: 100,
  budgetJpy: 0,
  simPrice: 2500,
  simFxRate: 150,
  annualDividendPerShare: 100,
  portfolioTotalValueJpy: 1_000_000,
  sectorCurrentValueJpy: 250_000,
  portfolioAnnualDividendNetJpy: 30_000,
  nisaAnnualGrowthRemainingJpy: 2_000_000,
  nisaAnnualTsumitateRemainingJpy: 1_200_000,
  nisaAnnualTotalRemainingJpy: 3_200_000,
};

describe("computeCurrentYearNisaRemaining", () => {
  it("computes annual remaining quotas from BUY trades and manual overrides", () => {
    const trades: Trade[] = [
      {
        id: "t1",
        tradeDate: "2026-02-01",
        symbol: "7203",
        name: "トヨタ",
        market: "JP",
        currency: "JPY",
        accountType: "NISA_GROWTH",
        side: "BUY",
        quantity: 100,
        price: 3000,
        fee: 0,
        tax: 0,
        settlementAmountJpy: 400_000,
        source: "test",
      },
      {
        id: "t2",
        tradeDate: "2026-03-01",
        symbol: "",
        name: "オルカン",
        market: "FUND",
        currency: "JPY",
        accountType: "NISA_TSUMITATE",
        side: "BUY",
        quantity: 10000,
        price: 25000,
        fee: 0,
        tax: 0,
        settlementAmountJpy: 200_000,
        source: "test",
      },
      {
        id: "t3",
        tradeDate: "2025-12-01",
        symbol: "8306",
        name: "MUFG",
        market: "JP",
        currency: "JPY",
        accountType: "NISA_GROWTH",
        side: "BUY",
        quantity: 100,
        price: 1500,
        fee: 0,
        tax: 0,
        settlementAmountJpy: 150_000,
        source: "test",
      },
    ];

    const rem = computeCurrentYearNisaRemaining(trades, {}, 2026);
    expect(rem.growthRemainingJpy).toBe(2_000_000);
    expect(rem.tsumitateRemainingJpy).toBe(1_000_000);
    expect(rem.totalRemainingJpy).toBe(3_000_000);

    const remManual = computeCurrentYearNisaRemaining(
      trades,
      { manualAnnualGrowthJpy: 2_300_000 },
      2026,
    );
    expect(remManual.growthRemainingJpy).toBe(100_000);
    expect(remManual.totalRemainingJpy).toBe(1_100_000);
  });
});

describe("simulatePurchase", () => {
  it("calculates JP averaging-down metrics accurately", () => {
    const res = simulatePurchase(baseInput);
    expect(res.effectiveAddQuantity).toBe(100);
    expect(res.purchaseCostJpy).toBe(250_000);
    expect(res.afterQuantity).toBe(200);
    expect(res.afterAvgCostNative).toBe(2750);
    expect(res.avgCostChangeRatio).toBeCloseTo((2750 - 3000) / 3000, 6);
    expect(res.breakevenGainNeededRatio).toBeCloseTo((2750 - 2500) / 2500, 6);
    expect(res.beforePnlRatio).toBeCloseTo((250_000 - 300_000) / 300_000, 6);
    expect(res.afterPnlRatio).toBeCloseTo((500_000 - 550_000) / 550_000, 6);
    expect(res.addedAnnualDividendNetJpy).toBeCloseTo(100 * 100 * (1 - 0.20315), 2);
    expect(res.afterWeight).toBeCloseTo(500_000 / 1_250_000, 6);
    expect(res.afterSectorWeight).toBeCloseTo(500_000 / 1_250_000, 6);
  });

  it("handles USD budget input with FX conversion", () => {
    const res = simulatePurchase({
      ...baseInput,
      mode: "new",
      inputMode: "budget",
      market: "US",
      currency: "USD",
      accountType: "NISA_GROWTH",
      currentQuantity: 0,
      currentAvgCost: 0,
      currentPrice: 100,
      simPrice: 100,
      simFxRate: 150,
      budgetJpy: 300_000,
      annualDividendPerShare: 4,
      sectorCurrentValueJpy: 100_000,
    });
    // 300,000 / 150 = $2,000 => 20 shares
    expect(res.effectiveAddQuantity).toBe(20);
    expect(res.purchaseCostNative).toBe(2000);
    expect(res.purchaseCostJpy).toBe(300_000);
    expect(res.avgCostChangeRatio).toBeNull();
    // US NISA dividend tax rate = 10%
    expect(res.addedAnnualDividendNetJpy).toBeCloseTo(4 * 20 * 0.9 * 150, 2);
    expect(res.nisaRemainingAfterJpy).toBe(1_700_000);
    expect(res.nisaOverflowJpy).toBe(0);
  });

  it("handles mutual fund priceUnit=10000 in budget mode", () => {
    const res = simulatePurchase({
      ...baseInput,
      mode: "new",
      inputMode: "budget",
      market: "FUND",
      currency: "JPY",
      priceUnit: 10000,
      accountType: "NISA_TSUMITATE",
      currentQuantity: 0,
      currentAvgCost: 0,
      currentPrice: 25000,
      simPrice: 25000,
      budgetJpy: 100_000,
      annualDividendPerShare: 0,
    });
    expect(res.effectiveAddQuantity).toBe(40_000);
    expect(res.purchaseCostJpy).toBe(100_000);
    expect(res.nisaRemainingAfterJpy).toBe(1_100_000);
    expect(res.beforeYocNet).toBeNull();
    expect(res.afterYocNet).toBeNull();
  });

  it("detects NISA quota overflow and shareholder benefit unlock", () => {
    const res = simulatePurchase({
      ...baseInput,
      accountType: "NISA_GROWTH",
      currentQuantity: 50,
      addQuantity: 100,
      simPrice: 3000,
      nisaAnnualGrowthRemainingJpy: 200_000,
      nisaAnnualTotalRemainingJpy: 500_000,
      benefit: {
        symbolKey: "7203",
        annualValueJpy: 3000,
        rightsMonths: [3],
        description: "クオカード",
        minShares: 100,
        updatedAt: "2026-01-01",
      },
    });
    expect(res.purchaseCostJpy).toBe(300_000);
    expect(res.nisaRemainingAfterJpy).toBe(0);
    expect(res.nisaOverflowJpy).toBe(100_000);
    expect(res.yutaiNewlyUnlocked).toBe(true);
  });

  it("guards against zero/negative inputs cleanly", () => {
    const res = simulatePurchase({
      ...baseInput,
      inputMode: "budget",
      budgetJpy: -1000,
      simPrice: 0,
      currentPrice: 0,
      annualDividendPerShare: 0,
    });
    expect(res.effectiveAddQuantity).toBe(0);
    expect(res.purchaseCostJpy).toBe(0);
    expect(res.breakevenGainNeededRatio).toBeNull();
  });
});
