import type { Metadata } from "next";
import { Suspense } from "react";
import { ChartsView } from "@/components/charts-view";

export const metadata: Metadata = {
  title: "価格推移・売買チャート",
  description:
    "銘柄ごとの価格推移グラフに、買付・売却タイミングと平均取得単価を重ねて確認できます。",
};

export default function ChartsPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-xl border border-hairline bg-card p-6 text-sm text-ink-muted">
          読み込み中...
        </div>
      }
    >
      <ChartsView />
    </Suspense>
  );
}
