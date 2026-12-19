"use client";

import { useState } from "react";
import { formatCurrency, formatDateJP, formatPercent } from "@/lib/format";
import type { Currency, SymbolNote } from "@/lib/types";

interface SymbolNoteSectionProps {
  symbolKey: string;
  currency: Currency;
  currentPrice?: number;
  note?: SymbolNote;
  onSave: (note: SymbolNote) => void;
}

/**
 * Shared interactive investment note section for held stock and watchlist detail modals.
 * Pass `key={symbolKey}` when rendering so draft/editing state resets on symbol switch.
 */
export function SymbolNoteSection({
  symbolKey,
  currency,
  currentPrice,
  note,
  onSave,
}: SymbolNoteSectionProps) {
  const [editing, setEditing] = useState(false);
  const [thesisDraft, setThesisDraft] = useState("");
  const [targetDraft, setTargetDraft] = useState("");
  const [stopDraft, setStopDraft] = useState("");

  const hasCurrentPrice =
    typeof currentPrice === "number" &&
    Number.isFinite(currentPrice) &&
    currentPrice > 0;
  const targetUpside =
    note?.targetPrice && hasCurrentPrice
      ? (note.targetPrice - currentPrice) / currentPrice
      : null;
  const stopBuffer =
    note?.stopPrice && hasCurrentPrice
      ? (note.stopPrice - currentPrice) / currentPrice
      : null;

  const openEditor = () => {
    setThesisDraft(note?.thesis ?? "");
    setTargetDraft(
      typeof note?.targetPrice === "number" ? String(note.targetPrice) : "",
    );
    setStopDraft(
      typeof note?.stopPrice === "number" ? String(note.stopPrice) : "",
    );
    setEditing(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetNum = targetDraft.trim() ? Number(targetDraft) : undefined;
    const stopNum = stopDraft.trim() ? Number(stopDraft) : undefined;
    onSave({
      symbolKey,
      thesis: thesisDraft.trim() || undefined,
      targetPrice:
        targetNum !== undefined && Number.isFinite(targetNum) && targetNum > 0
          ? targetNum
          : undefined,
      stopPrice:
        stopNum !== undefined && Number.isFinite(stopNum) && stopNum > 0
          ? stopNum
          : undefined,
      updatedAt: new Date().toISOString().slice(0, 10),
    });
    setEditing(false);
  };

  return (
    <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-ink-secondary">
          銘柄投資ノート（投資仮説・目標株価・撤退ライン）
        </h3>
        {!editing && (
          <button
            type="button"
            onClick={openEditor}
            className="text-[11px] font-semibold text-brand hover:underline"
          >
            {note ? "編集する" : "ノートを追加"}
          </button>
        )}
      </div>

      {editing ? (
        <form onSubmit={handleSubmit} className="mt-2.5 space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              投資仮説・購入理由・チェックポイント
            </label>
            <textarea
              rows={3}
              value={thesisDraft}
              onChange={(e) => setThesisDraft(e.target.value)}
              placeholder="例: 連続増配基調・DOE採用で下値堅い。利回り4%超えで買い増し検討。"
              className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">
                目標株価 ({currency})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={targetDraft}
                onChange={(e) => setTargetDraft(e.target.value)}
                placeholder="任意"
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">
                撤退 / 見直しライン ({currency})
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={stopDraft}
                onChange={(e) => setStopDraft(e.target.value)}
                placeholder="任意"
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-muted hover:bg-subtle"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              ノートを保存
            </button>
          </div>
        </form>
      ) : note ? (
        <div className="mt-2 space-y-2">
          {(note.targetPrice || note.stopPrice) && (
            <div className="tabular-nums flex flex-wrap gap-2">
              {note.targetPrice && (
                <div className="rounded-lg bg-card px-2.5 py-1.5">
                  <span className="text-[10px] text-ink-muted">目標株価 </span>
                  <strong className="text-ink">
                    {formatCurrency(note.targetPrice, currency)}
                  </strong>
                  {targetUpside !== null && (
                    <span
                      className={`ml-1.5 text-[10px] font-semibold ${
                        targetUpside >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      ({formatPercent(targetUpside)})
                    </span>
                  )}
                </div>
              )}
              {note.stopPrice && (
                <div className="rounded-lg bg-card px-2.5 py-1.5">
                  <span className="text-[10px] text-ink-muted">
                    見直しライン{" "}
                  </span>
                  <strong className="text-ink">
                    {formatCurrency(note.stopPrice, currency)}
                  </strong>
                  {stopBuffer !== null && (
                    <span className="ml-1.5 text-[10px] text-ink-muted">
                      ({formatPercent(stopBuffer)})
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {note.thesis && (
            <p className="whitespace-pre-wrap rounded-lg bg-card px-3 py-2 text-xs leading-relaxed text-ink">
              {note.thesis}
            </p>
          )}
          <div className="text-right text-[10px] text-ink-muted">
            更新日: {formatDateJP(note.updatedAt)}
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-[11px] text-ink-muted">
          購入理由や目標株価・見直しラインを記録しておくと、相場変動時の振り返りに役立ちます。
        </p>
      )}
    </div>
  );
}
