import { describe, expect, it } from "vitest";
import {
  deriveAcquisitionFxRates,
  estimateHoldingDividend,
  evaluateHolding,
  evaluateHoldingDayChange,
  getDividendSymbolKey,
} from "../format";
import type { Holding, Trade } from "../types";

describe("format helpers", () => {
  it("evaluates JPY, USD, and FUND holdings accurately", () => {
    const jp: Holding = {
      id: "h-jp",
      symbol: "7203",
      name: "トヨタ自動車",
      market: "JP",
      currency: "JPY",
      accountType: "SPECIFIC",
      quantity: 100,
      avgCost: 2500,
      currentPrice: 3000,
      updatedAt: "2026-12-18",
    };
    const jpVal = evaluateHolding(jp, 155);
    expect(jpVal.costJpy).toBe(250_000);
    expect(jpVal.marketValueJpy).toBe(300_000);
    expect(jpVal.pnlJpy).toBe(50_000);
    expect(jpVal.pnlRatio).toBeCloseTo(0.2, 6);

    const fund: Holding = {
      id: "h-fund",
      symbol: "",
      name: "eMAXIS Slim 全世界株式",
      market: "FUND",
      currency: "JPY",
      accountType: "NISA_TSUMITATE",
      quantity: 100_000,
      avgCost: 20_000,
      currentPrice: 25_000,
      priceUnit: 10_000,
      updatedAt: "2026-12-18",
    };
    const fundVal = evaluateHolding(fund, 155);
    expect(fundVal.costJpy).toBe(200_000);
    expect(fundVal.marketValueJpy).toBe(250_000);
    expect(fundVal.pnlJpy).toBe(50_000);

    const us: Holding = {
      id: "h-us",
      symbol: "VOO",
      name: "Vanguard S&P 500 ETF",
      market: "US",
      currency: "USD",
      accountType: "NISA_GROWTH",
      quantity: 10,
      avgCost: 400,
      currentPrice: 500,
      updatedAt: "2026-12-18",
    };
    const usVal = evaluateHolding(us, 155, 130);
    expect(usVal.hasFxBreakdown).toBe(true);
    expect(usVal.costJpy).toBe(520_000);
    expect(usVal.marketValueJpy).toBe(775_000);
    expect(usVal.pricePnlJpy).toBe(155_000);
    expect(usVal.fxPnlJpy).toBe(100_000);
    expect(usVal.pnlJpy).toBe(255_000);
  });

  it("derives weighted-average acquisition FX rates from BUY trades", () => {
    const trades: Trade[] = [
      {
        id: "t1",
        tradeDate: "2026-01-10",
        symbol: "VOO",
        name: "VOO",
        market: "US",
        currency: "USD",
        accountType: "NISA_GROWTH",
        side: "BUY",
        quantity: 2,
        price: 500,
        fee: 0,
        tax: 0,
        fxRate: 140,
        settlementAmountJpy: 140_000,
        source: "test",
      },
      {
        id: "t2",
        tradeDate: "2026-06-10",
        symbol: "VOO",
        name: "VOO",
        market: "US",
        currency: "USD",
        accountType: "NISA_GROWTH",
        side: "BUY",
        quantity: 2,
        price: 500,
        fee: 0,
        tax: 0,
        fxRate: 160,
        settlementAmountJpy: 160_000,
        source: "test",
      },
    ];
    const map = deriveAcquisitionFxRates(trades);
    expect(map.get("VOO|NISA_GROWTH")).toBe(150);
    expect(map.get("VOO")).toBe(150);
  });

  it("uses acquisition FX rate for US YOC in estimateHoldingDividend", () => {
    const holding: Holding = {
      id: "h-us",
      symbol: "VOO",
      name: "Vanguard S&P 500 ETF",
      market: "US",
      currency: "USD",
      accountType: "NISA_GROWTH",
      quantity: 10,
      avgCost: 400,
      currentPrice: 500,
      updatedAt: "2026-12-18",
    };
    const withAcq = estimateHoldingDividend(holding, 7, 155, 130);
    const withoutAcq = estimateHoldingDividend(holding, 7, 155);
    expect(withAcq.yieldOnCostNet).toBeGreaterThan(withoutAcq.yieldOnCostNet);
    expect(withAcq.yieldOnCostNet).toBeCloseTo(9765 / 520_000, 6);
  });

  it("decomposes US daily PnL into price and FX components when prevClose exists", () => {
    const holding: Holding = {
      id: "h-aapl",
      symbol: "AAPL",
      name: "Apple Inc.",
      market: "US",
      currency: "USD",
      accountType: "SPECIFIC",
      quantity: 10,
      avgCost: 200,
      currentPrice: 230,
      prevClose: 225,
      updatedAt: "2026-12-18",
    };
    const dcWithFx = evaluateHoldingDayChange(holding, 155, 153);
    expect(dcWithFx).not.toBeNull();
    expect(dcWithFx?.hasFxDayChange).toBe(true);
    expect(Math.round(dcWithFx!.dayPnlJpy)).toBe(12_250);
    expect(Math.round(dcWithFx!.priceDayPnlJpy + dcWithFx!.fxDayPnlJpy)).toBe(
      12_250,
    );

    const dcNoFx = evaluateHoldingDayChange(holding, 155, null);
    expect(dcNoFx?.hasFxDayChange).toBe(false);
    expect(Math.round(dcNoFx!.dayPnlJpy)).toBe(7_750);
    expect(dcNoFx?.fxDayPnlJpy).toBe(0);
  });

  it("normalizes Japanese alphanumeric and 4-digit dividend symbol keys", () => {
    expect(
      getDividendSymbolKey({
        market: "JP",
        symbol: "7203.T",
        name: "トヨタ自動車",
      }),
    ).toBe("7203");
    expect(
      getDividendSymbolKey({
        market: "JP",
        symbol: "141ａ",
        name: "トライアルホールディングス",
      }),
    ).toBe("141A");
    expect(
      getDividendSymbolKey({
        market: "FUND",
        symbol: "0331418A",
        name: "eMAXIS  Slim   全世界株式",
      }),
    ).toBe("eMAXIS Slim 全世界株式");
  });
});
