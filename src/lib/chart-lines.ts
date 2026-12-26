export type PriceReferenceLineKind =
  | "avgCost"
  | "target"
  | "stop"
  | "targetBuy";

export interface PriceReferenceLine {
  id: PriceReferenceLineKind;
  kind: PriceReferenceLineKind;
  price: number;
  prefix: string;
  stroke: string;
  strokeDasharray: string;
  pillBg: string;
  pillBorder: string;
  pillInk: string;
}

export interface BuildPriceReferenceLinesParams {
  avgCost?: number;
  targetPrice?: number;
  stopPrice?: number;
  targetBuyPrice?: number;
  showAvgCost: boolean;
  showPriceLines: boolean;
}

function isValidPrice(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Builds the list of horizontal price reference lines to overlay on StockPriceChart.
 * Filters out undefined, NaN, infinite, or non-positive values.
 */
export function buildPriceReferenceLines(
  params: BuildPriceReferenceLinesParams,
): PriceReferenceLine[] {
  const lines: PriceReferenceLine[] = [];

  if (params.showAvgCost && isValidPrice(params.avgCost)) {
    lines.push({
      id: "avgCost",
      kind: "avgCost",
      price: params.avgCost,
      prefix: "取得",
      stroke: "#6366f1",
      strokeDasharray: "5 4",
      pillBg: "var(--chart-cost-bg)",
      pillBorder: "var(--chart-cost-border)",
      pillInk: "var(--chart-cost-ink)",
    });
  }

  if (params.showPriceLines) {
    if (isValidPrice(params.targetPrice)) {
      lines.push({
        id: "target",
        kind: "target",
        price: params.targetPrice,
        prefix: "目標",
        stroke: "var(--gain-ink)",
        strokeDasharray: "6 3",
        pillBg: "var(--gain-bg)",
        pillBorder: "var(--gain-ink)",
        pillInk: "var(--gain-ink)",
      });
    }
    if (isValidPrice(params.stopPrice)) {
      lines.push({
        id: "stop",
        kind: "stop",
        price: params.stopPrice,
        prefix: "見直し",
        stroke: "var(--loss-ink)",
        strokeDasharray: "4 3",
        pillBg: "var(--loss-bg)",
        pillBorder: "var(--loss-ink)",
        pillInk: "var(--loss-ink)",
      });
    }
    if (isValidPrice(params.targetBuyPrice)) {
      lines.push({
        id: "targetBuy",
        kind: "targetBuy",
        price: params.targetBuyPrice,
        prefix: "目標買値",
        stroke: "var(--chart-buy-ink)",
        strokeDasharray: "2 3",
        pillBg: "var(--chart-buy-bg)",
        pillBorder: "var(--chart-buy-border)",
        pillInk: "var(--chart-buy-ink)",
      });
    }
  }

  return lines;
}

/**
 * Adjusts label top-Y coordinates so stacked pill labels do not overlap while
 * staying clamped inside [minY, maxY - pillHeight].
 */
export function resolveLabelPositions(
  items: Array<{ id: string; rawY: number }>,
  minY: number,
  maxY: number,
  pillHeight = 15,
  gap = 2,
): Record<string, number> {
  if (items.length === 0) return {};

  const upperBound = Math.max(minY, maxY - pillHeight);
  const step = pillHeight + gap;

  const sorted = items
    .map((item) => ({
      id: item.id,
      top: Math.max(minY, Math.min(upperBound, item.rawY - pillHeight - 2)),
    }))
    .sort((a, b) => a.top - b.top);

  // Forward pass: push overlapping labels downward
  for (let i = 1; i < sorted.length; i += 1) {
    const minTop = sorted[i - 1].top + step;
    if (sorted[i].top < minTop) {
      sorted[i].top = minTop;
    }
  }

  // Clamp last element to upperBound, then backward pass to pull others upward
  const last = sorted[sorted.length - 1];
  if (last.top > upperBound) {
    last.top = upperBound;
    for (let i = sorted.length - 2; i >= 0; i -= 1) {
      const maxTop = sorted[i + 1].top - step;
      if (sorted[i].top > maxTop) {
        sorted[i].top = maxTop;
      }
    }
  }

  // Final clamp guard when there are too many pills for the available height
  const result: Record<string, number> = {};
  for (const item of sorted) {
    result[item.id] = Math.max(minY, Math.min(upperBound, item.top));
  }
  return result;
}
