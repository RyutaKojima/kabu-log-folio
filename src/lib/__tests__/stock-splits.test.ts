import { describe, expect, it } from "vitest";
import {
  adjustTradeForSplits,
  formatSplitRatioLabel,
  getCumulativeSplitFactor,
  mergeSplitEvents,
} from "@/lib/stock-splits";
import type { StockSplitEvent } from "@/lib/types";

describe("stock-splits", () => {
  it("formats split and reverse-split ratio labels", () => {
    expect(formatSplitRatioLabel(5)).toBe("1→5分割");
    expect(formatSplitRatioLabel(2)).toBe("1→2分割");
    expect(formatSplitRatioLabel(1.5)).toBe("1→1.50分割");
    expect(formatSplitRatioLabel(0.2)).toBe("5→1併合");
    expect(formatSplitRatioLabel(0.5)).toBe("2→1併合");
  });

  it("merges auto and manual splits with ±3 days dedup giving manual precedence", () => {
    const auto: StockSplitEvent[] = [
      { id: "a1", date: "2023-06-30", ratio: 25, source: "auto" },
      { id: "a2", date: "2025-04-01", ratio: 2, source: "auto" },
    ];
    const manual: StockSplitEvent[] = [
      { id: "m1", date: "2023-07-01", ratio: 25, source: "manual" }, // within ±3 days of a1
      { id: "m2", date: "2024-10-01", ratio: 3, source: "manual" },
    ];

    const merged = mergeSplitEvents(auto, manual);
    expect(merged.map((s) => s.id)).toEqual(["m1", "m2", "a2"]);
  });

  it("computes cumulative split factor strictly after the trade date", () => {
    const splits: StockSplitEvent[] = [
      { id: "s1", date: "2023-07-01", ratio: 2, source: "auto" },
      { id: "s2", date: "2025-01-01", ratio: 5, source: "manual" },
    ];

    expect(getCumulativeSplitFactor("2022-05-10", splits).factor).toBe(10);
    expect(getCumulativeSplitFactor("2023-07-01", splits).factor).toBe(5);
    expect(getCumulativeSplitFactor("2025-06-01", splits).factor).toBe(1);
  });

  it("adjusts trade price and quantity using cumulative split factor", () => {
    const splits: StockSplitEvent[] = [
      { id: "s1", date: "2024-06-10", ratio: 10, source: "auto" },
    ];

    const adjustedUs = adjustTradeForSplits(
      {
        tradeDate: "2024-01-15",
        price: 1000,
        quantity: 2,
        currency: "USD",
      },
      splits,
    );
    expect(adjustedUs.factor).toBe(10);
    expect(adjustedUs.adjustedPrice).toBe(100);
    expect(adjustedUs.adjustedQuantity).toBe(20);

    const adjustedJp = adjustTradeForSplits(
      {
        tradeDate: "2023-01-10",
        price: 4230,
        quantity: 100,
        currency: "JPY",
      },
      [{ id: "s2", date: "2023-07-01", ratio: 25, source: "auto" }],
    );
    expect(adjustedJp.adjustedPrice).toBe(169.2);
    expect(adjustedJp.adjustedQuantity).toBe(2500);
  });
});
