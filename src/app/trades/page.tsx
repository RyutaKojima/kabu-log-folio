import type { Metadata } from "next";
import { Suspense } from "react";
import { TradesView } from "@/components/trades-view";

export const metadata: Metadata = {
  title: "売買記録",
};

export default function TradesPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-xl border border-hairline bg-card p-6 text-sm text-ink-muted">
          売買記録を読み込み中...
        </div>
      }
    >
      <TradesView />
    </Suspense>
  );
}
