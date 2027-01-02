import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DriveSyncEngine,
  resolveSyncConflict,
  type SyncStoragePort,
} from "@/lib/drive-sync-engine";
import { DriveSyncError, type DriveAuthAdapter } from "@/lib/google-auth";
import type {
  DriveClientAdapter,
  DriveSyncDocument,
} from "@/lib/google-drive-client";
import type { DriveSyncConfig } from "@/lib/storage-service";

function makeDoc(updatedAt: number, label = "data"): DriveSyncDocument {
  return {
    schemaVersion: 1,
    updatedAt,
    app: "kabu-log-folio",
    payload: {
      version: 1,
      app: "kabu-log-folio",
      exportedAt: new Date(updatedAt).toISOString(),
      data: {
        holdings: [],
        trades: [],
        dividends: [],
        dividendForecasts: {},
        symbolNotes: {
          [label]: { symbolKey: label, updatedAt: "2026-04-01" },
        },
        importHistory: [],
        usdJpyRate: 150,
        dataMode: "real",
      },
    },
  };
}

function createHarness(options?: {
  configured?: boolean;
  initialConfig?: Partial<DriveSyncConfig>;
  localDoc?: DriveSyncDocument;
  online?: boolean;
  debounceMs?: number;
}) {
  let config: DriveSyncConfig = {
    syncEnabled: false,
    lastSyncedAt: null,
    driveFileId: null,
    ...options?.initialConfig,
  };
  let localDoc = options?.localDoc ?? makeDoc(1_000, "local");
  let online = options?.online ?? true;
  const appliedDocs: DriveSyncDocument[] = [];

  const auth: DriveAuthAdapter = {
    isConfigured: vi.fn(() => options?.configured ?? true),
    getClientId: vi.fn(() =>
      options?.configured === false ? "" : "test-client-id",
    ),
    requestAccessToken: vi.fn(async () => "access-token-1"),
    clearAccessToken: vi.fn(),
    revokeAccessToken: vi.fn(async () => {}),
  };

  const driveClient: DriveClientAdapter = {
    findSyncFile: vi.fn(async () => null),
    downloadSyncFile: vi.fn(async () => makeDoc(2_000, "remote")),
    createSyncFile: vi.fn(async () => ({
      id: "created-file-id",
      name: "kabu-log-folio-data.json",
    })),
    updateSyncFile: vi.fn(async (_tok, fileId) => ({
      id: fileId,
      name: "kabu-log-folio-data.json",
    })),
  };

  const storage: SyncStoragePort = {
    getSyncConfig: vi.fn(() => ({ ...config })),
    setSyncConfig: vi.fn((patch) => {
      config = { ...config, ...patch };
      return { ...config };
    }),
    getSyncMeta: vi.fn(() => ({
      updatedAt: localDoc.updatedAt,
      schemaVersion: localDoc.schemaVersion,
    })),
  };

  const engine = new DriveSyncEngine({
    auth,
    driveClient,
    storage,
    getLocalDocument: () => localDoc,
    applyRemoteDocument: (doc) => {
      appliedDocs.push(doc);
      localDoc = doc;
      return { ok: true };
    },
    debounceMs: options?.debounceMs ?? 2500,
    isOnline: () => online,
    now: () => 50_000,
  });

  return {
    engine,
    auth,
    driveClient,
    storage,
    appliedDocs,
    getConfig: () => config,
    setOnline: (value: boolean) => {
      online = value;
    },
    setLocalDoc: (doc: DriveSyncDocument) => {
      localDoc = doc;
    },
  };
}

describe("resolveSyncConflict", () => {
  it("resolves based on updatedAt comparison", () => {
    expect(resolveSyncConflict(0, null)).toBe("upload_local");
    expect(resolveSyncConflict(1000, null)).toBe("upload_local");
    expect(resolveSyncConflict(1000, 2000)).toBe("apply_remote");
    expect(resolveSyncConflict(3000, 2000)).toBe("upload_local");
    expect(resolveSyncConflict(2000, 2000)).toBe("noop");
  });
});

