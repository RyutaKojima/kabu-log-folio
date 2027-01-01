import { NextResponse, type NextRequest } from "next/server";
import {
  asTrimmedString,
  guardApiRequest,
  isPlainObject,
  parseJsonObjectBody,
  readResponseJsonWithLimit,
  safeUpstreamFetch,
  toValidatedYahooTicker,
} from "@/lib/api-security";
import type {
  CalendarEventApiItem,
  CalendarEventsApiResponse,
  Market,
} from "@/lib/types";

const UA =
  "Mozilla/5.0 (compatible; KabuLogFolio/1.0; +https://github.com/RyutaKojima/kabu-log-folio)";
const MAX_UPSTREAM_JSON_BYTES = 1024 * 1024;
const MAX_RAW_ITEMS = 120;

function formatUtcDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function inferNextExDividendFromHistory(
  divTimestampsSec: number[],
  todayIso: string,
): string | null {
  if (divTimestampsSec.length === 0) return null;
  const sortedDates = Array.from(
    new Set(divTimestampsSec.map((s) => formatUtcDate(s))),
  ).sort((a, b) => a.localeCompare(b));

  const latestDate = sortedDates[sortedDates.length - 1];
  if (latestDate >= todayIso) return latestDate;

  let cycleDays = 365;
  if (sortedDates.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < sortedDates.length; i += 1) {
      const prevMs = Date.parse(`${sortedDates[i - 1]}T00:00:00Z`);
      const curMs = Date.parse(`${sortedDates[i]}T00:00:00Z`);
      const diff = Math.round((curMs - prevMs) / 86_400_000);
      if (diff >= 20 && diff <= 400) gaps.push(diff);
    }
    if (gaps.length > 0) {
      // Snap average/median recent gap to standard payout cycles
      const recent = gaps.slice(-4);
      const avg = recent.reduce((sum, g) => sum + g, 0) / recent.length;
      if (avg < 45) cycleDays = 30;
      else if (avg < 120) cycleDays = 91;
      else if (avg < 240) cycleDays = 182;
      else cycleDays = 365;
    }
  }

  let nextDate = addDaysIso(latestDate, cycleDays);
  let guard = 0;
  while (nextDate < todayIso && guard < 24) {
    nextDate = addDaysIso(nextDate, cycleDays);
    guard += 1;
  }
  return nextDate >= todayIso ? nextDate : null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  try {
    const res = await safeUpstreamFetch(url, {
      timeoutMs,
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
      },
      revalidate: 1800,
    });
    if (!res.ok) return null;
    return await readResponseJsonWithLimit<T>(res, MAX_UPSTREAM_JSON_BYTES);
  } catch {
    return null;
  }
}

interface ChartDivJson {
  chart?: {
    result?: Array<{
      events?: {
        dividends?: Record<string, { date?: number; amount?: number }>;
      };
    }>;
  };
}

interface QuoteSummaryCalendarJson {
  quoteSummary?: {
    result?: Array<{
      calendarEvents?: {
        exDividendDate?: { raw?: number };
        earnings?: {
          earningsDate?: Array<{ raw?: number }>;
        };
      };
    }>;
  };
}

async function fetchSingleCalendarEvent(
  item: { symbolKey: string; symbol: string; market: Market },
  todayIso: string,
): Promise<CalendarEventApiItem> {
  const yahooTicker = toValidatedYahooTicker(item.symbol, item.market);
  if (!yahooTicker) {
    return {
      symbolKey: item.symbolKey,
      symbol: item.symbol,
      market: item.market,
      status: "not_found",
    };
  }

  const [chartJson, summaryJson] = await Promise.all([
    fetchJsonWithTimeout<ChartDivJson>(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
        yahooTicker,
      )}?range=2y&interval=1mo&events=div`,
      5500,
    ),
    fetchJsonWithTimeout<QuoteSummaryCalendarJson>(
      `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
        yahooTicker,
      )}?modules=calendarEvents`,
      5500,
    ),
  ]);

  let nextEarningsDate: string | undefined;
  let nextExDividendDate: string | undefined;
  let sourceLabel: string | undefined;

  const cal = summaryJson?.quoteSummary?.result?.[0]?.calendarEvents;
  const rawEarn = cal?.earnings?.earningsDate?.[0]?.raw;
  if (typeof rawEarn === "number" && Number.isFinite(rawEarn) && rawEarn > 0) {
    const d = formatUtcDate(rawEarn);
    if (d >= todayIso) {
      nextEarningsDate = d;
      sourceLabel = "Yahoo自動取得";
    }
  }
  const rawExDiv = cal?.exDividendDate?.raw;
  if (typeof rawExDiv === "number" && Number.isFinite(rawExDiv) && rawExDiv > 0) {
    const d = formatUtcDate(rawExDiv);
    if (d >= todayIso) {
      nextExDividendDate = d;
      sourceLabel = "Yahoo自動取得";
    }
  }

  if (!nextExDividendDate) {
    const divs = chartJson?.chart?.result?.[0]?.events?.dividends;
    if (divs && typeof divs === "object") {
      const timestamps = Object.values(divs)
        .map((v) => v?.date)
        .filter((t): t is number => typeof t === "number" && Number.isFinite(t));
      const inferred = inferNextExDividendFromHistory(timestamps, todayIso);
      if (inferred) {
        nextExDividendDate = inferred;
        sourceLabel = sourceLabel ?? "配当実績サイクルから推定";
      }
    }
  }

  if (!nextEarningsDate && !nextExDividendDate) {
    return {
      symbolKey: item.symbolKey,
      symbol: item.symbol,
      market: item.market,
      status: chartJson ? "not_found" : "error",
    };
  }

  return {
    symbolKey: item.symbolKey,
    symbol: item.symbol,
    market: item.market,
    status: "ok",
    nextEarningsDate,
    nextExDividendDate,
    sourceLabel,
  };
}

export async function POST(request: NextRequest) {
  const guardResponse = guardApiRequest(request, {
    routeKey: "calendar-events:post",
    maxRequests: 20,
    requireJsonContentType: true,
  });
  if (guardResponse) return guardResponse;

  const parsedBody = await parseJsonObjectBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;

  const rawItems = Array.isArray(body.items)
    ? body.items.slice(0, MAX_RAW_ITEMS)
    : [];
  const targets: Array<{ symbolKey: string; symbol: string; market: Market }> =
    [];
  const seen = new Set<string>();

  for (const raw of rawItems) {
    if (!isPlainObject(raw)) continue;
    const symbolKey = asTrimmedString(raw.symbolKey, 200);
    const symbol = asTrimmedString(raw.symbol, 32).toUpperCase();
    const mRaw = asTrimmedString(raw.market, 16).toUpperCase() || "JP";
    const market: Market = mRaw === "US" || mRaw === "FUND" ? mRaw : "JP";
    if (!symbolKey || !symbol || market === "FUND" || seen.has(symbolKey)) {
      continue;
    }
    if (!toValidatedYahooTicker(symbol, market)) {
      continue;
    }
    seen.add(symbolKey);
    targets.push({ symbolKey, symbol, market });
    if (targets.length >= 50) break;
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const results: CalendarEventApiItem[] = new Array(targets.length);
  let cursor = 0;
  const workerCount = Math.min(3, Math.max(1, targets.length));

  if (targets.length > 0) {
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < targets.length) {
          const idx = cursor;
          cursor += 1;
          results[idx] = await fetchSingleCalendarEvent(targets[idx], todayIso);
        }
      }),
    );
  }

  const payload: CalendarEventsApiResponse = {
    results,
    fetchedAt: new Date().toISOString(),
  };

  return NextResponse.json(payload, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
