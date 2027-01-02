import {
  DriveSyncError,
  type DriveAuthAdapter,
  type DriveSyncErrorCode,
} from "./google-auth";
import type {
  DriveClientAdapter,
  DriveSyncDocument,
} from "./google-drive-client";
import type { DriveSyncConfig, StorageSyncMeta } from "./storage-service";

export type DriveSyncState =
  | "disabled"
  | "unconfigured"
  | "idle"
  | "syncing"
  | "synced"
  | "error";

export type SyncConflictResolution = "upload_local" | "apply_remote" | "noop";

export interface DriveSyncStatusSnapshot {
  syncEnabled: boolean;
  configured: boolean;
  status: DriveSyncState;
  lastSyncedAt: number | null;
  lastDirection: "upload" | "download" | "noop" | null;
  errorCode: DriveSyncErrorCode | null;
  errorMessage: string | null;
  needsReauth: boolean;
  pendingPush: boolean;
}

export interface SyncStoragePort {
  getSyncConfig: () => DriveSyncConfig;
  setSyncConfig: (patch: Partial<DriveSyncConfig>) => DriveSyncConfig;
  getSyncMeta: () => StorageSyncMeta;
}

export interface DriveSyncEngineOptions {
  auth: DriveAuthAdapter;
  driveClient: DriveClientAdapter;
  storage: SyncStoragePort;
  getLocalDocument: () => DriveSyncDocument;
  applyRemoteDocument: (doc: DriveSyncDocument) => {
    ok: boolean;
    error?: string;
  };
  debounceMs?: number;
  isOnline?: () => boolean;
  now?: () => number;
}

export interface SyncNowOptions {
  interactive?: boolean;
  prompt?: "" | "consent" | "select_account";
}

export function resolveSyncConflict(
  localUpdatedAt: number,
  remoteUpdatedAt: number | null,
): SyncConflictResolution {
  if (remoteUpdatedAt === null) return "upload_local";
  if (remoteUpdatedAt > localUpdatedAt) return "apply_remote";
  if (localUpdatedAt > remoteUpdatedAt) return "upload_local";
  return "noop";
}

function defaultIsOnline(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return true;
  }
  return navigator.onLine;
}

function toDriveSyncError(error: unknown): DriveSyncError {
  if (error instanceof DriveSyncError) {
    return error;
  }
  return new DriveSyncError(
    "API_ERROR",
    error instanceof Error
      ? error.message
      : "Googleドライブ同期中に予期しないエラーが発生しました。",
  );
}

export const INITIAL_SERVER_DRIVE_SYNC_SNAPSHOT: DriveSyncStatusSnapshot = {
  syncEnabled: false,
  configured: false,
  status: "disabled",
  lastSyncedAt: null,
  lastDirection: null,
  errorCode: null,
  errorMessage: null,
  needsReauth: false,
  pendingPush: false,
};

export class DriveSyncEngine {
  private readonly auth: DriveAuthAdapter;
  private readonly driveClient: DriveClientAdapter;
  private readonly storage: SyncStoragePort;
  private readonly getLocalDocument: () => DriveSyncDocument;
  private readonly applyRemoteDocument: (doc: DriveSyncDocument) => {
    ok: boolean;
    error?: string;
  };
  private readonly debounceMs: number;
  private readonly isOnline: () => boolean;
  private readonly now: () => number;

  private readonly listeners = new Set<() => void>();
  private snapshot: DriveSyncStatusSnapshot;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightSync: Promise<boolean> | null = null;
  private syncEpoch = 0;
  private disposed = false;

  private isStaleEpoch(epoch: number): boolean {
    return this.disposed || epoch !== this.syncEpoch;
  }

