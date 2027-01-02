"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getAppVersionInfo, type DeployEnv } from "@/lib/app-version";
import { evaluateBackupReminder } from "@/lib/backup-reminder";
import { MAX_BACKUP_FILE_BYTES } from "@/lib/backup-validation";
import { useDriveSync } from "@/lib/drive-sync-context";
import { formatDateTimeJP } from "@/lib/format";
import { usePortfolio } from "@/lib/portfolio-context";
import type { ColorMode, DataMode, ThemeMode } from "@/lib/types";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { GenerationSnapshotList } from "./generation-snapshot-list";
import { GoogleDriveSyncPanel } from "./google-drive-sync-panel";

const APP_VERSION_INFO = getAppVersionInfo();
const CLIENT_BOOT_MS = typeof window !== "undefined" ? Date.now() : 0;
const noopSubscribe = () => () => {};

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
    label: "保有銘柄・ウォッチ",
    shortLabel: "保有",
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
    href: "/analytics",
    label: "分析・NISA・損益",
    shortLabel: "分析",
    id: "nav-analytics",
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
        <line x1="18" y1="20" x2="18" y2="10" />
        <line x1="12" y1="20" x2="12" y2="4" />
        <line x1="6" y1="20" x2="6" y2="14" />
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
    shortLabel: "売買",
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

const DEPLOY_ENV_BADGE_CLASS: Record<DeployEnv, string> = {
  production: "border-emerald-200 bg-gain-bg text-gain",
  preview: "border-amber-200 bg-amber-50 text-amber-800",
  development: "border-brand/30 bg-brand-soft text-brand",
};

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "自動" },
  { value: "light", label: "ライト" },
  { value: "dark", label: "ダーク" },
];

const COLOR_MODE_OPTIONS: { value: ColorMode; label: string; hint: string }[] =
  [
    { value: "default", label: "緑↑赤↓", hint: "上昇=緑・下落=赤" },
    { value: "jp", label: "赤↑青↓", hint: "上昇=赤・下落=青（日本式）" },
    { value: "cvd", label: "青↑橙↓", hint: "色覚多様性に配慮（上昇=青・下落=橙）" },
  ];

type ConfirmAction = "clear" | "reset" | null;

