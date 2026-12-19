import { getDividendSymbolKey } from "./format";
import type {
  CalendarEventApiItem,
  DividendForecast,
  Holding,
  Market,
  ShareholderBenefit,
  SymbolEventOverride,
  WatchlistItem,
} from "./types";

export type CalendarEventKind = "EARNINGS" | "EX_DIVIDEND" | "YUTAI_RIGHTS";

export interface UpcomingCalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  daysUntil: number;
  kind: CalendarEventKind;
  symbolKey: string;
  symbol: string;
  name: string;
  market: Market;
  isHolding: boolean;
  isWatchlist: boolean;
  isEstimated: boolean;
  sourceLabel: string;
  detail?: string;
}

function toUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

function formatUtcIso(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Estimates Japanese equity 権利付き最終日 (2 business days before month-end, excluding Sat/Sun).
 */
export function estimateJpRightsLastDay(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)); // last calendar day of `month` (1..12)
  let businessBack = 0;
  const cursor = new Date(lastDay.getTime());

  // Walk backward to the last weekday (rights-vesting record date)
  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  // Then 2 business days before for 権利付き最終日 (T+2 settlement)
  while (businessBack < 2) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      businessBack += 1;
    }
  }
  return formatUtcIso(cursor.getTime());
}

/**
 * Finds the next date strictly >= `todayIso` matching one of `months` (1..12).
 */
function findNextMonthDate(
  months: number[],
  todayIso: string,
  maxDaysAhead: number,
  market: Market,
): string | null {
  const validMonths = Array.from(
    new Set(months.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12)),
  ).sort((a, b) => a - b);
  if (validMonths.length === 0) return null;

  const todayMs = toUtcMs(todayIso);
  const startYear = Number(todayIso.slice(0, 4));
  const candidates: string[] = [];

  for (const year of [startYear, startYear + 1]) {
    for (const month of validMonths) {
      const dateStr =
        market === "JP"
          ? estimateJpRightsLastDay(year, month)
          : formatUtcIso(Date.UTC(year, month - 1, 15));
      const diffDays = Math.round((toUtcMs(dateStr) - todayMs) / 86_400_000);
      if (diffDays >= 0 && diffDays <= maxDaysAhead) {
        candidates.push(dateStr);
      }
    }
  }
  candidates.sort((a, b) => a.localeCompare(b));
  return candidates[0] ?? null;
}

