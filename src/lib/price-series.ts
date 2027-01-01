import type {
  Currency,
  Market,
  PriceHistoryRange,
  PriceHistoryResponse,
  PricePoint,
  Trade,
} from "./types";

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createPrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function getRangeStartDate(
  endDateIso: string,
  range: PriceHistoryRange,
  earliestTradeIso?: string,
): string {
  const end = parseIsoDate(endDateIso);
  if (range === "all" && earliestTradeIso) {
    const earliest = parseIsoDate(earliestTradeIso);
    const padded = addDays(earliest, -30);
    const oneYearAgo = addDays(end, -365);
    return formatIsoDate(padded < oneYearAgo ? padded : oneYearAgo);
  }
  const daysBack =
    range === "3m"
      ? 92
      : range === "6m"
        ? 183
        : range === "1y"
          ? 365
          : range === "3y"
            ? 365 * 3
            : 365 * 5;
  return formatIsoDate(addDays(end, -daysBack));
}

export type PriceHistoryLookback = "5y" | "10y" | "max";

export function computeCoarsePriceLookback(
  earliestTradeDate: string | undefined,
  nowMs = Date.now(),
): PriceHistoryLookback {
  const trimmed = earliestTradeDate?.trim() ?? "";
  if (!trimmed || !/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return "max";
  }
  const earliest = parseIsoDate(trimmed);
  const diffYears = (nowMs - earliest.getTime()) / (365.25 * 86_400_000);
  if (!Number.isFinite(diffYears) || diffYears < 0) {
    return "5y";
  }
  if (diffYears <= 5) return "5y";
  if (diffYears <= 10) return "10y";
  return "max";
}

export function filterPointsByRange(
  points: PricePoint[],
  range: PriceHistoryRange,
  earliestTradeIso?: string,
): PricePoint[] {
  if (points.length === 0) return [];
  const endIso = points[points.length - 1].date;
  const startIso = getRangeStartDate(endIso, range, earliestTradeIso);
  const filtered = points.filter((p) => p.date >= startIso);
  return filtered.length >= 2 ? filtered : points;
}

/**
 * Generates a deterministic price series anchored to actual trade execution prices
 * and the current holding price. Used in sample mode or when external market data
 * is unavailable (e.g., mutual funds or offline fallback).
 */
