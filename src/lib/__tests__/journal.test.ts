import { describe, expect, it } from "vitest";
import {
  applyJournalTemplate,
  getJournalTemplate,
  summarizeTradeReviews,
} from "@/lib/journal";

describe("journal templates", () => {
  it("provides side-specific templates", () => {
    expect(getJournalTemplate("BUY")).toContain("買う理由");
    expect(getJournalTemplate("SELL")).toContain("当初の仮説");
  });

  it("applies template to empty and existing memos without duplication", () => {
    expect(applyJournalTemplate("", "BUY")).toBe(getJournalTemplate("BUY"));
    const once = applyJournalTemplate("メモ", "BUY");
    expect(once.startsWith("メモ\n\n")).toBe(true);
    expect(applyJournalTemplate(once, "BUY")).toBe(once);
  });
});

describe("summarizeTradeReviews", () => {
  it("aggregates reviewed sell trades by outcome", () => {
    const summary = summarizeTradeReviews([
      { side: "SELL", review: "as_planned", realizedPnlJpy: 1000 },
      { side: "SELL", review: "as_planned", realizedPnlJpy: -500 },
      { side: "SELL", review: "off_plan", realizedPnlJpy: -2000 },
      { side: "SELL", realizedPnlJpy: 300 },
      { side: "BUY", review: "as_planned" },
    ]);
    expect(summary.sellCount).toBe(4);
    expect(summary.reviewedCount).toBe(3);
    const planned = summary.stats.find((s) => s.review === "as_planned")!;
    expect(planned.count).toBe(2);
    expect(planned.winRate).toBe(0.5);
    expect(planned.realizedPnlJpy).toBe(500);
    const off = summary.stats.find((s) => s.review === "off_plan")!;
    expect(off.winRate).toBe(0);
    expect(summary.stats.find((s) => s.review === "partial")!.winRate).toBeNull();
  });
});
