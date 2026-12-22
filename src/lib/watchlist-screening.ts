import type { Market, ShareholderBenefit, WatchlistItem } from "./types";
import {
  isActionableAlert,
  type WatchlistAlert,
  type WatchlistAlertKind,
} from "./watchlist-alerts";

export interface WatchlistFilters {
  minYield: number | null; // Ratio (0.04 = 4%); null = no minimum
  yutaiOnly: boolean;
  rightsMonth: number | null; // 1..12 (shareholder benefit rights month); null = any
  sector: string | null;
  alertsOnly: boolean;
  alertKind: WatchlistAlertKind | null;
  targetSignalOnly: boolean; // reached or near target buy price
}

export const DEFAULT_WATCHLIST_FILTERS: WatchlistFilters = {
  minYield: null,
  yutaiOnly: false,
  rightsMonth: null,
  sector: null,
  alertsOnly: false,
  alertKind: null,
  targetSignalOnly: false,
};

export interface ScreenableEntry {
  item: Pick<WatchlistItem, "market" | "sector">;
  benefit?: Pick<ShareholderBenefit, "rightsMonths" | "annualValueJpy">;
  yieldValue: number | null; // Yield metric currently shown (dividend or total)
  isReached: boolean;
  isNear: boolean;
  alerts: WatchlistAlert[];
}

export function hasActiveFilters(filters: WatchlistFilters): boolean {
  return (
    filters.minYield !== null ||
    filters.yutaiOnly ||
    filters.rightsMonth !== null ||
    filters.sector !== null ||
    filters.alertsOnly ||
    filters.alertKind !== null ||
    filters.targetSignalOnly
  );
}

export function countActiveFilters(filters: WatchlistFilters): number {
  return [
    filters.minYield !== null,
    filters.yutaiOnly,
    filters.rightsMonth !== null,
    filters.sector !== null,
    filters.alertsOnly,
    filters.alertKind !== null,
    filters.targetSignalOnly,
  ].filter(Boolean).length;
}

export function matchesWatchlistFilters(
  entry: ScreenableEntry,
  filters: WatchlistFilters,
): boolean {
  if (filters.minYield !== null) {
    if (entry.yieldValue === null || entry.yieldValue < filters.minYield) {
      return false;
    }
  }
  const hasBenefit =
    entry.item.market === "JP" &&
    !!entry.benefit &&
    entry.benefit.annualValueJpy > 0;
  if (filters.yutaiOnly && !hasBenefit) return false;
  if (filters.rightsMonth !== null) {
    if (
      entry.item.market !== "JP" ||
      !entry.benefit ||
      !entry.benefit.rightsMonths.includes(filters.rightsMonth)
    ) {
      return false;
    }
  }
  if (filters.sector !== null && (entry.item.sector ?? "") !== filters.sector) {
    return false;
  }
  if (filters.targetSignalOnly && !entry.isReached && !entry.isNear) {
    return false;
  }
  if (filters.alertsOnly && !entry.alerts.some(isActionableAlert)) {
    return false;
  }
  if (
    filters.alertKind !== null &&
    !entry.alerts.some((a) => a.kind === filters.alertKind)
  ) {
    return false;
  }
  return true;
}

export interface WatchlistFilterPreset {
  id: string;
  name: string;
  filters: WatchlistFilters;
  builtin?: boolean;
}

export const BUILTIN_WATCHLIST_PRESETS: WatchlistFilterPreset[] = [
  {
    id: "builtin-high-yield",
    name: "高配当（4%以上）",
    builtin: true,
    filters: { ...DEFAULT_WATCHLIST_FILTERS, minYield: 0.04 },
  },
  {
    id: "builtin-yutai",
    name: "優待あり",
    builtin: true,
    filters: { ...DEFAULT_WATCHLIST_FILTERS, yutaiOnly: true },
  },
  {
    id: "builtin-value",
    name: "割安（目標到達・接近）",
    builtin: true,
    filters: { ...DEFAULT_WATCHLIST_FILTERS, targetSignalOnly: true },
  },
  {
    id: "builtin-dip",
    name: "押し目（52週安値圏）",
    builtin: true,
    filters: { ...DEFAULT_WATCHLIST_FILTERS, alertKind: "near_52w_low" },
  },
];

export function normalizeFilters(raw: unknown): WatchlistFilters {
  const base = { ...DEFAULT_WATCHLIST_FILTERS };
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  const bool = (v: unknown) => v === true;
  const kinds: WatchlistAlertKind[] = [
    "target_reached",
    "target_near",
    "day_drop",
    "day_surge",
    "near_52w_low",
    "near_52w_high",
    "ma25_break_down",
    "ma25_break_up",
    "below_ma25",
    "above_ma25",
  ];
  const month = num(r.rightsMonth);
  return {
    minYield: num(r.minYield),
    yutaiOnly: bool(r.yutaiOnly),
    rightsMonth: month !== null && month >= 1 && month <= 12 ? month : null,
    sector: typeof r.sector === "string" && r.sector ? r.sector : null,
    alertsOnly: bool(r.alertsOnly),
    alertKind: kinds.includes(r.alertKind as WatchlistAlertKind)
      ? (r.alertKind as WatchlistAlertKind)
      : null,
    targetSignalOnly: bool(r.targetSignalOnly),
  };
}

export function filtersEqual(a: WatchlistFilters, b: WatchlistFilters): boolean {
  return JSON.stringify(normalizeFilters(a)) === JSON.stringify(normalizeFilters(b));
}

export function collectSectors(
  items: Array<{ sector?: string; market: Market }>,
): string[] {
  return Array.from(
    new Set(items.map((i) => i.sector?.trim()).filter((s): s is string => !!s)),
  ).sort((a, b) => a.localeCompare(b, "ja"));
}
