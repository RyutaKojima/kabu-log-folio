"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useState, type ReactNode } from "react";
import { usePortfolio } from "@/lib/portfolio-context";
import type { DataMode } from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  id: string;
  icon: (active: boolean) => ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "保有銘柄一覧",
    shortLabel: "保有銘柄",
    id: "nav-holdings",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
        <path d="M22 12A10 10 0 0 0 12 2v10z" />
      </svg>
    ),
  },
  {
    href: "/charts",
    label: "価格・売買チャート",
    shortLabel: "チャート",
    id: "nav-charts",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M3 3v18h18" />
        <path d="m19 9-5 5-4-4-3 3" />
      </svg>
    ),
  },
  {
    href: "/dividends",
    label: "配当管理",
    shortLabel: "配当",
    id: "nav-dividends",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 8.5 12 12l2.5-3.5" />
        <path d="M9 13h6" />
        <path d="M9 15.5h6" />
        <path d="M12 12v5.5" />
      </svg>
    ),
  },
  {
    href: "/trades",
    label: "売買記録",
    shortLabel: "売買記録",
    id: "nav-trades",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M8 6h13" />
        <path d="M8 12h13" />
        <path d="M8 18h13" />
        <path d="M3 6h.01" />
        <path d="M3 12h.01" />
        <path d="M3 18h.01" />
      </svg>
    ),
  },
  {
    href: "/import",
    label: "CSVインポート",
    shortLabel: "取込",
    id: "nav-import",
    icon: (active) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={active ? 2.1 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
        <polyline points="17 8 12 3 7 8" />
        <line x1="12" y1="3" x2="12" y2="15" />
      </svg>
    ),
  },
];

