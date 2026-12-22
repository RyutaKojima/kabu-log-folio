import type { Trade, TradeSide } from "./types";

export type TradeReview = "as_planned" | "partial" | "off_plan";

export const TRADE_REVIEW_LABELS: Record<TradeReview, string> = {
  as_planned: "仮説どおり",
  partial: "一部想定どおり",
  off_plan: "想定外",
};

export const TRADE_REVIEW_OPTIONS: TradeReview[] = [
  "as_planned",
  "partial",
  "off_plan",
];

const BUY_TEMPLATE = [
  "【買う理由】",
  "【撤退条件（見直しライン）】",
  "【目標・想定保有期間】",
].join("\n");

const SELL_TEMPLATE = [
  "【売る理由】",
  "【当初の仮説は正しかったか】",
  "【学び・次回への改善点】",
].join("\n");

export function getJournalTemplate(side: TradeSide): string {
  return side === "BUY" ? BUY_TEMPLATE : SELL_TEMPLATE;
}

/** Appends the template to an existing memo without duplicating it. */
export function applyJournalTemplate(memo: string, side: TradeSide): string {
  const template = getJournalTemplate(side);
  const trimmed = memo.trim();
  if (!trimmed) return template;
  if (trimmed.includes(template.split("\n")[0])) return memo;
  return `${trimmed}\n\n${template}`;
}

export function isTradeReview(value: unknown): value is TradeReview {
  return value === "as_planned" || value === "partial" || value === "off_plan";
}

export interface ReviewStat {
  review: TradeReview;
  count: number;
  winCount: number;
  lossCount: number;
  realizedPnlJpy: number;
  winRate: number | null;
}

export interface JournalReviewSummary {
  reviewedCount: number;
  sellCount: number;
  stats: ReviewStat[];
}

/** Aggregates reviewed SELL trades by hypothesis outcome. */
export function summarizeTradeReviews(
  trades: Array<Pick<Trade, "side" | "review" | "realizedPnlJpy">>,
): JournalReviewSummary {
  const map = new Map<TradeReview, ReviewStat>();
  for (const r of TRADE_REVIEW_OPTIONS) {
    map.set(r, {
      review: r,
      count: 0,
      winCount: 0,
      lossCount: 0,
      realizedPnlJpy: 0,
      winRate: null,
    });
  }
  let sellCount = 0;
  let reviewedCount = 0;
  for (const t of trades) {
    if (t.side !== "SELL") continue;
    sellCount += 1;
    if (!isTradeReview(t.review)) continue;
    reviewedCount += 1;
    const stat = map.get(t.review)!;
    stat.count += 1;
    const pnl = t.realizedPnlJpy;
    if (typeof pnl === "number") {
      stat.realizedPnlJpy += pnl;
      if (pnl > 0) stat.winCount += 1;
      else if (pnl < 0) stat.lossCount += 1;
    }
  }
  const stats = TRADE_REVIEW_OPTIONS.map((r) => {
    const s = map.get(r)!;
    const decided = s.winCount + s.lossCount;
    return { ...s, winRate: decided > 0 ? s.winCount / decided : null };
  });
  return { reviewedCount, sellCount, stats };
}
