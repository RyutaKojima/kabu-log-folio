import { describe, expect, it } from "vitest";
import type { ShareholderBenefit } from "@/lib/types";
import {
  computeWatchlistYields,
  resolveHoldingYieldDisplay,
  resolveWatchlistYieldDisplay,
} from "@/lib/yield-display";

const sampleBenefit: ShareholderBenefit = {
  symbolKey: "JP:1234",
  annualValueJpy: 3000,
  rightsMonths: [3, 9],
  description: "QUOカード 3,000円",
  minShares: 100,
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("resolveHoldingYieldDisplay", () => {
  it("returns combined total yield in total mode when benefit exists", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "total",
      dividendYieldNet: 0.025,
      totalYieldNet: 0.045,
      annualBenefitJpy: 3000,
    });
    expect(res).toEqual({
      value: 0.045,
      isTotalWithBenefit: true,
      tableLabel: "総合",
      cardLabel: "優待込",
    });
  });

  it("returns benefit-only total yield in total mode when dividend is zero", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "total",
      dividendYieldNet: 0,
      totalYieldNet: 0.02,
      annualBenefitJpy: 2000,
    });
    expect(res).toEqual({
      value: 0.02,
      isTotalWithBenefit: true,
      tableLabel: "総合",
      cardLabel: "優待込",
    });
  });

  it("falls back to dividend yield in total mode when there is no benefit", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "total",
      dividendYieldNet: 0.03,
      totalYieldNet: 0.03,
      annualBenefitJpy: 0,
    });
    expect(res).toEqual({
      value: 0.03,
      isTotalWithBenefit: false,
      tableLabel: "配当",
      cardLabel: "配当",
    });
  });

  it("returns null in total mode when both dividend and benefit are zero", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "total",
      dividendYieldNet: 0,
      totalYieldNet: 0,
      annualBenefitJpy: 0,
    });
    expect(res).toBeNull();
  });

  it("returns dividend yield only in dividend mode even when benefit exists", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "dividend",
      dividendYieldNet: 0.025,
      totalYieldNet: 0.045,
      annualBenefitJpy: 3000,
    });
    expect(res).toEqual({
      value: 0.025,
      isTotalWithBenefit: false,
      tableLabel: "配当",
      cardLabel: "配当",
    });
  });

  it("returns null in dividend mode when stock only has shareholder benefit", () => {
    const res = resolveHoldingYieldDisplay({
      mode: "dividend",
      dividendYieldNet: 0,
      totalYieldNet: 0.02,
      annualBenefitJpy: 2000,
    });
    expect(res).toBeNull();
  });
});

describe("computeWatchlistYields", () => {
  it("computes dividend and total yields for JP stock with benefit", () => {
    const res = computeWatchlistYields({
      market: "JP",
      currentPrice: 1500,
      targetBuyPrice: 1200,
      annualDividendPerShare: 45,
      benefit: sampleBenefit,
    });
    expect(res.hasBenefitValue).toBe(true);
    expect(res.currentDividendYield).toBeCloseTo(45 / 1500);
    expect(res.targetDividendYield).toBeCloseTo(45 / 1200);
    expect(res.currentTotalYield).toBeCloseTo((45 * 100 + 3000) / 150000);
    expect(res.targetTotalYield).toBeCloseTo((45 * 100 + 3000) / 120000);
  });

  it("defaults refShares to 100 when minShares is undefined", () => {
    const res = computeWatchlistYields({
      market: "JP",
      currentPrice: 1000,
      targetBuyPrice: null,
      annualDividendPerShare: null,
      benefit: { ...sampleBenefit, minShares: undefined, annualValueJpy: 2000 },
    });
    expect(res.hasBenefitValue).toBe(true);
    expect(res.currentDividendYield).toBeNull();
    expect(res.currentTotalYield).toBeCloseTo(2000 / 100000);
    expect(res.targetTotalYield).toBeNull();
  });

  it("ignores benefit for non-JP stocks", () => {
    const res = computeWatchlistYields({
      market: "US",
      currentPrice: 100,
      targetBuyPrice: 90,
      annualDividendPerShare: 4,
      benefit: sampleBenefit,
    });
    expect(res.hasBenefitValue).toBe(false);
    expect(res.currentDividendYield).toBeCloseTo(0.04);
    expect(res.currentTotalYield).toBeCloseTo(0.04);
    expect(res.targetTotalYield).toBeCloseTo(4 / 90);
  });

  it("handles missing or non-positive prices and benefit values", () => {
    const res = computeWatchlistYields({
      market: "JP",
      currentPrice: 0,
      targetBuyPrice: -100,
      annualDividendPerShare: 30,
      benefit: { ...sampleBenefit, annualValueJpy: 0 },
    });
    expect(res.hasBenefitValue).toBe(false);
    expect(res.currentDividendYield).toBeNull();
    expect(res.targetDividendYield).toBeNull();
    expect(res.currentTotalYield).toBeNull();
    expect(res.targetTotalYield).toBeNull();
  });
});

describe("resolveWatchlistYieldDisplay", () => {
  it("returns total yield display when mode is total and benefit value exists", () => {
    const res = resolveWatchlistYieldDisplay({
      mode: "total",
      currentDividendYield: 0.03,
      targetDividendYield: 0.0375,
      currentTotalYield: 0.05,
      targetTotalYield: 0.0625,
      hasBenefitValue: true,
    });
    expect(res).toEqual({
      label: "想定総合利回り",
      currentYield: 0.05,
      targetYield: 0.0625,
      isTotalWithBenefit: true,
    });
  });

  it("returns dividend yield display when mode is total without benefit", () => {
    const res = resolveWatchlistYieldDisplay({
      mode: "total",
      currentDividendYield: 0.03,
      targetDividendYield: 0.0375,
      currentTotalYield: 0.03,
      targetTotalYield: 0.0375,
      hasBenefitValue: false,
    });
    expect(res).toEqual({
      label: "想定配当利回り",
      currentYield: 0.03,
      targetYield: 0.0375,
      isTotalWithBenefit: false,
    });
  });

  it("returns dividend yield display when mode is dividend even with benefit", () => {
    const res = resolveWatchlistYieldDisplay({
      mode: "dividend",
      currentDividendYield: 0.03,
      targetDividendYield: 0.0375,
      currentTotalYield: 0.05,
      targetTotalYield: 0.0625,
      hasBenefitValue: true,
    });
    expect(res).toEqual({
      label: "想定配当利回り",
      currentYield: 0.03,
      targetYield: 0.0375,
      isTotalWithBenefit: false,
    });
  });
});
