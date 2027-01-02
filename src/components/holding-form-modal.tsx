"use client";

import { guessFundPresetByName, isValidJpFundCode } from "@/lib/fund-nav";
import type { AccountType, Market } from "@/lib/types";

export const SECTOR_SUGGESTIONS = [
  "情報・通信",
  "テクノロジー",
  "半導体",
  "金融・銀行",
  "商社・卸売",
  "自動車・輸送機",
  "ヘルスケア",
  "生活必需品",
  "一般消費財",
  "資本財・サービス",
  "素材・化学",
  "エネルギー・資源",
  "不動産・REIT",
  "公益事業",
  "インデックス（全世界）",
  "インデックス（米国）",
  "インデックス（国内）",
  "高配当ETF",
];

export interface HoldingFormState {
  editingId: string | null;
  market: Market;
  accountType: AccountType;
  symbol: string;
  name: string;
  quantity: string;
  avgCost: string;
  currentPrice: string;
  avgFxRate: string;
  sector: string;
  dividendMethod: string;
}

export const EMPTY_HOLDING_FORM: HoldingFormState = {
  editingId: null,
  market: "JP",
  accountType: "NISA_GROWTH",
  symbol: "",
  name: "",
  quantity: "",
  avgCost: "",
  currentPrice: "",
  avgFxRate: "",
  sector: "",
  dividendMethod: "",
};

interface HoldingFormModalProps {
  open: boolean;
  form: HoldingFormState;
  error: string | null;
  usdJpyRate: number;
  onChange: (updater: (prev: HoldingFormState) => HoldingFormState) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

export function HoldingFormModal({
  open,
  form,
  error,
  usdJpyRate,
  onChange,
  onSubmit,
  onClose,
}: HoldingFormModalProps) {
  if (!open) return null;

  const guessedFund =
    form.market === "FUND" && form.name.trim()
      ? guessFundPresetByName(form.name)
      : null;
  const hasValidFundCode =
    form.market === "FUND" && isValidJpFundCode(form.symbol);

  return (
    <div
      className="fixed inset-0 z-[60] flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="holding-form-title"
      onClick={onClose}
    >
      <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
      <div
        className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl [backface-visibility:hidden] [transform:translateZ(0)] max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:max-w-lg sm:rounded-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="holding-form-title" className="text-base font-bold text-ink">
            {form.editingId ? "保有銘柄を編集" : "保有銘柄を手動追加"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded-lg p-1 text-ink-muted hover:bg-subtle hover:text-ink"
          >
            ✕
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-4 space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-ink-secondary">
                資産区分
              </label>
              <select
                value={form.market}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    market: e.target.value as Market,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              >
                <option value="JP">日本株 (JPY)</option>
                <option value="US">米国株 (USD)</option>
                <option value="FUND">投資信託 (JPY / 1万口)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-ink-secondary">
                口座区分
              </label>
              <select
                value={form.accountType}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    accountType: e.target.value as AccountType,
                  }))
                }
                className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              >
                <option value="NISA_GROWTH">NISA（成長投資枠）</option>
                <option value="NISA_TSUMITATE">NISA（つみたて）</option>
                <option value="SPECIFIC">特定口座</option>
                <option value="NISA_LEGACY">旧NISA</option>
                <option value="GENERAL">一般口座</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block font-medium text-ink-secondary">
                {form.market === "FUND"
                  ? "投信協会コード (8桁)"
                  : "コード / ティッカー"}
              </label>
              <input
                type="text"
                value={form.symbol}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    symbol: e.target.value,
                  }))
                }
                placeholder={
                  form.market === "US"
                    ? "例: AAPL"
                    : form.market === "JP"
                      ? "例: 7203"
                      : "例: 0331418A"
                }
                className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 font-mono text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-ink-secondary">
                銘柄名 / ファンド名 *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    name: e.target.value,
                  }))
                }
                placeholder={
                  form.market === "FUND"
                    ? "例: eMAXIS Slim 全世界株式（オール・カントリー）"
                    : "例: トヨタ自動車"
                }
                required
                className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {form.market === "FUND" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-subtle/50 px-3 py-2 text-[11px] text-ink-secondary">
              <span>
                {hasValidFundCode
                  ? `投信協会コード ${form.symbol.trim().toUpperCase()} で基準価額・過去推移を自動更新できます。`
                  : "8桁の投信協会コードを設定すると基準価額の自動更新・推移グラフに対応します（主要投信は空欄でも自動判定）。"}
              </span>
              {guessedFund &&
                form.symbol.trim().toUpperCase() !== guessedFund.code && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        symbol: guessedFund.code,
                      }))
                    }
                    className="shrink-0 rounded-md border border-brand/30 bg-brand-soft px-2 py-0.5 font-semibold text-brand hover:bg-brand hover:text-white"
                  >
                    候補を適用 ({guessedFund.code})
                  </button>
                )}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium text-ink-secondary">
                {form.market === "FUND" ? "保有口数 *" : "保有株数 *"}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.quantity}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    quantity: e.target.value,
                  }))
                }
                required
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-ink-secondary">
                取得単価 ({form.market === "US" ? "USD" : "JPY"}) *
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.avgCost}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    avgCost: e.target.value,
                  }))
                }
                required
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-ink-secondary">
                {form.market === "FUND" ? "基準価額 *" : "現在値 *"}
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={form.currentPrice}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    currentPrice: e.target.value,
                  }))
                }
                required
                className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block font-medium text-ink-secondary">
                セクター（構成比グラフ用・任意）
              </label>
              <input
                type="text"
                list="sector-suggestions"
                value={form.sector}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    sector: e.target.value,
                  }))
                }
                placeholder="例: 金融・銀行 / テクノロジー"
                className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
              />
              <datalist id="sector-suggestions">
                {SECTOR_SUGGESTIONS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            {form.market === "US" ? (
              <div>
                <label className="block font-medium text-ink-secondary">
                  取得時為替レート (USD/JPY・任意)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  max="999"
                  value={form.avgFxRate}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      avgFxRate: e.target.value,
                    }))
                  }
                  placeholder={`例: ${usdJpyRate.toFixed(1)}`}
                  className="tabular-nums mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium text-ink-secondary">
                  分配金受取方法（任意）
                </label>
                <input
                  type="text"
                  value={form.dividendMethod}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      dividendMethod: e.target.value,
                    }))
                  }
                  placeholder="例: 再投資 / 受取"
                  className="mt-1 w-full rounded-lg border border-hairline bg-card px-2.5 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                />
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg bg-loss-bg px-3 py-2 text-xs font-medium text-loss">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-hairline px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
            >
              キャンセル
            </button>
            <button
              type="submit"
              className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              {form.editingId ? "変更を保存" : "保有を追加"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
