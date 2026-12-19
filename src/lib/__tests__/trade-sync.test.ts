import { describe, expect, it } from "vitest";
import { applyTradeToHoldings, estimateSellRealizedPnlJpy } from "../trade-sync";
import type { Holding, Trade } from "../types";

describe("trade-sync", () => {
  it("creates a new holding when buying an unheld position", () => {
    const buyTrade: Trade = {
      id: "t-new",
      tradeDate: "2026-12-18",
      symbol: "8058",
      name: "三菱商事",
      market: "JP",
      currency: "JPY",
      accountType: "NISA_GROWTH",
      side: "BUY",
      quantity: 100,
      price: 2500,
      fee: 0,
      tax: 0,
      settlementAmountJpy: 250_000,
      source: "手動登録",
    };

    const res = applyTradeToHoldings([], buyTrade, 155);
    expect(res.action).toBe("created");
    expect(res.nextHoldings).toHaveLength(1);
    expect(res.nextHoldings[0].symbol).toBe("8058");
    expect(res.nextHoldings[0].quantity).toBe(100);
    expect(res.nextHoldings[0].avgCost).toBe(2500);
  });

  it("updates moving-average cost and acquisition FX rate on US BUY", () => {
    const initial: Holding[] = [
      {
        id: "h-voo",
        symbol: "VOO",
        name: "Vanguard S&P 500 ETF",
        market: "US",
        currency: "USD",
        accountType: "NISA_GROWTH",
        quantity: 2,
        avgCost: 500,
        currentPrice: 540,
        avgFxRate: 140,
        updatedAt: "2026-12-01",
      },
    ];
    const buyMore: Trade = {
      id: "t-voo",
      tradeDate: "2026-12-18",
      symbol: "VOO",
      name: "Vanguard S&P 500 ETF",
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
      source: "手動登録",
    };

    const res = applyTradeToHoldings(initial, buyMore, 155);
    expect(res.action).toBe("updated");
    expect(res.afterQuantity).toBe(4);
    expect(res.afterAvgCost).toBe(500);
    expect(res.nextHoldings[0].avgFxRate).toBe(150);
  });

  it("estimates realized PnL and closes position on full sell", () => {
    const initial: Holding[] = [
      {
        id: "h-7203",
        symbol: "7203",
        name: "トヨタ自動車",
        market: "JP",
        currency: "JPY",
        accountType: "SPECIFIC",
        quantity: 200,
        avgCost: 2600,
        currentPrice: 3000,
        updatedAt: "2026-12-01",
      },
    ];

    const est = estimateSellRealizedPnlJpy({
      holding: initial[0],
      sellQuantity: 50,
      sellPrice: 3000,
      feeNative: 500,
      sellFxRate: 1,
    });
    expect(est).toBe(19_500);

    const partial = applyTradeToHoldings(
      initial,
      {
        id: "t-s1",
        tradeDate: "2026-12-18",
        symbol: "7203",
        name: "トヨタ自動車",
        market: "JP",
        currency: "JPY",
        accountType: "SPECIFIC",
        side: "SELL",
        quantity: 50,
        price: 3000,
        fee: 500,
        tax: 0,
        settlementAmountJpy: 149_500,
        source: "手動登録",
      },
      155,
    );
    expect(partial.action).toBe("updated");
    expect(partial.afterQuantity).toBe(150);

    const full = applyTradeToHoldings(
      partial.nextHoldings,
      {
        id: "t-s2",
        tradeDate: "2026-12-19",
        symbol: "7203",
        name: "トヨタ自動車",
        market: "JP",
        currency: "JPY",
        accountType: "SPECIFIC",
        side: "SELL",
        quantity: 150,
        price: 3000,
        fee: 0,
        tax: 0,
        settlementAmountJpy: 450_000,
        source: "手動登録",
      },
      155,
    );
    expect(full.action).toBe("closed");
    expect(full.nextHoldings).toHaveLength(0);
  });
});
