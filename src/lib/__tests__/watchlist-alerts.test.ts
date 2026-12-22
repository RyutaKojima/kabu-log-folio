import { describe, expect, it } from "vitest";
import {
  computeTechSnapshot,
  computeWatchlistAlerts,
  isTechSnapshotStale,
} from "@/lib/watchlist-alerts";
import type { PricePoint } from "@/lib/types";

function series(closes: number[], start = "2026-01-01"): PricePoint[] {
  const base = new Date(`${start}T00:00:00Z`).getTime();
  return closes.map((close, i) => ({
    date: new Date(base + i * 86400000).toISOString().slice(0, 10),
    close,
  }));
}

describe("computeTechSnapshot", () => {
  it("returns null for short history", () => {
    expect(computeTechSnapshot(series([1, 2, 3]))).toBeNull();
  });

  it("computes 52w high/low and moving averages", () => {
    const closes = Array.from({ length: 80 }, (_, i) => 100 + i);
    const snap = computeTechSnapshot(series(closes))!;
    expect(snap.high52w).toBe(179);
    expect(snap.low52w).toBe(100);
    expect(snap.ma25).toBeCloseTo(
      closes.slice(-25).reduce((a, b) => a + b, 0) / 25,
    );
    expect(snap.ma75).not.toBeNull();
    expect(snap.ma25Cross).toBeNull();
  });

  it("detects 25-day MA break down on the latest bar", () => {
    const closes = [...Array.from({ length: 40 }, () => 100), 101, 90];
    const snap = computeTechSnapshot(series(closes))!;
    expect(snap.ma25Cross).toBe("down");
  });

  it("detects 25-day MA break up on the latest bar", () => {
    const closes = [...Array.from({ length: 40 }, () => 100), 99, 110];
    const snap = computeTechSnapshot(series(closes))!;
    expect(snap.ma25Cross).toBe("up");
  });
});

describe("isTechSnapshotStale", () => {
  it("is stale when missing or old", () => {
    expect(isTechSnapshotStale(undefined)).toBe(true);
    const snap = {
      high52w: 1,
      low52w: 1,
      ma25: 1,
      ma75: 1,
      ma25Cross: null,
      asOf: "2026-01-01",
      fetchedAt: "2026-01-01T00:00:00Z",
    } as const;
    expect(isTechSnapshotStale(snap, Date.parse("2026-01-01T06:00:00Z"))).toBe(false);
    expect(isTechSnapshotStale(snap, Date.parse("2026-01-02T00:00:00Z"))).toBe(true);
  });
});

describe("computeWatchlistAlerts", () => {
  it("flags target reached and near", () => {
    expect(
      computeWatchlistAlerts({ currentPrice: 95, targetBuyPrice: 100 }).map((a) => a.kind),
    ).toContain("target_reached");
    expect(
      computeWatchlistAlerts({ currentPrice: 103, targetBuyPrice: 100 }).map((a) => a.kind),
    ).toContain("target_near");
    expect(
      computeWatchlistAlerts({ currentPrice: 120, targetBuyPrice: 100 }),
    ).toHaveLength(0);
  });

  it("flags sharp daily moves", () => {
    const drop = computeWatchlistAlerts({ currentPrice: 94, prevClose: 100 });
    expect(drop.map((a) => a.kind)).toEqual(["day_drop"]);
    const surge = computeWatchlistAlerts({ currentPrice: 106, prevClose: 100 });
    expect(surge.map((a) => a.kind)).toEqual(["day_surge"]);
  });

  it("uses technical snapshot for 52w and MA signals", () => {
    const tech = {
      high52w: 200,
      low52w: 100,
      ma25: 150,
      ma75: 140,
      ma25Cross: "down" as const,
      asOf: "2026-12-20",
      fetchedAt: "2026-12-22T00:00:00Z",
    };
    const kinds = computeWatchlistAlerts({ currentPrice: 102 }, tech).map((a) => a.kind);
    expect(kinds).toContain("near_52w_low");
    expect(kinds).toContain("ma25_break_down");
    const high = computeWatchlistAlerts({ currentPrice: 199 }, { ...tech, ma25Cross: null });
    expect(high.map((a) => a.kind)).toContain("near_52w_high");
    expect(high.map((a) => a.kind)).toContain("above_ma25");
  });

  it("returns no alerts without a current price", () => {
    expect(computeWatchlistAlerts({ targetBuyPrice: 100 })).toEqual([]);
  });
});
