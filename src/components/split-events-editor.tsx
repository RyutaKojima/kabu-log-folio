"use client";

import { useMemo, useState } from "react";
import { formatDateJP } from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import { formatSplitRatioLabel, mergeSplitEvents } from "@/lib/stock-splits";
import type { Market, StockSplitEvent } from "@/lib/types";

const SPLIT_PRESETS: Array<{ label: string; ratio: number }> = [
  { label: "1→2", ratio: 2 },
  { label: "1→3", ratio: 3 },
  { label: "1→5", ratio: 5 },
  { label: "1→10", ratio: 10 },
  { label: "1→25", ratio: 25 },
];

export interface SplitEventsEditorProps {
  symbolKey: string;
  symbol: string;
  market: Market;
  autoSplits?: StockSplitEvent[];
}

export function SplitEventsEditor({
  symbolKey,
  symbol,
  market,
  autoSplits = [],
}: SplitEventsEditorProps) {
  const { stockSplits, addStockSplit, deleteStockSplit } = usePortfolio();
  const [date, setDate] = useState("");
  const [ratioText, setRatioText] = useState("2");
  const [mode, setMode] = useState<"split" | "reverse">("split");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  const manualSplits = useMemo(
    () => stockSplits[symbolKey] ?? [],
    [stockSplits, symbolKey],
  );
  const merged = useMemo(
    () => mergeSplitEvents(autoSplits, manualSplits),
    [autoSplits, manualSplits],
  );

  if (market === "FUND") return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedDate = date.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)) {
      setError("分割日（YYYY-MM-DD）を入力してください。");
      return;
    }
    const rawVal = Number(ratioText);
    if (!Number.isFinite(rawVal) || rawVal <= 1) {
      setError("倍率には1より大きい数値を入力してください（例: 2, 5, 10）。");
      return;
    }
    const ratio = mode === "split" ? rawVal : Number((1 / rawVal).toFixed(6));
    const event: StockSplitEvent = {
      id: `manual:${trimmedDate}:${Date.now()}`,
      date: trimmedDate,
      ratio,
      source: "manual",
    };
    addStockSplit(symbolKey, event);
    setDate("");
    setRatioText("2");
  };

  return (
    <section
      id="split-events-editor"
      className="rounded-xl border border-hairline bg-card p-3.5 shadow-2xs sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-bold text-ink sm:text-sm">
            株式分割・併合の補正履歴
          </h3>
          {merged.length > 0 ? (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              {merged.length}件
            </span>
          ) : (
            <span className="text-[11px] text-ink-muted">登録なし</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="rounded-lg border border-hairline bg-subtle/60 px-2.5 py-1 text-[11px] font-semibold text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
        >
          {expanded ? "閉じる" : "分割・併合を追加 / 編集"}
        </button>
      </div>

      {merged.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-2">
          {merged.map((ev) => (
            <li
              key={ev.id}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${
                ev.source === "manual"
                  ? "border-amber-300 bg-amber-50/80 text-amber-900"
                  : "border-hairline bg-subtle/70 text-ink-secondary"
              }`}
            >
              <span className="tabular-nums font-medium">
                {formatDateJP(ev.date)}
              </span>
              <span className="font-bold">
                {formatSplitRatioLabel(ev.ratio)}
              </span>
              <span className="rounded bg-card/80 px-1 text-[9px] text-ink-muted">
                {ev.source === "manual" ? "手動" : "自動"}
              </span>
              {ev.source === "manual" && (
                <button
                  type="button"
                  onClick={() => deleteStockSplit(symbolKey, ev.id)}
                  aria-label={`${ev.date}の分割設定を削除`}
                  className="ml-0.5 rounded px-1 text-amber-700 hover:bg-amber-200/60 hover:text-amber-950"
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {expanded && (
        <form
          onSubmit={handleAdd}
          className="mt-3 space-y-2.5 rounded-lg border border-hairline bg-subtle/40 p-3 text-xs"
        >
          <p className="text-[11px] text-ink-muted">
            {symbol}の分割・併合日を手動登録すると、チャート上の過去売買マーカーとスケールが自動補正されます（自動取得と±3日以内で重なる場合は手動設定を優先）。
          </p>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-ink-secondary">
              よく使う分割:
            </span>
            {SPLIT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setMode("split");
                  setRatioText(String(preset.ratio));
                }}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  mode === "split" && ratioText === String(preset.ratio)
                    ? "border-amber-400 bg-amber-100 text-amber-900"
                    : "border-hairline bg-card text-ink-secondary hover:bg-subtle"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-ink-secondary">
                権利落・分割日
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="rounded-md border border-hairline bg-card px-2 py-1 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-ink-secondary">
                種別
              </span>
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value === "reverse" ? "reverse" : "split")
                }
                className="rounded-md border border-hairline bg-card px-2 py-1 text-xs text-ink focus:border-brand focus:outline-none"
              >
                <option value="split">株式分割（1→N）</option>
                <option value="reverse">株式併合（N→1）</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-ink-secondary">
                倍率 (N)
              </span>
              <input
                type="number"
                step="any"
                min="1.01"
                value={ratioText}
                onChange={(e) => setRatioText(e.target.value)}
                required
                className="w-20 rounded-md border border-hairline bg-card px-2 py-1 text-right text-xs text-ink tabular-nums focus:border-brand focus:outline-none"
              />
            </label>

            <button
              type="submit"
              className="rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              追加
            </button>
          </div>

          {error && <p className="text-[11px] text-loss">{error}</p>}
        </form>
      )}
    </section>
  );
}
