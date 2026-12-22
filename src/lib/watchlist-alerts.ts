import type { PricePoint, WatchlistItem } from "./types";

export type WatchlistAlertKind =
  | "target_reached"
  | "target_near"
  | "day_drop"
  | "day_surge"
  | "near_52w_low"
  | "near_52w_high"
  | "ma25_break_down"
  | "ma25_break_up"
  | "below_ma25"
  | "above_ma25";

export type WatchlistAlertTone = "buy" | "warn" | "info";

export interface WatchlistAlert {
  kind: WatchlistAlertKind;
  label: string;
  tone: WatchlistAlertTone;
}

/** Technical snapshot derived from daily price history (cached client-side). */
export interface WatchlistTechSnapshot {
  high52w: number;
  low52w: number;
  ma25: number | null;
  ma75: number | null;
  /** True if the last close crossed the 25-day MA from above/below on the latest bar. */
  ma25Cross: "down" | "up" | null;
  asOf: string; // YYYY-MM-DD of latest bar
  fetchedAt: string; // ISO timestamp
}

export const DAY_MOVE_THRESHOLD = 0.05; // ±5%
export const NEAR_EXTREME_THRESHOLD = 0.03; // within 3% of 52w high/low
export const TECH_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

function average(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function computeTechSnapshot(
  points: PricePoint[],
  fetchedAt: string = new Date().toISOString(),
): WatchlistTechSnapshot | null {
  const closes = points
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (closes.length < 20) return null;

  const last = closes[closes.length - 1];
  const lastDate = new Date(`${last.date}T00:00:00Z`).getTime();
  const windowStart = lastDate - 365 * 86400 * 1000;
  const window52w = closes.filter(
    (p) => new Date(`${p.date}T00:00:00Z`).getTime() >= windowStart,
  );

  const highs = window52w.map((p) => p.high ?? p.close);
  const lows = window52w.map((p) => p.low ?? p.close);

  const closeValues = closes.map((p) => p.close);
  const maAt = (endExclusive: number, n: number): number | null =>
    endExclusive >= n
      ? average(closeValues.slice(endExclusive - n, endExclusive))
      : null;

  const total = closeValues.length;
  const ma25 = maAt(total, 25);
  const ma25Prev = maAt(total - 1, 25);
  const ma75 = maAt(total, 75);

  let ma25Cross: WatchlistTechSnapshot["ma25Cross"] = null;
  if (ma25 !== null && ma25Prev !== null && total >= 2) {
    const prevClose = closeValues[total - 2];
    const lastClose = closeValues[total - 1];
    if (prevClose >= ma25Prev && lastClose < ma25) ma25Cross = "down";
    else if (prevClose <= ma25Prev && lastClose > ma25) ma25Cross = "up";
  }

  return {
    high52w: Math.max(...highs),
    low52w: Math.min(...lows),
    ma25,
    ma75,
    ma25Cross,
    asOf: last.date,
    fetchedAt,
  };
}

export function isTechSnapshotStale(
  snapshot: WatchlistTechSnapshot | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!snapshot) return true;
  const t = Date.parse(snapshot.fetchedAt);
  return !Number.isFinite(t) || nowMs - t > TECH_CACHE_TTL_MS;
}

export function getTechCacheKey(item: Pick<WatchlistItem, "market" | "symbol">): string {
  return `${item.market}|${item.symbol.trim().toUpperCase()}`;
}

export function computeWatchlistAlerts(
  item: Pick<
    WatchlistItem,
    "currentPrice" | "prevClose" | "targetBuyPrice"
  >,
  tech?: WatchlistTechSnapshot | null,
): WatchlistAlert[] {
  const alerts: WatchlistAlert[] = [];
  const cur =
    typeof item.currentPrice === "number" && item.currentPrice > 0
      ? item.currentPrice
      : null;
  const prev =
    typeof item.prevClose === "number" && item.prevClose > 0
      ? item.prevClose
      : null;
  const target =
    typeof item.targetBuyPrice === "number" && item.targetBuyPrice > 0
      ? item.targetBuyPrice
      : null;
  if (cur === null) return alerts;

  if (target !== null) {
    const gap = (cur - target) / target;
    if (gap <= 0) {
      alerts.push({ kind: "target_reached", label: "目標買値到達", tone: "buy" });
    } else if (gap <= 0.05) {
      alerts.push({ kind: "target_near", label: "目標買値に接近", tone: "buy" });
    }
  }

  if (prev !== null) {
    const day = (cur - prev) / prev;
    if (day <= -DAY_MOVE_THRESHOLD) {
      alerts.push({ kind: "day_drop", label: "急落（前日比-5%以下）", tone: "warn" });
    } else if (day >= DAY_MOVE_THRESHOLD) {
      alerts.push({ kind: "day_surge", label: "急騰（前日比+5%以上）", tone: "info" });
    }
  }

  if (tech) {
    if (tech.low52w > 0 && cur <= tech.low52w * (1 + NEAR_EXTREME_THRESHOLD)) {
      alerts.push({ kind: "near_52w_low", label: "52週安値圏", tone: "buy" });
    }
    if (tech.high52w > 0 && cur >= tech.high52w * (1 - NEAR_EXTREME_THRESHOLD)) {
      alerts.push({ kind: "near_52w_high", label: "52週高値圏", tone: "info" });
    }
    if (tech.ma25Cross === "down") {
      alerts.push({ kind: "ma25_break_down", label: "25日線を割り込み", tone: "warn" });
    } else if (tech.ma25Cross === "up") {
      alerts.push({ kind: "ma25_break_up", label: "25日線を上抜け", tone: "info" });
    } else if (tech.ma25 !== null) {
      if (cur < tech.ma25) {
        alerts.push({ kind: "below_ma25", label: "25日線の下", tone: "info" });
      } else {
        alerts.push({ kind: "above_ma25", label: "25日線の上", tone: "info" });
      }
    }
  }

  return alerts;
}

/** Alerts worth surfacing as notification badges (excludes neutral MA position hints). */
export function isActionableAlert(alert: WatchlistAlert): boolean {
  return alert.kind !== "below_ma25" && alert.kind !== "above_ma25";
}