const DATA_MODE_META: Record<DataMode, { label: string; badgeClass: string }> = {
  sample: {
    label: "サンプル表示",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  real: {
    label: "実データ（ローカル）",
    badgeClass: "bg-gain-bg text-gain border-emerald-200",
  },
  empty: {
    label: "データなし",
    badgeClass: "bg-subtle text-ink-secondary border-hairline",
  },
};

type ConfirmAction = "clear" | "reset" | null;

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    holdings,
    trades,
    dividends,
    usdJpyRate,
    dataMode,
    setUsdJpyRate,
    clearAllData,
    resetDemoData,
  } = usePortfolio();

  const [editingFx, setEditingFx] = useState(false);
  const [fxDraft, setFxDraft] = useState("");
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);

  const closeOverlay = useCallback(() => {
    if (confirmAction) {
      setConfirmAction(null);
      return;
    }
    setMobileSettingsOpen(false);
  }, [confirmAction]);

  useBodyScrollLock(mobileSettingsOpen || confirmAction !== null, closeOverlay);

  const flashStatus = (msg: string) => {
    setStatusFeedback(msg);
    window.setTimeout(() => setStatusFeedback(null), 2200);
  };

  const requestReset = () => {
    setMobileSettingsOpen(false);
    setConfirmAction("reset");
  };

  const requestClear = () => {
    setMobileSettingsOpen(false);
    setConfirmAction("clear");
  };

  const executeConfirmedAction = () => {
    if (confirmAction === "clear") {
      clearAllData();
      flashStatus("全クリア済");
    } else if (confirmAction === "reset") {
      resetDemoData();
      flashStatus("サンプル復元");
    }
    setConfirmAction(null);
  };

  const startFxEdit = () => {
    setFxDraft(usdJpyRate.toFixed(2));
    setEditingFx(true);
  };

  const commitFxEdit = () => {
    const num = Number(fxDraft);
    if (Number.isFinite(num) && num > 0 && num < 1000) {
      setUsdJpyRate(num);
    }
    setEditingFx(false);
  };

  const getBadgeCount = (href: string): number | null => {
    if (href === "/") return holdings.length;
    if (href === "/dividends") return dividends.length;
    if (href === "/trades") return trades.length;
    return null;
  };

  const modeMeta = DATA_MODE_META[dataMode];
  const hasRealData =
    dataMode === "real" &&
    (holdings.length > 0 || trades.length > 0 || dividends.length > 0);

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:border-r md:border-hairline md:bg-card">
        <div className="flex h-16 items-center gap-2.5 border-b border-hairline px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-xs font-bold tracking-tight text-white">
            KL
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-ink">
              Kabu Log Folio
            </div>
            <div className="text-[11px] text-ink-muted">
              株式ポートフォリオ管理
            </div>
          </div>
        </div>

        <nav
          aria-label="メインメニュー"
          className="flex-1 space-y-1 px-3 py-4"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            const count = getBadgeCount(item.href);
            return (
              <Link
                key={item.href}
                id={`desktop-${item.id}`}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-soft text-brand font-semibold"
                    : "text-ink-secondary hover:bg-subtle hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-3">
                  <span className={active ? "text-brand" : "text-ink-muted"}>
                    {item.icon(active)}
                  </span>
                  <span>{item.label}</span>
                </span>
                {count !== null && (
                  <span
                    className={`tabular-nums rounded-md px-1.5 py-0.5 text-xs ${
                      active
                        ? "bg-white text-brand shadow-2xs"
                        : "bg-subtle text-ink-secondary"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-hairline p-4">
          <div className="rounded-lg bg-subtle/80 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span
                className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${modeMeta.badgeClass}`}
              >
                {statusFeedback ?? modeMeta.label}
              </span>
              <span className="text-[10px] text-ink-muted">ブラウザ内保存</span>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-ink-secondary">
              <span>USD/JPY</span>
              {editingFx ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitFxEdit();
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    id="desktop-fx-input"
                    type="number"
                    step="0.1"
                    min="50"
                    max="500"
                    value={fxDraft}
                    onChange={(e) => setFxDraft(e.target.value)}
                    onBlur={commitFxEdit}
                    autoFocus
                    className="tabular-nums w-16 rounded border border-brand bg-card px-1.5 py-0.5 text-right text-xs font-semibold text-ink focus:outline-none"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  id="desktop-fx-edit"
                  onClick={startFxEdit}
                  title="クリックして参考為替レートを変更"
                  className="tabular-nums font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                >
                  ¥{usdJpyRate.toFixed(2)}
                </button>
              )}
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-hairline pt-2.5 text-[11px]">
              <button
                type="button"
                id="desktop-clear-all"
                onClick={requestClear}
                className="font-medium text-ink-secondary underline-offset-2 hover:text-loss hover:underline"
              >
                全データクリア
              </button>
              <button
                type="button"
                id="desktop-reset-poc"
                onClick={requestReset}
                className="font-medium text-brand underline-offset-2 hover:underline"
              >
                サンプル復元
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-hairline bg-card/95 px-4 backdrop-blur md:hidden">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-[11px] font-bold text-white">
            KL
          </span>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-tight text-ink">
              Kabu Log Folio
            </div>
            <div className="text-[10px] text-ink-muted">
              {statusFeedback ?? modeMeta.label}
            </div>
          </div>
        </Link>
        <button
          type="button"
          id="mobile-open-settings"
          onClick={() => {
            setFxDraft(usdJpyRate.toFixed(2));
            setMobileSettingsOpen(true);
          }}
          aria-label="データ管理・為替設定を開く"
          className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-medium text-ink-secondary active:bg-subtle"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4 text-ink-muted"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
          </svg>
          <span>設定</span>
        </button>
      </header>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="モバイルメニュー"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-card/95 backdrop-blur md:hidden"
      >
        <div className="grid h-16 grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                id={`mobile-${item.id}`}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                  active ? "text-brand font-semibold" : "text-ink-muted"
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 h-0.5 w-10 rounded-b-full bg-brand"
                    aria-hidden="true"
                  />
                )}
                {item.icon(active)}
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Mobile Settings Sheet (keeps destructive actions safely tucked away) */}
      {mobileSettingsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-settings-title"
          className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-ink/35 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileSettingsOpen(false)}
        >
          <div
            className="pb-safe w-full rounded-t-2xl border border-hairline bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="mobile-settings-title"
                  className="text-base font-bold text-ink"
                >
                  データ管理・為替設定
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  すべてのデータはブラウザ内（localStorage）に保存されています
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileSettingsOpen(false)}
                aria-label="閉じる"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-xl bg-subtle/70 px-3.5 py-2.5 text-xs">
              <span className="text-ink-secondary">現在のデータ状態</span>
              <span
                className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${modeMeta.badgeClass}`}
              >
                {modeMeta.label}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitFxEdit();
                flashStatus("為替レート更新");
                setMobileSettingsOpen(false);
              }}
              className="mt-3 rounded-xl border border-hairline p-3.5"
            >
              <label
                htmlFor="mobile-fx-input"
                className="block text-xs font-semibold text-ink-secondary"
              >
                参考為替レート（USD/JPY）
              </label>
              <div className="mt-2 flex items-center gap-2">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-xs font-semibold text-ink-muted">
                    ¥
                  </span>
                  <input
                    id="mobile-fx-input"
                    type="number"
                    step="0.1"
                    min="50"
                    max="500"
                    value={fxDraft}
                    onChange={(e) => setFxDraft(e.target.value)}
                    className="tabular-nums w-full rounded-lg border border-hairline bg-card py-2 pr-3 pl-7 text-sm font-semibold text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  保存
                </button>
              </div>
            </form>

            <div className="mt-4 space-y-2 border-t border-hairline pt-4">
              <div className="text-[11px] font-semibold text-ink-muted">
                データリセット（確認ダイアログが表示されます）
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  id="mobile-reset-poc"
                  onClick={requestReset}
                  className="rounded-lg border border-brand/30 bg-brand-soft/60 px-3 py-2.5 text-xs font-semibold text-brand active:bg-brand-soft"
                >
                  サンプルを復元
                </button>
                <button
                  type="button"
                  id="mobile-clear-all"
                  onClick={requestClear}
                  className="rounded-lg border border-rose-200 bg-loss-bg px-3 py-2.5 text-xs font-semibold text-loss active:opacity-85"
                >
                  全データクリア
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Destructive Actions */}
      {confirmAction && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-action-title"
          aria-describedby="confirm-action-desc"
          className="fixed inset-0 z-[60] flex items-center justify-center overscroll-contain bg-ink/45 p-4 backdrop-blur-[1px]"
          onClick={() => setConfirmAction(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-hairline bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                  confirmAction === "clear"
                    ? "bg-loss-bg text-loss"
                    : "bg-amber-50 text-amber-700"
                }`}
                aria-hidden="true"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-5 w-5"
                >
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              </div>
              <div className="min-w-0">
                <h2
                  id="confirm-action-title"
                  className="text-base font-bold text-ink"
                >
                  {confirmAction === "clear"
                    ? "全データをクリアしますか？"
                    : "サンプルデータに復元しますか？"}
                </h2>
                <p
                  id="confirm-action-desc"
                  className="mt-1.5 text-xs leading-relaxed text-ink-secondary"
                >
                  {confirmAction === "clear"
                    ? "ブラウザ内に保存されている保有銘柄・売買記録・配当データ・インポート履歴がすべて削除されます。この操作は取り消せません。"
                    : "現在のデータを上書きして、初期のデモ用サンプルデータに戻します。"}
                </p>
                {hasRealData && (
                  <div className="tabular-nums mt-2.5 rounded-lg border border-rose-200 bg-loss-bg/70 px-3 py-2 text-[11px] font-medium text-loss">
                    現在の実データ（保有 {holdings.length}件 / 売買{" "}
                    {trades.length}件 / 配当 {dividends.length}
                    件）が失われます。
                  </div>
                )}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                id="confirm-action-cancel"
                onClick={() => setConfirmAction(null)}
                className="rounded-lg border border-hairline bg-card px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-subtle"
              >
                キャンセル
              </button>
              <button
                type="button"
                id="confirm-action-submit"
                onClick={executeConfirmedAction}
                className={`rounded-lg px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 ${
                  confirmAction === "clear" ? "bg-loss" : "bg-brand"
                }`}
              >
                {confirmAction === "clear" ? "すべて削除する" : "サンプルを復元"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