export function buildAnchoredPriceSeries(params: {
  symbol: string;
  market: Market;
  currency: Currency;
  currentPrice: number;
  updatedAt?: string;
  trades: Trade[];
  range: PriceHistoryRange;
  mode: "simulated" | "trades_only";
  note?: string;
}): PriceHistoryResponse {
  const {
    symbol,
    market,
    currency,
    currentPrice,
    updatedAt,
    trades,
    range,
    mode,
    note,
  } = params;

  const sortedTrades = [...trades]
    .filter((t) => Number.isFinite(t.price) && t.price > 0 && t.tradeDate)
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

  const latestTradeDate =
    sortedTrades.length > 0
      ? sortedTrades[sortedTrades.length - 1].tradeDate
      : undefined;
  const endIso =
    updatedAt && (!latestTradeDate || updatedAt >= latestTradeDate)
      ? updatedAt.slice(0, 10)
      : latestTradeDate || "2026-12-11";

  const earliestTradeIso = sortedTrades[0]?.tradeDate;
  const startIso = getRangeStartDate(endIso, range, earliestTradeIso);

  const anchorPrice =
    currentPrice > 0
      ? currentPrice
      : sortedTrades.length > 0
        ? sortedTrades[sortedTrades.length - 1].price
        : 100;

  // Build anchor map (date -> price)
  const anchorMap = new Map<string, number>();
  for (const t of sortedTrades) {
    if (t.tradeDate >= startIso && t.tradeDate <= endIso) {
      anchorMap.set(t.tradeDate, t.price);
    }
  }
  anchorMap.set(endIso, anchorPrice);

  // If trades_only mode and we have very few points, linearly interpolate only between real observations
  if (mode === "trades_only") {
    const rawAnchors: PricePoint[] = Array.from(anchorMap.entries())
      .map(([date, close]) => ({ date, close }))
      .sort((a, b) => a.date.localeCompare(b.date));

    if (rawAnchors.length === 1) {
      rawAnchors.unshift({
        date: startIso,
        close: rawAnchors[0].close,
      });
    }

    return {
      symbol,
      market,
      currency,
      range,
      source: "trades_only",
      sourceLabel: "売買単価・現在値ベース",
      points: rawAnchors,
      note:
        note ??
        "外部市場データを取得できない銘柄のため、登録済みの売買単価と現在値を結んで表示しています。",
    };
  }

  // Deterministic Brownian-bridge style series passing through all trade anchors and currentPrice
  const rand = createPrng(hashString(`${symbol}|${market}|v1`));
  const startDate = parseIsoDate(startIso);
  const endDate = parseIsoDate(endIso);
  const totalDays = Math.max(
    1,
    Math.round((endDate.getTime() - startDate.getTime()) / 86400000),
  );
  const stepDays = totalDays > 600 ? 7 : totalDays > 260 ? 3 : 2;

  // Add synthetic start anchor if missing
  if (!anchorMap.has(startIso)) {
    const firstKnown =
      Array.from(anchorMap.entries()).sort((a, b) =>
        a[0].localeCompare(b[0]),
      )[0]?.[1] ?? anchorPrice;
    const drift = (rand() - 0.56) * 0.22; // Slight upward bias over time
    anchorMap.set(startIso, Math.max(1, firstKnown * (1 + drift)));
  }

  const anchors = Array.from(anchorMap.entries())
    .map(([date, price]) => ({
      date,
      ts: parseIsoDate(date).getTime(),
      price,
    }))
    .sort((a, b) => a.ts - b.ts);

  // Generate trading-like calendar dates including all exact anchor dates
  const dateSet = new Set<string>();
  for (let d = new Date(startDate.getTime()); d <= endDate; d = addDays(d, stepDays)) {
    const day = d.getUTCDay();
    if (day === 0 || day === 6) continue;
    dateSet.add(formatIsoDate(d));
  }
  for (const a of anchors) {
    dateSet.add(a.date);
  }
  const orderedDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));

  const volatility = market === "FUND" ? 0.008 : 0.017;
  const decimals = currency === "USD" ? 2 : anchorPrice < 500 ? 1 : 0;
  const points: PricePoint[] = [];

  for (let segIdx = 0; segIdx < anchors.length - 1; segIdx += 1) {
    const left = anchors[segIdx];
    const right = anchors[segIdx + 1];
    const segDates = orderedDates.filter(
      (d) =>
        d >= left.date &&
        (segIdx === anchors.length - 2 ? d <= right.date : d < right.date),
    );
    const span = Math.max(1, right.ts - left.ts);

    // Build random bridge offsets that are 0 at both endpoints
    const rawWalk: number[] = [0];
    for (let i = 1; i < segDates.length; i += 1) {
      const gaussian = (rand() + rand() + rand() - 1.5) * 1.15;
      rawWalk.push(rawWalk[i - 1] + gaussian * volatility);
    }
    const endWalk = rawWalk[rawWalk.length - 1] || 0;

    segDates.forEach((date, i) => {
      const ts = parseIsoDate(date).getTime();
      const frac = Math.min(1, Math.max(0, (ts - left.ts) / span));
      const linear = left.price + (right.price - left.price) * frac;
      const bridgeOffset =
        date === left.date || date === right.date
          ? 0
          : (rawWalk[i] - frac * endWalk) * linear;
      const value = Math.max(0.01, linear + bridgeOffset);
      const close = Number(value.toFixed(decimals));
      const prevClose = points.length > 0 ? points[points.length - 1].close : close;
      const openVal =
        market === "FUND"
          ? close
          : Number(
              Math.max(
                0.01,
                prevClose * (1 + (rand() - 0.5) * volatility * 0.4),
              ).toFixed(decimals),
            );
      const bodyHigh = Math.max(openVal, close);
      const bodyLow = Math.min(openVal, close);
      const wickUp = market === "FUND" ? 0 : bodyHigh * rand() * volatility * 0.65;
      const wickDown = market === "FUND" ? 0 : bodyLow * rand() * volatility * 0.65;
      const high = Number((bodyHigh + wickUp).toFixed(decimals));
      const low = Number(Math.max(0.01, bodyLow - wickDown).toFixed(decimals));
      const baseVol = market === "US" ? 18000000 : 4500000;
      const moveBoost =
        prevClose > 0 ? 1 + Math.min(2.5, Math.abs(close - prevClose) / prevClose * 28) : 1;
      const volume =
        market === "FUND"
          ? undefined
          : Math.round(baseVol * (0.55 + rand() * 0.9) * moveBoost);

      points.push({
        date,
        close,
        open: market === "FUND" ? undefined : openVal,
        high: market === "FUND" ? undefined : high,
        low: market === "FUND" ? undefined : low,
        volume,
      });
    });
  }

  if (points.length === 0) {
    points.push({ date: endIso, close: anchorPrice });
  }

  return {
    symbol,
    market,
    currency,
    range,
    source: "simulated",
    sourceLabel: "サンプル価格推移（売買単価連動）",
    points,
    note:
      note ??
      "サンプルデータ表示中は約定単価・現在値に連動した参考推移を表示しています。「市場データを取得」で実株価を取得できます。",
  };
}
