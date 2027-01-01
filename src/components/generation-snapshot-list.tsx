"use client";

import { useEffect, useState } from "react";
import { formatDateTimeJP } from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import {
  MAX_GENERATION_SNAPSHOTS,
  listGenerationSnapshots,
} from "@/lib/snapshot-db";
import type { LocalGenerationSnapshot } from "@/lib/types";

interface GenerationSnapshotListProps {
  onRestored?: (message: string) => void;
}

export function GenerationSnapshotList({
  onRestored,
}: GenerationSnapshotListProps) {
  const {
    snapshotRevision,
    createManualSnapshot,
    restoreGenerationSnapshot,
    removeGenerationSnapshot,
  } = usePortfolio();

  const [snapshots, setSnapshots] = useState<LocalGenerationSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listGenerationSnapshots().then((list) => {
      if (!cancelled) {
        setSnapshots(list);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [snapshotRevision]);

  const handleManualSnapshot = async () => {
    const ok = await createManualSnapshot();
    if (ok) {
      setFeedback("現在の状態を世代スナップショットに記録しました。");
    } else {
      setFeedback("保存できるデータがないか、直前に同一データが記録済みです。");
    }
  };

  const handleConfirmRestore = (snap: LocalGenerationSnapshot) => {
    const res = restoreGenerationSnapshot(snap);
    setConfirmRestoreId(null);
    if (res.ok) {
      const msg = `「${snap.reason}」（${formatDateTimeJP(snap.createdAt)}）の時点へ復元しました。`;
      setFeedback(msg);
      onRestored?.(msg);
    } else {
      setFeedback(res.error);
    }
  };

  return (
    <div className="rounded-xl border border-hairline bg-subtle/45 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-ink">
            ローカル世代スナップショット（最大{MAX_GENERATION_SNAPSHOTS}世代）
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            CSV取込・削除・セクター補完・サンプル復元の直前にブラウザ内（IndexedDB）へ自動保存されます。
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleManualSnapshot()}
          className="shrink-0 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-[11px] font-semibold text-ink-secondary transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
        >
          ＋ 現在の状態を手動記録
        </button>
      </div>

      {feedback && (
        <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
          {feedback}
        </div>
      )}

      {loading ? (
        <p className="mt-3 text-[11px] text-ink-muted">履歴を読み込み中...</p>
      ) : snapshots.length === 0 ? (
        <p className="mt-3 text-[11px] text-ink-muted">
          まだ保存された世代スナップショットはありません。「＋ 現在の状態を手動記録」または次回データ更新時に自動作成されます。
        </p>
      ) : (
        <ul className="mt-2.5 max-h-52 divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline bg-card">
          {snapshots.map((snap) => (
            <li
              key={snap.id}
              className="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="tabular-nums text-[11px] font-semibold text-ink">
                    {formatDateTimeJP(snap.createdAt)}
                  </span>
                  <span className="truncate rounded bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
                    {snap.reason}
                  </span>
                </div>
                <div className="tabular-nums mt-0.5 text-[10px] text-ink-muted">
                  保有 {snap.counts.holdings} / 売買 {snap.counts.trades} / 配当{" "}
                  {snap.counts.dividends}
                  {snap.counts.watchlist > 0
                    ? ` / ウォッチ ${snap.counts.watchlist}`
                    : ""}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {confirmRestoreId === snap.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleConfirmRestore(snap)}
                      className="rounded bg-brand px-2 py-1 text-[10px] font-semibold text-white hover:bg-brand-hover"
                    >
                      復元確定
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreId(null)}
                      className="rounded px-1.5 py-1 text-[10px] text-ink-muted hover:bg-subtle"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreId(snap.id)}
                      className="rounded border border-hairline px-2 py-1 text-[10px] font-semibold text-brand hover:border-brand hover:bg-brand-soft"
                    >
                      この時点に復元
                    </button>
                    <button
                      type="button"
                      aria-label="この世代スナップショットを削除"
                      onClick={() => void removeGenerationSnapshot(snap.id)}
                      className="rounded px-1.5 py-1 text-[10px] text-ink-muted hover:bg-loss-bg hover:text-loss"
                    >
                      ✕
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
