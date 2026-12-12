import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportView } from "@/components/import-view";

export const metadata: Metadata = {
  title: "CSVインポート",
};

export default function ImportPage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-xl border border-hairline bg-card p-6 text-sm text-ink-muted">
          読み込み中...
        </div>
      }
    >
      <ImportView />
    </Suspense>
  );
}