  constructor(options: DriveSyncEngineOptions) {
    this.auth = options.auth;
    this.driveClient = options.driveClient;
    this.storage = options.storage;
    this.getLocalDocument = options.getLocalDocument;
    this.applyRemoteDocument = options.applyRemoteDocument;
    this.debounceMs = options.debounceMs ?? 2500;
    this.isOnline = options.isOnline ?? defaultIsOnline;
    this.now = options.now ?? (() => Date.now());

    const configured = this.auth.isConfigured();
    const config = this.storage.getSyncConfig();
    const syncEnabled = configured && config.syncEnabled;

    this.snapshot = {
      syncEnabled,
      configured,
      status: !configured
        ? "unconfigured"
        : syncEnabled
          ? config.lastSyncedAt
            ? "synced"
            : "idle"
          : "disabled",
      lastSyncedAt: config.lastSyncedAt,
      lastDirection: null,
      errorCode: null,
      errorMessage: null,
      needsReauth: false,
      pendingPush: false,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DriveSyncStatusSnapshot => {
    return this.snapshot;
  };

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }

  private updateSnapshot(patch: Partial<DriveSyncStatusSnapshot>): void {
    if (this.disposed) return;
    const next: DriveSyncStatusSnapshot = {
      ...this.snapshot,
      ...patch,
    };
    this.snapshot = next;
    this.emit();
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private handleError(
    error: unknown,
    options?: { revertEnableOnCancel?: boolean },
  ): void {
    const syncError = toDriveSyncError(error);

    if (syncError.code === "AUTH_CANCELLED" && options?.revertEnableOnCancel) {
      this.storage.setSyncConfig({ syncEnabled: false });
      this.updateSnapshot({
        syncEnabled: false,
        status: "disabled",
        errorCode: null,
        errorMessage: syncError.message,
        needsReauth: false,
        pendingPush: false,
      });
      return;
    }

    if (
      syncError.code === "TOKEN_EXPIRED" ||
      syncError.code === "AUTH_REQUIRED"
    ) {
      this.auth.clearAccessToken();
      this.updateSnapshot({
        status: "error",
        errorCode: syncError.code,
        errorMessage: syncError.message,
        needsReauth: true,
        pendingPush: false,
      });
      return;
    }

    this.updateSnapshot({
      status: "error",
      errorCode: syncError.code,
      errorMessage: syncError.message,
      needsReauth: syncError.code === "AUTH_CANCELLED",
      pendingPush: false,
    });
  }

  private async uploadDocumentWithFallback(
    accessToken: string,
    existingFileId: string | null,
    doc: DriveSyncDocument,
  ): Promise<string> {
    if (existingFileId) {
      try {
        const updated = await this.driveClient.updateSyncFile(
          accessToken,
          existingFileId,
          doc,
        );
        return updated.id;
      } catch (error) {
        if (error instanceof DriveSyncError && error.code === "FILE_NOT_FOUND") {
          const created = await this.driveClient.createSyncFile(
            accessToken,
            doc,
          );
          return created.id;
        }
        throw error;
      }
    }

    const created = await this.driveClient.createSyncFile(accessToken, doc);
    return created.id;
  }

  async syncNow(options?: SyncNowOptions): Promise<boolean> {
    if (!this.auth.isConfigured()) {
      this.updateSnapshot({
        configured: false,
        syncEnabled: false,
        status: "unconfigured",
        errorCode: "NOT_CONFIGURED",
        errorMessage:
          "NEXT_PUBLIC_GOOGLE_CLIENT_ID が設定されていないため、同期を利用できません。",
        needsReauth: false,
      });
      return false;
    }

    if (this.inFlightSync) {
      return this.inFlightSync;
    }

    this.clearDebounceTimer();

    const epoch = this.syncEpoch;
    const run = async (): Promise<boolean> => {
      if (!this.isOnline()) {
        if (this.isStaleEpoch(epoch)) return false;
        this.updateSnapshot({
          status: "error",
          errorCode: "OFFLINE",
          errorMessage:
            "オフラインのため Google ドライブと同期できません。ローカル保存は継続しています。",
          pendingPush: false,
        });
        return false;
      }

      this.updateSnapshot({
        configured: true,
        status: "syncing",
        errorCode: null,
        errorMessage: null,
        needsReauth: false,
        pendingPush: false,
      });

      try {
        const accessToken = await this.auth.requestAccessToken({
          prompt: options?.prompt ?? "",
          forceRefresh: options?.interactive === true && options?.prompt === "consent",
        });
        if (this.isStaleEpoch(epoch)) return false;

        const remoteMeta = await this.driveClient.findSyncFile(accessToken);
        if (this.isStaleEpoch(epoch)) return false;

        const localDoc = this.getLocalDocument();
        let remoteDoc: DriveSyncDocument | null = null;

        if (remoteMeta) {
          try {
            remoteDoc = await this.driveClient.downloadSyncFile(
              accessToken,
              remoteMeta.id,
            );
          } catch (error) {
            if (
              error instanceof DriveSyncError &&
              error.code === "FILE_NOT_FOUND"
            ) {
              remoteDoc = null;
            } else {
              throw error;
            }
          }
          if (this.isStaleEpoch(epoch)) return false;
        }

        const resolution = resolveSyncConflict(
          localDoc.updatedAt,
          remoteDoc ? remoteDoc.updatedAt : null,
        );

        let finalFileId: string | null = remoteMeta?.id ?? null;

        if (resolution === "apply_remote" && remoteDoc) {
          if (this.isStaleEpoch(epoch)) return false;
          const applyResult = this.applyRemoteDocument(remoteDoc);
          if (!applyResult.ok) {
            throw new DriveSyncError(
              "API_ERROR",
              applyResult.error ||
                "クラウドの同期データをローカルに反映できませんでした。",
            );
          }
        } else if (resolution === "upload_local") {
          if (this.isStaleEpoch(epoch)) return false;
          finalFileId = await this.uploadDocumentWithFallback(
            accessToken,
            remoteMeta?.id ?? null,
            localDoc,
          );
          if (this.isStaleEpoch(epoch)) return false;
        }

        if (this.isStaleEpoch(epoch)) return false;

        const syncedAt = this.now();
        this.storage.setSyncConfig({
          syncEnabled: true,
          lastSyncedAt: syncedAt,
          driveFileId: finalFileId,
        });

        this.updateSnapshot({
          syncEnabled: true,
          configured: true,
          status: "synced",
          lastSyncedAt: syncedAt,
          lastDirection:
            resolution === "apply_remote"
              ? "download"
              : resolution === "upload_local"
                ? "upload"
                : "noop",
          errorCode: null,
          errorMessage: null,
          needsReauth: false,
          pendingPush: false,
        });
        return true;
      } catch (error) {
        if (this.isStaleEpoch(epoch)) return false;
        this.handleError(error, {
          revertEnableOnCancel: options?.interactive === true && !this.storage.getSyncConfig().syncEnabled,
        });
        return false;
      }
    };

    const syncPromise = run().finally(() => {
      if (this.inFlightSync === syncPromise) {
        this.inFlightSync = null;
      }
    });
    this.inFlightSync = syncPromise;

    return syncPromise;
  }

  private async pushLocal(): Promise<boolean> {
    const startEpoch = this.syncEpoch;
    if (this.inFlightSync) {
      await this.inFlightSync;
    }
    if (this.isStaleEpoch(startEpoch)) return false;
    if (!this.auth.isConfigured() || !this.storage.getSyncConfig().syncEnabled) {
      this.updateSnapshot({ pendingPush: false });
      return false;
    }

    if (!this.isOnline()) {
      this.updateSnapshot({
        status: "error",
        errorCode: "OFFLINE",
        errorMessage:
          "オフラインのため変更を Google ドライブへ送信できませんでした。ローカルには保存済みです。",
        pendingPush: false,
      });
      return false;
    }

    const epoch = this.syncEpoch;
    const run = async (): Promise<boolean> => {
      this.updateSnapshot({
        status: "syncing",
        errorCode: null,
        errorMessage: null,
        needsReauth: false,
        pendingPush: false,
      });

      try {
        const accessToken = await this.auth.requestAccessToken({ prompt: "" });
        if (this.isStaleEpoch(epoch)) return false;

        const localDoc = this.getLocalDocument();
        let targetFileId = this.storage.getSyncConfig().driveFileId;

        if (!targetFileId) {
          const found = await this.driveClient.findSyncFile(accessToken);
          if (this.isStaleEpoch(epoch)) return false;
          targetFileId = found?.id ?? null;
        }

        if (this.isStaleEpoch(epoch)) return false;
        const savedFileId = await this.uploadDocumentWithFallback(
          accessToken,
          targetFileId,
          localDoc,
        );
        if (this.isStaleEpoch(epoch)) return false;

        const syncedAt = this.now();
        this.storage.setSyncConfig({
          lastSyncedAt: syncedAt,
          driveFileId: savedFileId,
        });

        this.updateSnapshot({
          status: "synced",
          lastSyncedAt: syncedAt,
          lastDirection: "upload",
          errorCode: null,
          errorMessage: null,
          needsReauth: false,
          pendingPush: false,
        });
        return true;
      } catch (error) {
        if (this.isStaleEpoch(epoch)) return false;
        this.handleError(error);
        return false;
      }
    };

    const syncPromise = run().finally(() => {
      if (this.inFlightSync === syncPromise) {
        this.inFlightSync = null;
      }
    });
    this.inFlightSync = syncPromise;

    return syncPromise;
  }

  schedulePush(): void {
    if (this.disposed) return;
    if (!this.auth.isConfigured() || !this.storage.getSyncConfig().syncEnabled) {
      return;
    }

    this.clearDebounceTimer();
    this.updateSnapshot({ pendingPush: true });
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.pushLocal();
    }, this.debounceMs);
  }