describe("DriveSyncEngine", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not trigger auth or network calls while disabled", () => {
    const h = createHarness({ initialConfig: { syncEnabled: false } });
    h.engine.schedulePush();

    expect(h.engine.getSnapshot().syncEnabled).toBe(false);
    expect(h.engine.getSnapshot().status).toBe("disabled");
    expect(h.auth.requestAccessToken).not.toHaveBeenCalled();
    expect(h.driveClient.findSyncFile).not.toHaveBeenCalled();
  });

  it("uploads local data on initial sync when cloud file does not exist", async () => {
    const h = createHarness({
      localDoc: makeDoc(1_500, "local-first"),
    });

    const ok = await h.engine.enableSync();
    expect(ok).toBe(true);
    expect(h.driveClient.createSyncFile).toHaveBeenCalledTimes(1);
    expect(h.appliedDocs).toHaveLength(0);
    expect(h.getConfig()).toEqual({
      syncEnabled: true,
      lastSyncedAt: 50_000,
      driveFileId: "created-file-id",
    });
    expect(h.engine.getSnapshot()).toMatchObject({
      syncEnabled: true,
      status: "synced",
      lastDirection: "upload",
      lastSyncedAt: 50_000,
    });
  });

  it("pulls and applies cloud data when cloud updatedAt is newer", async () => {
    const remoteDoc = makeDoc(5_000, "remote-newer");
    const h = createHarness({
      localDoc: makeDoc(1_000, "local-older"),
      initialConfig: { syncEnabled: true },
    });
    vi.mocked(h.driveClient.findSyncFile).mockResolvedValue({
      id: "file-99",
      name: "kabu-log-folio-data.json",
    });
    vi.mocked(h.driveClient.downloadSyncFile).mockResolvedValue(remoteDoc);

    const ok = await h.engine.syncNow();
    expect(ok).toBe(true);
    expect(h.appliedDocs).toEqual([remoteDoc]);
    expect(h.driveClient.updateSyncFile).not.toHaveBeenCalled();
    expect(h.engine.getSnapshot().lastDirection).toBe("download");
  });

  it("uploads local data when local updatedAt is newer than cloud", async () => {
    const h = createHarness({
      localDoc: makeDoc(9_000, "local-newer"),
      initialConfig: { syncEnabled: true },
    });
    vi.mocked(h.driveClient.findSyncFile).mockResolvedValue({
      id: "file-99",
      name: "kabu-log-folio-data.json",
    });
    vi.mocked(h.driveClient.downloadSyncFile).mockResolvedValue(
      makeDoc(2_000, "remote-older"),
    );

    const ok = await h.engine.syncNow();
    expect(ok).toBe(true);
    expect(h.appliedDocs).toHaveLength(0);
    expect(h.driveClient.updateSyncFile).toHaveBeenCalledTimes(1);
    expect(h.engine.getSnapshot().lastDirection).toBe("upload");
  });

  it("does nothing when local and remote updatedAt are equal", async () => {
    const h = createHarness({
      localDoc: makeDoc(2_000, "same"),
      initialConfig: { syncEnabled: true },
    });
    vi.mocked(h.driveClient.findSyncFile).mockResolvedValue({
      id: "file-99",
      name: "kabu-log-folio-data.json",
    });
    vi.mocked(h.driveClient.downloadSyncFile).mockResolvedValue(
      makeDoc(2_000, "same"),
    );

    const ok = await h.engine.syncNow();
    expect(ok).toBe(true);
    expect(h.appliedDocs).toHaveLength(0);
    expect(h.driveClient.updateSyncFile).not.toHaveBeenCalled();
    expect(h.driveClient.createSyncFile).not.toHaveBeenCalled();
    expect(h.engine.getSnapshot().lastDirection).toBe("noop");
  });

  it("debounces rapid local edits into a single push and falls back to create on 404", async () => {
    vi.useFakeTimers();
    const h = createHarness({
      debounceMs: 2500,
      initialConfig: { syncEnabled: true, driveFileId: "deleted-file-id" },
    });
    vi.mocked(h.driveClient.updateSyncFile).mockRejectedValueOnce(
      new DriveSyncError("FILE_NOT_FOUND", "not found", 404),
    );

    h.engine.schedulePush();
    await vi.advanceTimersByTimeAsync(1000);
    h.engine.schedulePush();
    await vi.advanceTimersByTimeAsync(2499);

    expect(h.engine.getSnapshot().pendingPush).toBe(true);
    expect(h.driveClient.updateSyncFile).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(h.driveClient.updateSyncFile).toHaveBeenCalledTimes(1);
    expect(h.driveClient.createSyncFile).toHaveBeenCalledTimes(1);
    expect(h.getConfig().driveFileId).toBe("created-file-id");
    expect(h.engine.getSnapshot().status).toBe("synced");
  });

  it("handles TOKEN_EXPIRED, OFFLINE, and AUTH_CANCELLED safely", async () => {
    const h = createHarness({ initialConfig: { syncEnabled: true } });

    vi.mocked(h.driveClient.findSyncFile).mockRejectedValueOnce(
      new DriveSyncError("TOKEN_EXPIRED", "expired", 401),
    );
    expect(await h.engine.syncNow()).toBe(false);
    expect(h.auth.clearAccessToken).toHaveBeenCalledTimes(1);
    expect(h.engine.getSnapshot()).toMatchObject({
      status: "error",
      errorCode: "TOKEN_EXPIRED",
      needsReauth: true,
    });

    h.setOnline(false);
    expect(await h.engine.syncNow()).toBe(false);
    expect(h.engine.getSnapshot()).toMatchObject({
      status: "error",
      errorCode: "OFFLINE",
    });

    const hCancel = createHarness({ initialConfig: { syncEnabled: false } });
    vi.mocked(hCancel.auth.requestAccessToken).mockRejectedValueOnce(
      new DriveSyncError("AUTH_CANCELLED", "cancelled"),
    );
    expect(await hCancel.engine.enableSync()).toBe(false);
    expect(hCancel.getConfig().syncEnabled).toBe(false);
    expect(hCancel.engine.getSnapshot().status).toBe("disabled");
  });

  it("revokes token and resets sync config on disconnectSync without deleting local data", async () => {
    const localDoc = makeDoc(7_777, "keep-me");
    const h = createHarness({
      localDoc,
      initialConfig: {
        syncEnabled: true,
        lastSyncedAt: 12_345,
        driveFileId: "file-abc",
      },
    });

    await h.engine.disconnectSync();
    expect(h.auth.revokeAccessToken).toHaveBeenCalledTimes(1);
    expect(h.getConfig()).toEqual({
      syncEnabled: false,
      lastSyncedAt: null,
      driveFileId: null,
    });
    expect(h.engine.getSnapshot().status).toBe("disabled");
    expect(h.storage.getSyncMeta().updatedAt).toBe(7_777);
  });

  it("ignores in-flight download results after disconnectSync or disableSync", async () => {
    for (const cancelMode of ["disconnect", "disable"] as const) {
      let resolveDownload!: (doc: DriveSyncDocument) => void;
      const pendingDownload = new Promise<DriveSyncDocument>((resolve) => {
        resolveDownload = resolve;
      });

      const h = createHarness({
        localDoc: makeDoc(1_000, "local"),
        initialConfig: { syncEnabled: true, driveFileId: "file-99" },
      });
      vi.mocked(h.driveClient.findSyncFile).mockResolvedValue({
        id: "file-99",
        name: "kabu-log-folio-data.json",
      });
      vi.mocked(h.driveClient.downloadSyncFile).mockReturnValue(pendingDownload);

      const syncPromise = h.engine.syncNow();
      await vi.waitFor(() => {
        expect(h.driveClient.downloadSyncFile).toHaveBeenCalledTimes(1);
      });

      if (cancelMode === "disconnect") {
        await h.engine.disconnectSync();
      } else {
        h.engine.disableSync();
      }

      resolveDownload(makeDoc(9_999, "remote-should-not-apply"));
      const result = await syncPromise;

      expect(result).toBe(false);
      expect(h.appliedDocs).toHaveLength(0);
      expect(h.getConfig().syncEnabled).toBe(false);
      expect(h.engine.getSnapshot()).toMatchObject({
        syncEnabled: false,
        status: "disabled",
      });
    }
  });
});