function EyeIcon({ hidden }: { hidden: boolean }) {
  return hidden ? (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  ) : (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const {
    holdings,
    trades,
    dividends,
    symbolNotes,
    watchlist,
    usdJpyRate,
    lastJsonBackupAt,
    backupReminderDismissedAt,
    lastPortfolioMutationAt,
    unsavedChangeCount,
    unsavedChangeSummary,
    privacyMode,
    themeMode,
    colorMode,
    dataMode,
    setUsdJpyRate,
    togglePrivacyMode,
    setThemeMode,
    setColorMode,
    exportBackupJson,
    importBackupJson,
    dismissBackupReminder,
    clearAllData,
    resetDemoData,
  } = usePortfolio();
  const {
    syncEnabled: driveSyncEnabled,
    status: driveSyncStatus,
    disconnectSync,
  } = useDriveSync();

  const driveBadge = !driveSyncEnabled
    ? null
    : driveSyncStatus === "error"
      ? { label: "Driveエラー", className: "bg-loss-bg text-loss" }
      : driveSyncStatus === "syncing"
        ? { label: "Drive同期中", className: "bg-brand-soft text-brand" }
        : { label: "Drive同期ON", className: "bg-gain-bg text-gain" };

  const clientNowMs = useSyncExternalStore(
    noopSubscribe,
    () => CLIENT_BOOT_MS,
    () => 0,
  );

  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [editingFx, setEditingFx] = useState(false);
  const [fxDraft, setFxDraft] = useState("");
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);

  const closeMobileSettings = useCallback(() => {
    setMobileSettingsOpen(false);
  }, []);

  const closeBackupModal = useCallback(() => {
    setBackupModalOpen(false);
  }, []);

  const closeConfirmAction = useCallback(() => {
    setConfirmAction(null);
  }, []);

  useBodyScrollLock(mobileSettingsOpen, closeMobileSettings);
  useBodyScrollLock(backupModalOpen, closeBackupModal);
  useBodyScrollLock(confirmAction !== null, closeConfirmAction);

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

  const openBackupModal = () => {
    setMobileSettingsOpen(false);
    setBackupFeedback(null);
    setBackupModalOpen(true);
  };

  const handleExportBackup = () => {
    const json = exportBackupJson();
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kabu-log-folio-backup-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupFeedback({
      tone: "success",
      text: `バックアップファイル（kabu-log-folio-backup-${today}.json）を保存しました。`,
    });
    flashStatus("バックアップ保存");
  };

  const handleImportBackupFile = async (file: File) => {
    setBackupFeedback(null);
    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setBackupFeedback({
        tone: "error",
        text: "バックアップファイルサイズが10MBの上限を超えています。",
      });
      return;
    }
    try {
      const text = await file.text();
      const result = importBackupJson(text);
      if (result.ok) {
        const extras: string[] = [];
        if (result.counts.restoredSettings) extras.push("設定含む");
        if (result.counts.viewStateCount > 0) {
          extras.push(`表示設定 ${result.counts.viewStateCount}件`);
        }
        const suffix = extras.length > 0 ? ` / ${extras.join(" / ")}` : "";
        setBackupFeedback({
          tone: "success",
          text: `復元しました（保有 ${result.counts.holdings}件 / ウォッチ ${result.counts.watchlist}件 / 売買 ${result.counts.trades}件 / 配当 ${result.counts.dividends}件 / 銘柄メモ ${result.counts.symbolNotes}件${suffix}）。`,
        });
        flashStatus("バックアップ復元");
      } else {
        setBackupFeedback({ tone: "error", text: result.error });
      }
    } catch {
      setBackupFeedback({
        tone: "error",
        text: "ファイルの読み込みに失敗しました。",
      });
    }
  };

  const executeConfirmedAction = async () => {
    const action = confirmAction;
    setConfirmAction(null);
    if (action === "clear") {
      if (driveSyncEnabled || driveSyncStatus === "syncing") {
        try {
          await disconnectSync();
        } catch {
          // Ignore token revoke errors so local deletion still completes
        }
      }
      clearAllData({ clearSnapshots: true });
      flashStatus("全クリア済");
    } else if (action === "reset") {
      resetDemoData();
      flashStatus("サンプル復元");
    }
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
    (holdings.length > 0 ||
      trades.length > 0 ||
      dividends.length > 0 ||
      watchlist.length > 0);
  const noteCount = Object.keys(symbolNotes).length;

  const backupReminder = evaluateBackupReminder({
    clientNowMs,
    hasRealData,
    lastJsonBackupAt,
    backupReminderDismissedAt,
    lastPortfolioMutationAt,
    unsavedChangeCount,
    unsavedChangeSummary,
  });

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:border-r md:border-hairline md:bg-card">
        <div className="flex h-16 items-center justify-between gap-2 border-b border-hairline px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand text-xs font-bold tracking-tight text-white">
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
          <button
            type="button"
            id="desktop-privacy-toggle"
            onClick={togglePrivacyMode}
            title={
              privacyMode
                ? "金額マスク中（クリックで表示）"
                : "金額を隠す（プライバシーモード）"
            }
            aria-pressed={privacyMode}
            aria-label={
              privacyMode ? "金額マスクを解除" : "金額をマスク（プライバシーモード）"
            }
            className={`rounded-lg border p-1.5 transition-colors ${
              privacyMode
                ? "border-brand bg-brand-soft text-brand"
                : "border-hairline bg-card text-ink-muted hover:bg-subtle hover:text-ink"
            }`}
          >
            <EyeIcon hidden={privacyMode} />
          </button>
        </div>

        <nav
          aria-label="メインメニュー"
          className="flex-1 space-y-1 overflow-y-auto px-3 py-4"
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
                        ? "bg-card text-brand shadow-2xs"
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

        <div className="border-t border-hairline p-3.5">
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

            {/* Theme Switcher */}
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-ink-secondary">テーマ</span>
              <div
                role="group"
                aria-label="表示テーマ"
                className="inline-flex rounded-md border border-hairline bg-card p-0.5 text-[10px]"
              >
                {THEME_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    id={`desktop-theme-${opt.value}`}
                    onClick={() => setThemeMode(opt.value)}
                    className={`rounded px-1.5 py-0.5 font-semibold transition-colors ${
                      themeMode === opt.value
                        ? "bg-brand text-white"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Gain/Loss Color Switcher */}
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-ink-secondary">損益色</span>
              <div
                role="group"
                aria-label="損益の配色"
                className="inline-flex rounded-md border border-hairline bg-card p-0.5 text-[10px]"
              >
                {COLOR_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    id={`desktop-color-${opt.value}`}
                    title={opt.hint}
                    onClick={() => setColorMode(opt.value)}
                    className={`rounded px-1.5 py-0.5 font-semibold transition-colors ${
                      colorMode === opt.value
                        ? "bg-brand text-white"
                        : "text-ink-secondary hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Backup / Cloud Sync Button */}
            <button
              type="button"
              id="desktop-open-backup"
              onClick={openBackupModal}
              className={`mt-2.5 flex w-full flex-wrap items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                unsavedChangeCount > 0
                  ? "border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100/80"
                  : "border-hairline bg-card text-ink-secondary hover:border-brand hover:bg-brand-soft hover:text-brand"
              }`}
            >
              <span>バックアップ / クラウド同期</span>
              {driveBadge && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold ${driveBadge.className}`}
                >
                  {driveBadge.label}
                </span>
              )}
              {unsavedChangeCount > 0 && (
                <span className="tabular-nums rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] leading-none font-bold text-white">
                  未保存 {unsavedChangeCount}
                </span>
              )}
            </button>

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-hairline pt-2 text-[11px]">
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

            <div
              id="desktop-app-version"
              className="mt-2.5 border-t border-hairline pt-2 text-[10px] text-ink-muted"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-mono tabular-nums text-ink-secondary">
                  <span className="font-semibold text-ink">
                    {APP_VERSION_INFO.versionLabel}
                  </span>
                  {APP_VERSION_INFO.commitSha && (
                    <span className="truncate">
                      #{APP_VERSION_INFO.commitSha}
                    </span>
                  )}
                </div>
                <span
                  className={`inline-flex shrink-0 rounded border px-1.5 py-0.5 text-[9px] leading-none font-semibold ${DEPLOY_ENV_BADGE_CLASS[APP_VERSION_INFO.deployEnv]}`}
                >
                  {APP_VERSION_INFO.deployEnvLabel}
                </span>
              </div>
              {APP_VERSION_INFO.buildTimeLabel && (
                <div className="tabular-nums mt-1 text-[10px] text-ink-muted">
                  ビルド: {APP_VERSION_INFO.buildTimeLabel}
                </div>
              )}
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
              {statusFeedback ??
                (privacyMode ? `${modeMeta.label}・金額非表示` : modeMeta.label)}
            </div>
          </div>
        </Link>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            id="mobile-privacy-toggle"
            onClick={togglePrivacyMode}
            aria-pressed={privacyMode}
            aria-label={
              privacyMode ? "金額マスクを解除" : "金額を隠す（プライバシーモード）"
            }
            className={`inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors ${
              privacyMode
                ? "border-brand bg-brand-soft text-brand"
                : "border-hairline bg-card text-ink-secondary active:bg-subtle"
            }`}
          >
            <EyeIcon hidden={privacyMode} />
          </button>
          <button
            type="button"
            id="mobile-open-settings"
            onClick={() => {
              setFxDraft(usdJpyRate.toFixed(2));
              setMobileSettingsOpen(true);
            }}
            aria-label="データ管理・為替・テーマ設定を開く"
            className="relative inline-flex items-center gap-1 rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-medium text-ink-secondary active:bg-subtle"
          >
            {unsavedChangeCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-card"
              />
            )}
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
        </div>
      </header>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-5 pb-24 sm:px-6 md:px-8 md:py-8">
          {backupReminder.show && (
            <div
              role="region"
              aria-label="バックアップリマインド"
              className="mb-5 flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/85 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="leading-relaxed">
                {backupReminder.reason === "unsaved_changes" ? (
                  <>
                    <span className="font-bold">
                      未バックアップの変更があります（{backupReminder.unsavedChangeCount}件
                      {backupReminder.unsavedChangeSummary
                        ? `・最新: ${backupReminder.unsavedChangeSummary}`
                        : ""}
                      ）:
                    </span>{" "}
                    銘柄・ウォッチリストの変更内容を忘れないよう、設定・画面表示設定とあわせてJSON保存をおすすめします。
                  </>
                ) : (
                  <>
                    <span className="font-bold">ローカルデータのバックアップ推奨:</span>{" "}
                    {backupReminder.daysSinceBackup === null
                      ? "実データが登録されていますが、まだJSONバックアップが保存されていません。"
                      : `前回のJSONバックアップから ${backupReminder.daysSinceBackup}日 経過しています。`}{" "}
                    ブラウザのデータ消去や端末紛失に備えてJSON保存をおすすめします。
                  </>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  id="banner-export-backup"
                  onClick={handleExportBackup}
                  className="rounded-lg bg-brand px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-brand-hover"
                >
                  今すぐJSON保存
                </button>
                <button
                  type="button"
                  id="banner-open-snapshots"
                  onClick={openBackupModal}
                  className="rounded-lg border border-amber-300 bg-white/90 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-white"
                >
                  世代履歴
                </button>
                <button
                  type="button"
                  id="banner-dismiss-backup-reminder"
                  onClick={dismissBackupReminder}
                  className="rounded-lg px-2 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100/70"
                >
                  {backupReminder.reason === "unsaved_changes"
                    ? "あとで（次の変更まで非表示）"
                    : "あとで（7日間非表示）"}
                </button>
              </div>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="モバイルメニュー"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-hairline bg-card/95 backdrop-blur md:hidden"
      >
        <div className="grid h-16 grid-cols-6">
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
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors sm:text-[11px] ${
                  active ? "text-brand font-semibold" : "text-ink-muted"
                }`}
              >
                {active && (
                  <span
                    className="absolute top-0 h-0.5 w-8 rounded-b-full bg-brand"
                    aria-hidden="true"
                  />
                )}
                {item.icon(active)}
                <span className="truncate">{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Mobile Settings Sheet */}
      {mobileSettingsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-settings-title"
          className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] md:hidden"
          onClick={() => setMobileSettingsOpen(false)}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
          <div
            className="relative z-10 max-h-[min(100%,85dvh)] w-full overflow-y-auto rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl standalone:max-h-[min(100%,96dvh)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="mobile-settings-title"
                  className="text-base font-bold text-ink"
                >
                  設定・データ管理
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

            {/* Theme & Privacy Controls */}
            <div className="mt-3 grid grid-cols-1 gap-2.5 rounded-xl border border-hairline p-3.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink-secondary">
                  表示テーマ
                </span>
                <div className="inline-flex rounded-lg bg-subtle p-0.5">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setThemeMode(opt.value)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        themeMode === opt.value
                          ? "bg-card text-brand shadow-2xs"
                          : "text-ink-secondary"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-hairline pt-2.5">
                <span className="font-semibold text-ink-secondary">損益の配色</span>
                <div className="inline-flex rounded-lg bg-subtle p-0.5">
                  {COLOR_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      title={opt.hint}
                      onClick={() => setColorMode(opt.value)}
                      className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                        colorMode === opt.value
                          ? "bg-card text-brand shadow-2xs"
                          : "text-ink-secondary"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-hairline pt-2.5">
                <span className="font-semibold text-ink-secondary">
                  プライバシーモード（金額非表示）
                </span>
                <button
                  type="button"
                  onClick={togglePrivacyMode}
                  className={`rounded-lg border px-3 py-1 text-[11px] font-semibold ${
                    privacyMode
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-hairline bg-card text-ink-secondary"
                  }`}
                >
                  {privacyMode ? "ON（マスク中）" : "OFF"}
                </button>
              </div>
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

            <div className="mt-3">
              <button
                type="button"
                id="mobile-open-backup"
                onClick={openBackupModal}
                className={`flex w-full flex-wrap items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold ${
                  unsavedChangeCount > 0
                    ? "border-amber-300 bg-amber-50/80 text-amber-900"
                    : "border-brand/30 bg-brand-soft/60 text-brand"
                }`}
              >
                <span>バックアップ / Googleドライブ同期</span>
                {driveBadge && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold ${driveBadge.className}`}
                  >
                    {driveBadge.label}
                  </span>
                )}
                {unsavedChangeCount > 0 && (
                  <span className="tabular-nums rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] leading-none font-bold text-white">
                    未保存 {unsavedChangeCount}件
                  </span>
                )}
              </button>
            </div>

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

            <div
              id="mobile-app-version"
              className="mt-4 rounded-xl border border-hairline bg-subtle/60 p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  アプリ・デプロイ情報
                </span>
                <span
                  className={`inline-flex shrink-0 rounded border px-1.5 py-0.5 text-[10px] leading-none font-semibold ${DEPLOY_ENV_BADGE_CLASS[APP_VERSION_INFO.deployEnv]}`}
                >
                  {APP_VERSION_INFO.deployEnvLabel}
                </span>
              </div>
              <dl className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">バージョン</dt>
                  <dd className="tabular-nums font-mono font-semibold text-ink">
                    {APP_VERSION_INFO.versionLabel}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">コミット</dt>
                  <dd className="font-mono text-ink-secondary">
                    {APP_VERSION_INFO.commitSha
                      ? `#${APP_VERSION_INFO.commitSha}`
                      : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-ink-muted">ビルド日時</dt>
                  <dd className="tabular-nums text-ink-secondary">
                    {APP_VERSION_INFO.buildTimeLabel || "—"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* JSON Backup / Restore & Google Drive Sync Modal */}
      {backupModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="backup-modal-title"
          className="fixed inset-0 z-50 flex h-dvh items-end justify-center overflow-hidden overscroll-contain pt-[calc(env(safe-area-inset-top,0px)+1rem)] max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] sm:items-center sm:p-4"
          onClick={() => setBackupModalOpen(false)}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/40" />
          <div
            className="relative z-10 isolate max-h-[min(100%,85dvh)] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-hairline bg-card px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-xl max-sm:standalone:max-h-[min(100%,96dvh)] sm:max-h-[90dvh] sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2
                  id="backup-modal-title"
                  className="text-base font-bold text-ink"
                >
                  バックアップ / Googleドライブ同期
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                  保有・ウォッチ・売買・配当・メモ・各種設定（テーマ/プライバシー/NISA枠等）・画面表示設定のJSON保存とIndexedDB世代復元、および任意のGoogleドライブ（appDataFolder）同期を行えます。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBackupModalOpen(false)}
                aria-label="閉じる"
                className="rounded-lg p-1.5 text-ink-muted hover:bg-subtle hover:text-ink"
              >
                ✕
              </button>
            </div>

            <div className="mt-4">
              <GoogleDriveSyncPanel />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas/70 px-3 py-2 text-[11px]">
              <span className="text-ink-secondary">最終JSONバックアップ</span>
              <span className="tabular-nums font-semibold text-ink">
                {lastJsonBackupAt
                  ? formatDateTimeJP(lastJsonBackupAt)
                  : "未実施"}
              </span>
            </div>

            {unsavedChangeCount > 0 && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-950">
                <span className="font-semibold">
                  未バックアップの変更: {unsavedChangeCount}件
                  {unsavedChangeSummary ? `（最新: ${unsavedChangeSummary}）` : ""}
                </span>
                <span className="text-[10px] text-amber-800">
                  JSON保存で解消
                </span>
              </div>
            )}

            <div className="tabular-nums mt-3 grid grid-cols-3 gap-2 rounded-xl bg-subtle/70 p-3 text-xs sm:grid-cols-5">
              <div>
                <div className="text-[10px] text-ink-muted">保有</div>
                <div className="font-bold text-ink">{holdings.length}件</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted">ウォッチ</div>
                <div className="font-bold text-ink">{watchlist.length}件</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted">売買記録</div>
                <div className="font-bold text-ink">{trades.length}件</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted">配当履歴</div>
                <div className="font-bold text-ink">{dividends.length}件</div>
              </div>
              <div>
                <div className="text-[10px] text-ink-muted">銘柄メモ</div>
                <div className="font-bold text-ink">{noteCount}件</div>
              </div>
            </div>

            {backupFeedback && (
              <div
                role="status"
                className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                  backupFeedback.tone === "success"
                    ? "border-emerald-200 bg-gain-bg text-gain"
                    : "border-rose-200 bg-loss-bg text-loss"
                }`}
              >
                {backupFeedback.text}
              </div>
            )}

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                id="btn-export-backup-json"
                onClick={handleExportBackup}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover"
              >
                JSONファイルとしてバックアップ保存
              </button>

              <input
                ref={backupInputRef}
                id="backup-json-file-input"
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.currentTarget.value = "";
                  if (file) {
                    void handleImportBackupFile(file);
                  }
                }}
              />
              <label
                htmlFor="backup-json-file-input"
                id="btn-import-backup-json"
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-hairline bg-card px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
              >
                バックアップJSONから復元（上書き）
              </label>
            </div>

            <div className="mt-4">
              <GenerationSnapshotList
                onRestored={() => flashStatus("世代復元")}
              />
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-ink-muted">
              ※ 通常は端末内（localStorage / IndexedDB）にのみ保存されます。Googleドライブ同期をONにした場合のみ、ご自身のGoogleドライブのアプリ専用領域（appDataFolder）と同期します。
            </p>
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
          className="fixed inset-0 z-[60] flex items-center justify-center overscroll-contain p-4"
          onClick={() => setConfirmAction(null)}
        >
          <div aria-hidden="true" className="fixed inset-0 bg-ink/45" />
          <div
            className="relative z-10 w-full max-w-sm rounded-2xl border border-hairline bg-card p-5 shadow-xl"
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
                    ? "ブラウザ内に保存されている保有銘柄・売買記録・配当データ・メモ・表示設定・ローカル世代履歴（IndexedDB）がすべて削除されます（Googleドライブ同期が有効な場合はこの端末の連携も解除され、クラウド上のバックアップは保護されます）。この操作は取り消せません。"
                    : "現在のデータを上書きして、初期のデモ用サンプルデータに戻します。"}
                </p>
                {hasRealData && (
                  <div className="tabular-nums mt-2.5 rounded-lg border border-rose-200 bg-loss-bg/70 px-3 py-2 text-[11px] font-medium text-loss">
                    現在の実データ（保有 {holdings.length}件 / 売買{" "}
                    {trades.length}件 / 配当 {dividends.length}
                    件）が失われます。事前にJSONバックアップを保存することをおすすめします。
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