  async enableSync(): Promise<boolean> {
    if (!this.auth.isConfigured()) {
      this.updateSnapshot({
        configured: false,
        syncEnabled: false,
        status: "unconfigured",
        errorCode: "NOT_CONFIGURED",
        errorMessage:
          "NEXT_PUBLIC_GOOGLE_CLIENT_ID が設定されていないため、Google ドライブ同期を有効にできません。",
      });
      return false;
    }

    this.updateSnapshot({
      syncEnabled: true,
      errorCode: null,
      errorMessage: null,
      needsReauth: false,
    });

    const epoch = this.syncEpoch;
    const ok = await this.syncNow({ interactive: true, prompt: "" });
    if (this.isStaleEpoch(epoch)) {
      return false;
    }
    if (!ok) {
      const currentConfig = this.storage.getSyncConfig();
      if (!currentConfig.syncEnabled && this.snapshot.syncEnabled) {
        // Keep opted-in on transient errors; AUTH_CANCELLED reverts snapshot.syncEnabled to false.
        this.storage.setSyncConfig({ syncEnabled: true });
      }
    }
    return ok;
  }

  disableSync(): void {
    this.syncEpoch += 1;
    this.inFlightSync = null;
    this.clearDebounceTimer();
    this.storage.setSyncConfig({ syncEnabled: false });
    this.updateSnapshot({
      syncEnabled: false,
      status: this.auth.isConfigured() ? "disabled" : "unconfigured",
      errorCode: null,
      errorMessage: null,
      needsReauth: false,
      pendingPush: false,
    });
  }

  async disconnectSync(): Promise<void> {
    this.syncEpoch += 1;
    this.inFlightSync = null;
    this.clearDebounceTimer();
    this.storage.setSyncConfig({
      syncEnabled: false,
      lastSyncedAt: null,
      driveFileId: null,
    });
    this.updateSnapshot({
      syncEnabled: false,
      status: this.auth.isConfigured() ? "disabled" : "unconfigured",
      lastSyncedAt: null,
      lastDirection: null,
      errorCode: null,
      errorMessage: null,
      needsReauth: false,
      pendingPush: false,
    });
    await this.auth.revokeAccessToken();
  }

  cancelPendingPush(): void {
    this.clearDebounceTimer();
    if (this.snapshot.pendingPush) {
      this.updateSnapshot({ pendingPush: false });
    }
  }

  dispose(): void {
    this.syncEpoch += 1;
    this.inFlightSync = null;
    this.disposed = true;
    this.clearDebounceTimer();
  }
}
