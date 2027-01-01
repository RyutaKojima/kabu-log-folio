"use client";

import { useState } from "react";
import {
  calculateTotalYieldStats,
  formatJpyMasked,
  formatPaymentMonths,
  formatPercent,
} from "@/lib/format";
import type { ShareholderBenefit, YutaiLookupItem } from "@/lib/types";
import { resolveYutaiForShares } from "@/lib/yutai-parser";

function getSafeExternalUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

interface YutaiSectionProps {
  symbolKey: string;
  symbol?: string;
  holdingQuantity?: number;
  benefit?: ShareholderBenefit;
  marketValueJpy: number;
  costJpy: number;
  annualDividendNetJpy: number;
  privacyMode: boolean;
  title?: string;
  marketYieldLabel?: string;
  costYieldLabel?: string;
  referenceNote?: string;
  onSave: (benefit: ShareholderBenefit) => void;
  onDelete: (symbolKey: string) => void;
}

export function YutaiSection({
  symbolKey,
  symbol,
  holdingQuantity,
  benefit,
  marketValueJpy,
  costJpy,
  annualDividendNetJpy,
  privacyMode,
  title = "株主優待・総合利回り（配当＋優待）",
  marketYieldLabel = "総合利回り（時価）",
  costYieldLabel = "総合利回り（取得）",
  referenceNote,
  onSave,
  onDelete,
}: YutaiSectionProps) {
  const [editing, setEditing] = useState(false);
  const [annualValueDraft, setAnnualValueDraft] = useState("");
  const [rightsMonthsDraft, setRightsMonthsDraft] = useState<number[]>([]);
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [minSharesDraft, setMinSharesDraft] = useState("");
  const [longTermDraft, setLongTermDraft] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetchFeedback, setFetchFeedback] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
    sourceUrl?: string;
  } | null>(null);

  const startEdit = () => {
    setAnnualValueDraft(
      benefit && benefit.annualValueJpy > 0
        ? String(benefit.annualValueJpy)
        : "",
    );
    setRightsMonthsDraft(benefit ? [...benefit.rightsMonths] : [3]);
    setDescriptionDraft(benefit?.description ?? "");
    setMinSharesDraft(
      typeof benefit?.minShares === "number" ? String(benefit.minShares) : "100",
    );
    setLongTermDraft(benefit?.longTermCondition ?? "");
    setFetchFeedback(null);
    setEditing(true);
  };

  const handleAutoFetch = async () => {
    const code = (symbol ?? "").trim();
    if (!code || fetching) return;
    setFetching(true);
    setFetchFeedback(null);
    try {
      const params = new URLSearchParams({ symbol: code });
      const res = await fetch(`/api/yutai-info?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as YutaiLookupItem;
      const safeSourceUrl = getSafeExternalUrl(data.sourceUrl);
      if (data.status === "ok") {
        const resolved = resolveYutaiForShares(data, holdingQuantity);
        setAnnualValueDraft(
          resolved.annualValueJpy > 0 ? String(resolved.annualValueJpy) : "",
        );
        setRightsMonthsDraft(
          resolved.rightsMonths.length > 0 ? [...resolved.rightsMonths] : [3],
        );
        setDescriptionDraft(resolved.description);
        setMinSharesDraft(
          typeof resolved.minShares === "number"
            ? String(resolved.minShares)
            : "100",
        );
        setLongTermDraft(resolved.longTermCondition ?? "");
        setEditing(true);
        setFetchFeedback({
          tone: resolved.annualValueJpy > 0 ? "ok" : "warn",
          text:
            resolved.annualValueJpy > 0
              ? "優待情報を自動取得しました。内容と換算額を確認して「優待を保存」を押してください。"
              : "優待内容・権利月を取得しました。金額が読み取れなかったため、年間換算額を手動で入力してください。",
          sourceUrl: safeSourceUrl,
        });
      } else if (data.status === "no_benefit") {
        setFetchFeedback({
          tone: "warn",
          text: "Yahoo!ファイナンスJP上に株主優待情報はありませんでした。",
          sourceUrl: safeSourceUrl,
        });
      } else {
        setFetchFeedback({
          tone: "error",
          text: data.message ?? "優待情報の取得に失敗しました。",
          sourceUrl: safeSourceUrl,
        });
      }
    } catch {
      setFetchFeedback({
        tone: "error",
        text: "優待情報の取得中に通信エラーが発生しました。",
      });
    } finally {
      setFetching(false);
    }
  };

  const toggleMonth = (m: number) => {
    setRightsMonthsDraft((prev) =>
      prev.includes(m)
        ? prev.filter((x) => x !== m)
        : [...prev, m].sort((a, b) => a - b),
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const annualVal = Number(annualValueDraft);
    const minSharesNum = minSharesDraft.trim()
      ? Number(minSharesDraft)
      : undefined;

    onSave({
      symbolKey,
      annualValueJpy:
        Number.isFinite(annualVal) && annualVal > 0 ? Math.round(annualVal) : 0,
      rightsMonths: rightsMonthsDraft,
      description: descriptionDraft.trim(),
      minShares:
        minSharesNum !== undefined &&
        Number.isFinite(minSharesNum) &&
        minSharesNum > 0
          ? Math.round(minSharesNum)
          : undefined,
      longTermCondition: longTermDraft.trim() || undefined,
      source: "manual",
      updatedAt: new Date().toISOString().slice(0, 10),
    });
    setFetchFeedback(null);
    setEditing(false);
  };

  const yieldStats = calculateTotalYieldStats({
    marketValueJpy,
    costJpy,
    annualDividendNetJpy,
    annualBenefitJpy: benefit?.annualValueJpy ?? 0,
  });

  return (
    <div className="mt-4 rounded-xl border border-hairline bg-canvas/60 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="font-semibold text-ink-secondary">{title}</h3>
          {benefit && benefit.annualValueJpy > 0 && (
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 border border-amber-200">
              優待あり
            </span>
          )}
          {benefit?.source === "auto" && (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-gain">
              自動
            </span>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          {symbol?.trim() && (
            <button
              type="button"
              id="yutai-auto-fetch-btn"
              onClick={() => void handleAutoFetch()}
              disabled={fetching}
              className="rounded-md border border-brand/30 bg-brand-soft/60 px-2 py-0.5 text-[11px] font-semibold text-brand transition-colors hover:bg-brand-soft disabled:opacity-50"
            >
              {fetching ? "取得中..." : "自動取得"}
            </button>
          )}
          {!editing && (
            <>
              {benefit && (
                <button
                  type="button"
                  onClick={() => onDelete(symbolKey)}
                  className="text-[11px] font-medium text-ink-muted hover:text-loss hover:underline"
                >
                  削除
                </button>
              )}
              <button
                type="button"
                onClick={startEdit}
                className="text-[11px] font-semibold text-brand hover:underline"
              >
                {benefit ? "編集する" : "優待を登録"}
              </button>
            </>
          )}
        </div>
      </div>

      {fetchFeedback && (
        <div
          role="status"
          className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
            fetchFeedback.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : fetchFeedback.tone === "error"
                ? "border-rose-200 bg-loss-bg text-loss"
                : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <span>{fetchFeedback.text}</span>
          {fetchFeedback.sourceUrl && (
            <a
              href={fetchFeedback.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 font-semibold underline underline-offset-2"
            >
              Yahoo!で確認 →
            </a>
          )}
        </div>
      )}

      {editing ? (
        <form onSubmit={handleSubmit} className="mt-2.5 space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">
                年間換算額（円）
              </label>
              <input
                type="number"
                min="0"
                step="100"
                value={annualValueDraft}
                onChange={(e) => setAnnualValueDraft(e.target.value)}
                placeholder="例: 3000"
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-muted">
                必要株数（任意）
              </label>
              <input
                type="number"
                min="1"
                step="1"
                value={minSharesDraft}
                onChange={(e) => setMinSharesDraft(e.target.value)}
                placeholder="例: 100"
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-medium text-ink-muted">
              権利確定月
            </span>
            <div className="mt-1 grid grid-cols-6 gap-1">
              {MONTHS.map((m) => {
                const active = rightsMonthsDraft.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => toggleMonth(m)}
                    className={`rounded-md py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? "bg-brand text-white"
                        : "border border-hairline bg-card text-ink-secondary hover:bg-subtle"
                    }`}
                  >
                    {m}月
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              優待内容
            </label>
            <input
              type="text"
              value={descriptionDraft}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              placeholder="例: 自社商品詰め合わせ / QUOカード 1,000円"
              className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              長期保有条件・メモ（任意）
            </label>
            <input
              type="text"
              value={longTermDraft}
              onChange={(e) => setLongTermDraft(e.target.value)}
              placeholder="例: 3年以上継続保有で2,000円相当に増額"
              className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs text-ink focus:border-brand focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg border border-hairline px-3 py-1.5 text-[11px] font-semibold text-ink-secondary hover:bg-subtle"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-hover"
            >
              優待を保存
            </button>
          </div>
        </form>
      ) : benefit ? (
        <div className="mt-2.5 space-y-2.5">
          <div className="grid grid-cols-3 gap-2 rounded-lg bg-card p-2.5">
            <div>
              <div className="text-[11px] text-ink-muted">年間優待換算</div>
              <div className="tabular-nums mt-0.5 font-bold text-ink">
                {formatJpyMasked(benefit.annualValueJpy, privacyMode)}
              </div>
              <div className="tabular-nums text-[10px] text-ink-muted">
                時価 {formatPercent(yieldStats.benefitYieldOnMarket, false)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-ink-muted">
                {marketYieldLabel}
              </div>
              <div className="tabular-nums mt-0.5 font-bold text-gain">
                {formatPercent(yieldStats.totalYieldOnMarket, false)}
              </div>
              <div className="tabular-nums text-[10px] text-ink-muted">
                配当 {formatPercent(yieldStats.dividendYieldOnMarket, false)}＋優待
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-ink-muted">
                {costYieldLabel}
              </div>
              <div className="tabular-nums mt-0.5 font-bold text-brand">
                {formatPercent(yieldStats.totalYieldOnCost, false)}
              </div>
              <div className="tabular-nums text-[10px] text-ink-muted">
                計 {formatJpyMasked(yieldStats.totalAnnualIncomeJpy, privacyMode)}/年
              </div>
            </div>
          </div>

          <div className="space-y-1 text-[11px] text-ink-secondary">
            {benefit.description && (
              <div>
                <span className="text-ink-muted">内容: </span>
                <span className="font-medium text-ink">{benefit.description}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-ink-muted">
              <span>権利確定: {formatPaymentMonths(benefit.rightsMonths)}</span>
              {typeof benefit.minShares === "number" && (
                <span>必要株数: {benefit.minShares.toLocaleString("ja-JP")}株</span>
              )}
              {benefit.longTermCondition && (
                <span>長期条件: {benefit.longTermCondition}</span>
              )}
            </div>
            {referenceNote && (
              <div className="text-[10px] text-ink-muted">{referenceNote}</div>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-[11px] text-ink-muted">
          優待内容と年間換算額を登録すると、配当＋優待の「総合利回り」を一覧・詳細で確認でき、権利確定月もカレンダーに自動反映されます。
        </p>
      )}
    </div>
  );
}
