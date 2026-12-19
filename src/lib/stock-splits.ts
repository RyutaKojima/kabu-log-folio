import type { StockSplitEvent, Trade } from "./types";

function toUtcDays(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(y || 2026, (m || 1) - 1, d || 1) / 86_400_000);
}

/**
 * Formats a split ratio as a human-readable Japanese label.
 * e.g. 5 -> "1→5分割", 0.2 -> "5→1併合"
 */
export function formatSplitRatioLabel(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return "分割";
  if (ratio >= 1) {
    const clean = Number.isInteger(ratio) ? String(ratio) : ratio.toFixed(2);
    return `1→${clean}分割`;
  }
  const inv = 1 / ratio;
  const cleanInv =
    Math.abs(inv - Math.round(inv)) < 0.01 ? String(Math.round(inv)) : inv.toFixed(2);
  return `${cleanInv}→1併合`;
}

/**
 * Merges auto-detected splits (e.g. from Yahoo Finance) with manually entered splits.
 * When dates are within ±3 days, manual entries take precedence.
 */
export function mergeSplitEvents(
  autoSplits: StockSplitEvent[] = [],
  manualSplits: StockSplitEvent[] = [],
): StockSplitEvent[] {
  const validManual = manualSplits.filter(
    (s) =>
      Boolean(s.date) &&
      Number.isFinite(s.ratio) &&
      s.ratio > 0 &&
      Math.abs(s.ratio - 1) > 0.001,
  );
  const validAuto = autoSplits.filter(
    (s) =>
      Boolean(s.date) &&
      Number.isFinite(s.ratio) &&
      s.ratio > 0 &&
      Math.abs(s.ratio - 1) > 0.001,
  );

  const manualDays = validManual.map((s) => toUtcDays(s.date));
  const nonOverlappingAuto = validAuto.filter((a) => {
    const aDay = toUtcDays(a.date);
    return !manualDays.some((mDay) => Math.abs(mDay - aDay) <= 3);
  });

  return [...validManual, ...nonOverlappingAuto].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

/**
 * Computes the cumulative split factor applied to prices/quantities recorded on `tradeDateIso`.
 * Only splits occurring strictly after `tradeDateIso` are multiplied in.
 */
export function getCumulativeSplitFactor(
  tradeDateIso: string,
  splits: StockSplitEvent[],
): { factor: number; appliedSplits: StockSplitEvent[] } {
  const tradeDay = tradeDateIso.slice(0, 10);
  if (!tradeDay || splits.length === 0) {
    return { factor: 1, appliedSplits: [] };
  }

  let factor = 1;
  const appliedSplits: StockSplitEvent[] = [];
  for (const s of splits) {
    if (s.date.slice(0, 10) > tradeDay && Number.isFinite(s.ratio) && s.ratio > 0) {
      factor *= s.ratio;
      appliedSplits.push(s);
    }
  }
  return { factor, appliedSplits };
}

export interface SplitAdjustedTrade {
  adjustedPrice: number;
  adjustedQuantity: number;
  factor: number;
  appliedSplits: StockSplitEvent[];
}

export function adjustTradeForSplits(
  trade: Pick<Trade, "tradeDate" | "price" | "quantity" | "currency">,
  splits: StockSplitEvent[],
): SplitAdjustedTrade {
  const { factor, appliedSplits } = getCumulativeSplitFactor(
    trade.tradeDate,
    splits,
  );
  if (Math.abs(factor - 1) <= 0.001) {
    return {
      adjustedPrice: trade.price,
      adjustedQuantity: trade.quantity,
      factor: 1,
      appliedSplits: [],
    };
  }
  const priceDecimals = trade.currency === "USD" ? 2 : 1;
  return {
    adjustedPrice: Number((trade.price / factor).toFixed(priceDecimals)),
    adjustedQuantity: Number((trade.quantity * factor).toFixed(4)),
    factor,
    appliedSplits,
  };
}
