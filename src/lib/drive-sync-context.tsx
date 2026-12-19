"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  DriveSyncEngine,
  INITIAL_SERVER_DRIVE_SYNC_SNAPSHOT,
  type DriveSyncStatusSnapshot,
} from "./drive-sync-engine";
import { googleAuthAdapter } from "./google-auth";
import { googleDriveClientAdapter } from "./google-drive-client";
import { usePortfolio } from "./portfolio-context";
import {
  CURRENT_SCHEMA_VERSION,
  storageService,
} from "./storage-service";

interface DriveSyncContextValue extends DriveSyncStatusSnapshot {
  enableSync: () => Promise<boolean>;
  disableSync: () => void;
  syncNow: () => Promise<boolean>;
  reauthAndSync: () => Promise<boolean>;
  disconnectSync: () => Promise<void>;
}

const DriveSyncContext = createContext<DriveSyncContextValue | null>(null);

export function DriveSyncProvider({ children }: { children: ReactNode }) {
  const { getCurrentBackupPayload, applyRemoteSyncPayload } = usePortfolio();

  const [engine] = useState(
    () =>
      new DriveSyncEngine({
        auth: googleAuthAdapter,
        driveClient: googleDriveClientAdapter,
        storage: storageService,
        getLocalDocument: () => {
          const meta = storageService.getSyncMeta();
          return {
            schemaVersion: meta.schemaVersion || CURRENT_SCHEMA_VERSION,
            updatedAt: meta.updatedAt,
            app: "kabu-log-folio",
            payload: getCurrentBackupPayload(),
          };
        },
        applyRemoteDocument: (doc) =>
          applyRemoteSyncPayload(doc.payload, doc.updatedAt),
        debounceMs: 2500,
      }),
  );

  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    () => INITIAL_SERVER_DRIVE_SYNC_SNAPSHOT,
  );

  useEffect(() => {
    const unsubscribe = storageService.subscribeLocalDataChange(() => {
      engine.schedulePush();
    });

    // Only attempt initial sync when explicitly opted in and configured.
    // When syncEnabled is false, no Google scripts or network requests occur.
    if (
      storageService.getSyncConfig().syncEnabled &&
      googleAuthAdapter.isConfigured()
    ) {
      void engine.syncNow({ interactive: false });
    }

    return () => {
      unsubscribe();
      engine.cancelPendingPush();
    };
  }, [engine]);

  const enableSync = useCallback(() => engine.enableSync(), [engine]);
  const disableSync = useCallback(() => engine.disableSync(), [engine]);
  const syncNow = useCallback(
    () => engine.syncNow({ interactive: true, prompt: "" }),
    [engine],
  );
  const reauthAndSync = useCallback(
    () => engine.syncNow({ interactive: true, prompt: "consent" }),
    [engine],
  );
  const disconnectSync = useCallback(() => engine.disconnectSync(), [engine]);

  const value = useMemo<DriveSyncContextValue>(
    () => ({
      ...snapshot,
      enableSync,
      disableSync,
      syncNow,
      reauthAndSync,
      disconnectSync,
    }),
    [snapshot, enableSync, disableSync, syncNow, reauthAndSync, disconnectSync],
  );

  return (
    <DriveSyncContext.Provider value={value}>
      {children}
    </DriveSyncContext.Provider>
  );
}

export function useDriveSync(): DriveSyncContextValue {
  const ctx = useContext(DriveSyncContext);
  if (!ctx) {
    throw new Error("useDriveSync must be used inside DriveSyncProvider");
  }
  return ctx;
}
