import { describe, expect, it } from "vitest";
import {
  DEFAULT_WATCHLIST_FILTERS,
  collectSectors,
  countActiveFilters,
  filtersEqual,
  hasActiveFilters,
  matchesWatchlistFilters,
  normalizeFilters,
  type ScreenableEntry,
} from "@/lib/watchlist-screening";

function entry(partial: Partial<ScreenableEntry> = {}): ScreenableEntry {
  return {
    item: { market: "JP", sector: "銀行業" },
    benefit: undefined,
    yieldValue: 0.035,
    isReached: false,
    isNear: false,
    alerts: [],
    ...partial,
  };
}

describe("matchesWatchlistFilters", () => {
  it("matches everything with default filters", () => {
    expect(matchesWatchlistFilters(entry(), DEFAULT_WATCHLIST_FILTERS)).toBe(true);
    expect(hasActiveFilters(DEFAULT_WATCHLIST_FILTERS)).toBe(false);
  });

  it("filters by minimum yield and excludes unknown yields", () => {
    const f = { ...DEFAULT_WATCHLIST_FILTERS, minYield: 0.04 };
    expect(matchesWatchlistFilters(entry({ yieldValue: 0.045 }), f)).toBe(true);
    expect(matchesWatchlistFilters(entry({ yieldValue: 0.035 }), f)).toBe(false);
    expect(matchesWatchlistFilters(entry({ yieldValue: null }), f)).toBe(false);
  });

  it("filters shareholder benefits and rights month (JP only)", () => {
    const benefit = { annualValueJpy: 3000, rightsMonths: [3, 9] };
    const yutai = { ...DEFAULT_WATCHLIST_FILTERS, yutaiOnly: true };
    expect(matchesWatchlistFilters(entry({ benefit }), yutai)).toBe(true);
    expect(matchesWatchlistFilters(entry(), yutai)).toBe(false);
    const month = { ...DEFAULT_WATCHLIST_FILTERS, rightsMonth: 9 };
    expect(matchesWatchlistFilters(entry({ benefit }), month)).toBe(true);
    expect(
      matchesWatchlistFilters(entry({ benefit }), { ...month, rightsMonth: 6 }),
    ).toBe(false);
    expect(
      matchesWatchlistFilters(
        entry({ benefit, item: { market: "US", sector: "Tech" } }),
        month,
      ),
    ).toBe(false);
  });

  it("filters by sector, target signal and alerts", () => {
    expect(
      matchesWatchlistFilters(entry(), { ...DEFAULT_WATCHLIST_FILTERS, sector: "銀行業" }),
    ).toBe(true);
    expect(
      matchesWatchlistFilters(entry(), { ...DEFAULT_WATCHLIST_FILTERS, sector: "電気機器" }),
    ).toBe(false);
    const signal = { ...DEFAULT_WATCHLIST_FILTERS, targetSignalOnly: true };
    expect(matchesWatchlistFilters(entry({ isNear: true }), signal)).toBe(true);
    expect(matchesWatchlistFilters(entry(), signal)).toBe(false);

    const alertsOnly = { ...DEFAULT_WATCHLIST_FILTERS, alertsOnly: true };
    expect(
      matchesWatchlistFilters(
        entry({ alerts: [{ kind: "above_ma25", label: "x", tone: "info" }] }),
        alertsOnly,
      ),
    ).toBe(false);
    expect(
      matchesWatchlistFilters(
        entry({ alerts: [{ kind: "near_52w_low", label: "x", tone: "buy" }] }),
        alertsOnly,
      ),
    ).toBe(true);
    expect(
      matchesWatchlistFilters(
        entry({ alerts: [{ kind: "near_52w_low", label: "x", tone: "buy" }] }),
        { ...DEFAULT_WATCHLIST_FILTERS, alertKind: "near_52w_low" },
      ),
    ).toBe(true);
  });
});

describe("filter helpers", () => {
  it("normalizes untrusted persisted values", () => {
    expect(normalizeFilters(null)).toEqual(DEFAULT_WATCHLIST_FILTERS);
    expect(
      normalizeFilters({ minYield: "x", rightsMonth: 13, alertKind: "bogus", yutaiOnly: true }),
    ).toEqual({ ...DEFAULT_WATCHLIST_FILTERS, yutaiOnly: true });
  });

  it("counts active filters and compares equality", () => {
    const f = { ...DEFAULT_WATCHLIST_FILTERS, minYield: 0.03, yutaiOnly: true };
    expect(countActiveFilters(f)).toBe(2);
    expect(filtersEqual(f, { ...f })).toBe(true);
    expect(filtersEqual(f, DEFAULT_WATCHLIST_FILTERS)).toBe(false);
  });

  it("collects unique sorted sectors", () => {
    expect(
      collectSectors([
        { market: "JP", sector: "銀行業" },
        { market: "JP", sector: "銀行業" },
        { market: "US", sector: "Technology" },
        { market: "US" },
      ]),
    ).toEqual(["Technology", "銀行業"]);
  });
});
