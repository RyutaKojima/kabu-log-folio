import { describe, expect, it } from "vitest";
import {
  buildPriceReferenceLines,
  resolveLabelPositions,
} from "../chart-lines";

describe("buildPriceReferenceLines", () => {
  it("builds all enabled valid reference lines in consistent order", () => {
    const lines = buildPriceReferenceLines({
      avgCost: 2500,
      targetPrice: 3200,
      stopPrice: 2200,
      targetBuyPrice: 2400,
      showAvgCost: true,
      showPriceLines: true,
    });

    expect(lines.map((l) => l.kind)).toEqual([
      "avgCost",
      "target",
      "stop",
      "targetBuy",
    ]);
    expect(lines.map((l) => l.prefix)).toEqual([
      "取得",
      "目標",
      "見直し",
      "目標買値",
    ]);
    expect(lines.every((l) => l.price > 0)).toBe(true);
  });

  it("respects showAvgCost and showPriceLines toggles", () => {
    expect(
      buildPriceReferenceLines({
        avgCost: 2500,
        targetPrice: 3200,
        stopPrice: 2200,
        targetBuyPrice: 2400,
        showAvgCost: false,
        showPriceLines: true,
      }).map((l) => l.kind),
    ).toEqual(["target", "stop", "targetBuy"]);

    expect(
      buildPriceReferenceLines({
        avgCost: 2500,
        targetPrice: 3200,
        stopPrice: 2200,
        targetBuyPrice: 2400,
        showAvgCost: true,
        showPriceLines: false,
      }).map((l) => l.kind),
    ).toEqual(["avgCost"]);
  });

  it("excludes invalid, zero, negative, NaN, and infinite prices", () => {
    const lines = buildPriceReferenceLines({
      avgCost: 0,
      targetPrice: -100,
      stopPrice: Number.NaN,
      targetBuyPrice: Number.POSITIVE_INFINITY,
      showAvgCost: true,
      showPriceLines: true,
    });
    expect(lines).toEqual([]);
  });
});

describe("resolveLabelPositions", () => {
  it("returns empty object for empty input", () => {
    expect(resolveLabelPositions([], 20, 200)).toEqual({});
  });

  it("separates overlapping labels while keeping them within bounds", () => {
    const pos = resolveLabelPositions(
      [
        { id: "a", rawY: 100 },
        { id: "b", rawY: 102 },
        { id: "c", rawY: 104 },
      ],
      20,
      200,
      15,
      2,
    );

    expect(pos.b - pos.a).toBeGreaterThanOrEqual(17);
    expect(pos.c - pos.b).toBeGreaterThanOrEqual(17);
    for (const v of Object.values(pos)) {
      expect(v).toBeGreaterThanOrEqual(20);
      expect(v).toBeLessThanOrEqual(185);
    }
  });

  it("pushes stacked labels upward when colliding with bottom bound", () => {
    const pos = resolveLabelPositions(
      [
        { id: "upper", rawY: 192 },
        { id: "lower", rawY: 198 },
      ],
      20,
      200,
      15,
      2,
    );

    expect(pos.lower).toBe(185);
    expect(pos.upper).toBe(168);
  });

  it("clamps single label above top bound", () => {
    const pos = resolveLabelPositions([{ id: "top", rawY: 10 }], 22, 200, 15, 2);
    expect(pos.top).toBe(22);
  });
});