export function buildUpcomingCalendarEvents(params: {
  holdings: Holding[];
  watchlist: WatchlistItem[];
  dividendForecasts: Record<string, DividendForecast>;
  shareholderBenefits: Record<string, ShareholderBenefit>;
  symbolEvents: Record<string, SymbolEventOverride>;
  apiCalendarMap: Record<string, CalendarEventApiItem>;
  todayIso: string;
  maxDaysAhead?: number;
}): UpcomingCalendarEvent[] {
  const {
    holdings,
    watchlist,
    dividendForecasts,
    shareholderBenefits,
    symbolEvents,
    apiCalendarMap,
    todayIso,
    maxDaysAhead = 180,
  } = params;

  const todayMs = toUtcMs(todayIso);
  const symbols = new Map<
    string,
    {
      symbolKey: string;
      symbol: string;
      name: string;
      market: Market;
      isHolding: boolean;
      isWatchlist: boolean;
    }
  >();

  for (const h of holdings) {
    if (h.market === "FUND") continue;
    const key = getDividendSymbolKey(h);
    const existing = symbols.get(key);
    if (existing) {
      existing.isHolding = true;
    } else {
      symbols.set(key, {
        symbolKey: key,
        symbol: h.symbol,
        name: h.name,
        market: h.market,
        isHolding: true,
        isWatchlist: false,
      });
    }
  }

  for (const w of watchlist) {
    if (w.market === "FUND") continue;
    const key = getDividendSymbolKey(w);
    const existing = symbols.get(key);
    if (existing) {
      existing.isWatchlist = true;
    } else {
      symbols.set(key, {
        symbolKey: key,
        symbol: w.symbol,
        name: w.name,
        market: w.market,
        isHolding: false,
        isWatchlist: true,
      });
    }
  }

  const events: UpcomingCalendarEvent[] = [];

  const pushIfInRange = (
    date: string | undefined,
    event: Omit<UpcomingCalendarEvent, "date" | "daysUntil">,
  ) => {
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const daysUntil = Math.round((toUtcMs(date) - todayMs) / 86_400_000);
    if (daysUntil < 0 || daysUntil > maxDaysAhead) return;
    events.push({
      ...event,
      date,
      daysUntil,
    });
  };

  for (const sym of symbols.values()) {
    const manual = symbolEvents[sym.symbolKey];
    const apiItem = apiCalendarMap[sym.symbolKey];
    const forecast = dividendForecasts[sym.symbolKey];
    const benefit = shareholderBenefits[sym.symbolKey];

    // 1. Earnings Date (Manual > API)
    if (manual?.nextEarningsDate) {
      pushIfInRange(manual.nextEarningsDate, {
        id: `earn:${sym.symbolKey}:${manual.nextEarningsDate}`,
        kind: "EARNINGS",
        symbolKey: sym.symbolKey,
        symbol: sym.symbol,
        name: sym.name,
        market: sym.market,
        isHolding: sym.isHolding,
        isWatchlist: sym.isWatchlist,
        isEstimated: false,
        sourceLabel: "手動設定",
        detail: manual.memo,
      });
    } else if (apiItem?.nextEarningsDate) {
      pushIfInRange(apiItem.nextEarningsDate, {
        id: `earn:${sym.symbolKey}:${apiItem.nextEarningsDate}`,
        kind: "EARNINGS",
        symbolKey: sym.symbolKey,
        symbol: sym.symbol,
        name: sym.name,
        market: sym.market,
        isHolding: sym.isHolding,
        isWatchlist: sym.isWatchlist,
        isEstimated: false,
        sourceLabel: apiItem.sourceLabel ?? "自動取得",
      });
    }

    // 2. Ex-Dividend / Rights Last Day (Manual > API > Forecast cycle estimation)
    if (manual?.nextExDividendDate) {
      pushIfInRange(manual.nextExDividendDate, {
        id: `exdiv:${sym.symbolKey}:${manual.nextExDividendDate}`,
        kind: "EX_DIVIDEND",
        symbolKey: sym.symbolKey,
        symbol: sym.symbol,
        name: sym.name,
        market: sym.market,
        isHolding: sym.isHolding,
        isWatchlist: sym.isWatchlist,
        isEstimated: false,
        sourceLabel: "手動設定",
        detail: manual.memo,
      });
    } else if (apiItem?.nextExDividendDate) {
      pushIfInRange(apiItem.nextExDividendDate, {
        id: `exdiv:${sym.symbolKey}:${apiItem.nextExDividendDate}`,
        kind: "EX_DIVIDEND",
        symbolKey: sym.symbolKey,
        symbol: sym.symbol,
        name: sym.name,
        market: sym.market,
        isHolding: sym.isHolding,
        isWatchlist: sym.isWatchlist,
        isEstimated: true,
        sourceLabel: apiItem.sourceLabel ?? "自動推定",
      });
    } else if (
      forecast &&
      forecast.annualDividendPerShare > 0 &&
      forecast.paymentMonths.length > 0
    ) {
      // For JP stocks, typical payment month is ~3 months after rights-vesting month
      const exMonths =
        sym.market === "JP"
          ? forecast.paymentMonths.map((pm) => ((pm - 1 + 9) % 12) + 1)
          : forecast.paymentMonths;
      const estDate = findNextMonthDate(
        exMonths,
        todayIso,
        maxDaysAhead,
        sym.market,
      );
      if (estDate) {
        pushIfInRange(estDate, {
          id: `exdiv:${sym.symbolKey}:${estDate}`,
          kind: "EX_DIVIDEND",
          symbolKey: sym.symbolKey,
          symbol: sym.symbol,
          name: sym.name,
          market: sym.market,
          isHolding: sym.isHolding,
          isWatchlist: sym.isWatchlist,
          isEstimated: true,
          sourceLabel: sym.market === "JP" ? "支払月から逆算推定" : "配当予定から推定",
        });
      }
    }

    // 3. Shareholder Benefit (Yutai) Rights Day
    if (benefit && benefit.rightsMonths.length > 0) {
      const yutaiDate = findNextMonthDate(
        benefit.rightsMonths,
        todayIso,
        maxDaysAhead,
        sym.market,
      );
      if (yutaiDate) {
        pushIfInRange(yutaiDate, {
          id: `yutai:${sym.symbolKey}:${yutaiDate}`,
          kind: "YUTAI_RIGHTS",
          symbolKey: sym.symbolKey,
          symbol: sym.symbol,
          name: sym.name,
          market: sym.market,
          isHolding: sym.isHolding,
          isWatchlist: sym.isWatchlist,
          isEstimated: true,
          sourceLabel: "優待設定から推定",
          detail: benefit.description,
        });
      }
    }
  }

  return events.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.name.localeCompare(b.name, "ja");
  });
}
