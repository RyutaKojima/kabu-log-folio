import { describe, expect, it } from "vitest";
import {
  buildUpcomingCalendarEvents,
  estimateJpRightsLastDay,
} from "@/lib/events-calendar";
import { calculateTotalYieldStats } from "@/lib/format";
import type { Holding, WatchlistItem } from "@/lib/types";

describe("calculateTotalYieldStats", () => {
  it("computes dividend, benefit, and combined total yield on market and cost", () => {
    const res = calculateTotalYieldStats({
      marketValueJpy: 100000,
      costJpy: 80000,
      annualDividendNetJpy: 3000,
      annualBenefitJpy: 2000,
    });
    expect(res.dividendYieldOnMarket).toBeCloseTo(0.03);
    expect(res.benefitYieldOnMarket).toBeCloseTo(0.02);
    expect(res.totalAnnualIncomeJpy).toBe(5000);
    expect(res.totalYieldOnMarket).toBeCloseTo(0.05);
    expect(res.totalYieldOnCost).toBeCloseTo(0.0625);
  });

  it("handles zero marketValue/cost safely without NaN", () => {
    const res = calculateTotalYieldStats({
      marketValueJpy: 0,
      costJpy: 0,
      annualDividendNetJpy: 1000,
      annualBenefitJpy: 500,
    });
    expect(res.totalYieldOnMarket).toBe(0);
    expect(res.totalYieldOnCost).toBe(0);
    expect(res.totalAnnualIncomeJpy).toBe(1500);
  });
});

describe("events-calendar", () => {
  it("estimates JP rights last day (T+2 excluding weekends)", () => {
    // 2026-03-31 is Tuesday -> Mon 03-30 (1) -> Fri 03-27 (2)
    expect(estimateJpRightsLastDay(2026, 3)).toBe("2026-03-27");
    // 2026-05-31 is Sunday -> record date Fri 2026-05-29 -> Thu 05-28 (1) -> Wed 05-27 (2)
    expect(estimateJpRightsLastDay(2026, 5)).toBe("2026-05-27");
  });

  it("prioritizes manual > API > forecast/yutai estimation and filters to 180 days", () => {
    const holdings: Holding[] = [
      {
        id: "h1",
        symbol: "9432",
        name: "NTT",
        market: "JP",
        currency: "JPY",
        accountType: "NISA_GROWTH",
        quantity: 100,
        avgCost: 150,
        currentPrice: 160,
        sector: "通信",
        updatedAt: "2026-01-01",
      },
      {
        id: "h2",
        symbol: "AAPL",
        name: "Apple",
        market: "US",
        currency: "USD",
        accountType: "SPECIFIC",
        quantity: 10,
        avgCost: 200,
        currentPrice: 220,
        sector: "IT",
        updatedAt: "2026-01-01",
      },
    ];
    const watchlist: WatchlistItem[] = [
      {
        id: "w1",
        symbol: "8058",
        name: "三菱商事",
        market: "JP",
        currency: "JPY",
        addedAt: "2026-01-01",
        updatedAt: "2026-01-01",
      },
    ];

    const events = buildUpcomingCalendarEvents({
      holdings,
      watchlist,
      dividendForecasts: {
        "9432": {
          symbol: "9432",
          annualDividendPerShare: 5.2,
          currency: "JPY",
          paymentMonths: [6, 12],
          source: "manual",
          updatedAt: "2026-01-01",
        },
        AAPL: {
          symbol: "AAPL",
          annualDividendPerShare: 1.0,
          currency: "USD",
          paymentMonths: [2, 5, 8, 11],
          source: "manual",
          updatedAt: "2026-01-01",
        },
      },
      shareholderBenefits: {
        "9432": {
          symbolKey: "9432",
          annualValueJpy: 1500,
          rightsMonths: [3],
          description: "dポイント",
          updatedAt: "2026-01-01",
        },
      },
      symbolEvents: {
        "9432": {
          symbolKey: "9432",
          nextEarningsDate: "2026-02-10",
          nextExDividendDate: "2026-03-27",
          updatedAt: "2026-01-01",
        },
        "8058": {
          symbolKey: "8058",
          nextEarningsDate: "2026-12-20", // > 180 days from 2026-01-05 -> filtered out
          updatedAt: "2026-01-01",
        },
      },
      apiCalendarMap: {
        "9432": {
          symbolKey: "9432",
          symbol: "9432",
          market: "JP",
          status: "ok",
          nextEarningsDate: "2026-02-12", // overridden by manual 2026-02-10
          nextExDividendDate: "2026-03-30", // overridden by manual 2026-03-27
          sourceLabel: "Yahoo自動取得",
        },
        AAPL: {
          symbolKey: "AAPL",
          symbol: "AAPL",
          market: "US",
          status: "ok",
          nextEarningsDate: "2026-01-30",
          nextExDividendDate: "2026-02-09", // overrides forecast estimation
          sourceLabel: "Yahoo自動取得",
        },
      },
      todayIso: "2026-01-05",
      maxDaysAhead: 180,
    });

    // 9432 manual overrides API
    const nttEarn = events.find(
      (e) => e.symbolKey === "9432" && e.kind === "EARNINGS",
    );
    expect(nttEarn?.date).toBe("2026-02-10");
    expect(nttEarn?.sourceLabel).toBe("手動設定");

    const nttExDiv = events.find(
      (e) => e.symbolKey === "9432" && e.kind === "EX_DIVIDEND",
    );
    expect(nttExDiv?.date).toBe("2026-03-27");
    expect(nttExDiv?.isEstimated).toBe(false);

    // 9432 yutai rights estimated from month [3]
    const nttYutai = events.find(
      (e) => e.symbolKey === "9432" && e.kind === "YUTAI_RIGHTS",
    );
    expect(nttYutai?.date).toBe("2026-03-27");
    expect(nttYutai?.isEstimated).toBe(true);

    // AAPL uses API dates over forecast estimation
    const aaplExDiv = events.find(
      (e) => e.symbolKey === "AAPL" && e.kind === "EX_DIVIDEND",
    );
    expect(aaplExDiv?.date).toBe("2026-02-09");
    expect(aaplExDiv?.sourceLabel).toBe("Yahoo自動取得");

    // 8058 beyond 180 days is excluded
    expect(events.some((e) => e.symbolKey === "8058")).toBe(false);

    // Sorted ascending by date
    for (let i = 1; i < events.length; i += 1) {
      expect(events[i].date >= events[i - 1].date).toBe(true);
    }
  });
});
