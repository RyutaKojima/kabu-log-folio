"use client";

import { useState } from "react";
import { useDriveSync } from "@/lib/drive-sync-context";
import { formatDateTimeJP } from "@/lib/format";

export function GoogleDriveSyncPanel() {
  const {
    syncEnabled,
    configured,
    status,
    lastSyncedAt,
    lastDirection,
    errorMessage,
    needsReauth,
    pendingPush,
    enableSync,
    disableSync,
    syncNow,
    reauthAndSync,
    disconnectSync,
  } = useDriveSync();

  const [disconnecting, setDisconnecting] = useState(false);

  const isSyncing = status === "syncing";

  const handleToggle = async () => {
    if (!configured || isSyncing || disconnecting) return;
    if (syncEnabled) {
      disableSync();
    } else {
      await enableSync();
    }
  };

  const handleDisconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    try {
      await disconnectSync();
    } finally {
      setDisconnecting(false);
    }
  };

  const statusBadge = (() => {
    if (!configured) {
      return {
        label: "未設定",
        className: "border-amber-200 bg-amber-50 text-amber-800",
      };
    }
    if (!syncEnabled) {
      return {
        label: "未連携（OFF）",
        className: "border-hairline bg-subtle text-ink-secondary",
      };
    }
    if (isSyncing) {
      return {
        label: "同期中...",
        className: "border-brand/30 bg-brand-soft text-brand",
      };
    }
    if (status === "error") {
      return {
        label: needsReauth ? "要再認証" : "同期エラー",
        className: "border-rose-200 bg-loss-bg text-loss",
      };
    }
    if (pendingPush) {
      return {
        label: "送信待機中...",
        className: "border-brand/30 bg-brand-soft text-brand",
      };
    }
    if (status === "synced" && lastSyncedAt) {
      return {
        label: "同期済み",
        className: "border-emerald-200 bg-gain-bg text-gain",
      };
    }
    return {
      label: "連携済み（待機中）",
      className: "border-hairline bg-subtle text-ink-secondary",
    };
  })();

  const directionLabel =
    lastDirection === "download"
      ? "クラウドから反映"
      : lastDirection === "upload"
        ? "クラウドへ保存"
        : lastDirection === "noop"
          ? "変更なし"
          : null;

  return (
    <section
      aria-labelledby="gdrive-sync-heading"
      className="rounded-xl border border-hairline bg-subtle/40 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id="gdrive-sync-heading"
              className="text-sm font-bold text-ink"
            >
              Googleドライブ同期（任意）
            </h3>
            <span
              className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadge.className}`}
            >
              {statusBadge.label}
            </span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
            Googleドライブのアプリ専用隠し領域（appDataFolder）に単一JSONとして自動同期します。OFFの間はGoogleへの読み込み・通信は一切行いません。
          </p>
        </div>

        <button
          type="button"
          id="gdrive-sync-toggle"
          role="switch"
          aria-checked={syncEnabled}
          aria-label="Googleドライブ同期を切り替え"
          disabled={!configured || isSyncing || disconnecting}
          onClick={() => void handleToggle()}
          className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/50 disabled:cursor-not-allowed disabled:opacity-50 ${
            syncEnabled
              ? "border-brand bg-brand"
              : "border-hairline bg-card"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-4 w-4 rounded-full shadow-xs transition-transform ${
              syncEnabled
                ? "translate-x-5 bg-white"
                : "translate-x-1 bg-ink-muted"
            }`}
          />
        </button>
      </div>

      {!configured && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] leading-relaxed text-amber-900"
        >
          <div className="font-semibold">
            GoogleクライアントIDが未設定のため、同期機能は無効です
          </div>
          <p className="mt-0.5">
            環境変数{" "}
            <code className="rounded bg-amber-100/90 px-1 py-0.5 font-mono text-[10px]">
              NEXT_PUBLIC_GOOGLE_CLIENT_ID
            </code>{" "}
            を設定してください（手順:{" "}
            <code className="rounded bg-amber-100/90 px-1 py-0.5 font-mono text-[10px]">
              docs/google-drive-sync-setup.md
            </code>
            ）。未設定でもローカル保存は問題なく動作します。
          </p>
        </div>
      )}

      {configured && (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-card px-3 py-2 text-[11px]">
            <span className="text-ink-secondary">最終同期時刻</span>
            <span className="tabular-nums font-semibold text-ink">
              {lastSyncedAt
                ? `${formatDateTimeJP(new Date(lastSyncedAt).toISOString())}${
                    directionLabel ? `（${directionLabel}）` : ""
                  }`
                : "未同期"}
            </span>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-loss-bg px-3 py-2 text-[11px] leading-relaxed text-loss"
            >
              <div>{errorMessage}</div>
              {needsReauth && syncEnabled && (
                <button
                  type="button"
                  id="gdrive-sync-reauth"
                  disabled={isSyncing}
                  onClick={() => void reauthAndSync()}
                  className="mt-2 rounded-md bg-brand px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
                >
                  再認証して同期
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              id="gdrive-sync-now"
              disabled={!syncEnabled || isSyncing || disconnecting}
              onClick={() => void syncNow()}
              className="flex-1 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSyncing ? "同期中..." : "今すぐ同期"}
            </button>

            {syncEnabled && (
              <button
                type="button"
                id="gdrive-sync-disconnect"
                disabled={isSyncing || disconnecting}
                onClick={() => void handleDisconnect()}
                className="rounded-lg border border-rose-200 bg-loss-bg px-3 py-2 text-xs font-semibold text-loss transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {disconnecting ? "解除中..." : "連携解除"}
              </button>
            )}
          </div>

          <p className="text-[10px] leading-relaxed text-ink-muted">
            ※ 連携を解除してもブラウザ内（localStorage）のローカルデータは消えません。競合時は更新日時が新しい方のデータで自動的に上書きします。
          </p>
        </div>
      )}
    </section>
  );
}
