import type { ThemeMode } from "./types";

export const PORTFOLIO_STORAGE_KEY = "kabu-log-folio:poc:v2";
export const THEME_STORAGE_KEY = "kabu-log-folio:theme";
export const VIEW_STATE_STORAGE_PREFIX = "kabu-log-folio:view-state:";
export const SYNC_META_STORAGE_KEY = "kabu-log-folio:sync-meta:v1";
export const SYNC_CONFIG_STORAGE_KEY = "kabu-log-folio:sync-config:v1";
export const CURRENT_SCHEMA_VERSION = 1;

export interface StorageSyncMeta {
  updatedAt: number;
  schemaVersion: number;
}

export interface DriveSyncConfig {
  syncEnabled: boolean;
  lastSyncedAt: number | null;
  driveFileId: string | null;
}

export interface WritePortfolioOptions {
  touchUpdatedAt?: boolean;
  updatedAt?: number;
  source?: "local" | "remote";
}

export interface ViewStateWriteOptions {
  source?: "local" | "remote";
}

const DEFAULT_SYNC_CONFIG: DriveSyncConfig = {
  syncEnabled: false,
  lastSyncedAt: null,
  driveFileId: null,
};

type LocalDataChangeListener = (meta: StorageSyncMeta) => void;
const localDataChangeListeners = new Set<LocalDataChangeListener>();

function getLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function notifyLocalDataChange(meta: StorageSyncMeta): void {
  localDataChangeListeners.forEach((listener) => listener(meta));
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function hasNonSamplePortfolioData(storage: Storage): boolean {
  try {
    const raw = storage.getItem(PORTFOLIO_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { dataMode?: unknown };
    return Boolean(parsed && parsed.dataMode !== "sample");
  } catch {
    return false;
  }
}

function readLegacySyncMeta(storage: Storage): StorageSyncMeta {
  try {
    const raw = storage.getItem(PORTFOLIO_STORAGE_KEY);
    if (!raw) {
      return { updatedAt: 0, schemaVersion: CURRENT_SCHEMA_VERSION };
    }
    const parsed = JSON.parse(raw) as {
      dataMode?: unknown;
      lastPortfolioMutationAt?: unknown;
      lastQuotesUpdatedAt?: unknown;
    };
    // Keep fresh/sample browsers at 0 so they never overwrite newer cloud data.
    if (!parsed || parsed.dataMode === "sample") {
      return { updatedAt: 0, schemaVersion: CURRENT_SCHEMA_VERSION };
    }
    const fallbackMs =
      parseTimestampMs(parsed.lastPortfolioMutationAt) ??
      parseTimestampMs(parsed.lastQuotesUpdatedAt) ??
      1;
    return {
      updatedAt: fallbackMs,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
  } catch {
    return { updatedAt: 0, schemaVersion: CURRENT_SCHEMA_VERSION };
  }
}

export function getSyncMeta(): StorageSyncMeta {
  const storage = getLocalStorage();
  if (!storage) {
    return { updatedAt: 0, schemaVersion: CURRENT_SCHEMA_VERSION };
  }
  try {
    const raw = storage.getItem(SYNC_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StorageSyncMeta>;
      if (
        parsed &&
        typeof parsed.updatedAt === "number" &&
        Number.isFinite(parsed.updatedAt) &&
        parsed.updatedAt >= 0 &&
        typeof parsed.schemaVersion === "number" &&
        Number.isFinite(parsed.schemaVersion) &&
        parsed.schemaVersion >= 1
      ) {
        return {
          updatedAt: Math.floor(parsed.updatedAt),
          schemaVersion: Math.floor(parsed.schemaVersion),
        };
      }
    }
  } catch {
    // Fall back to inspecting legacy portfolio data below.
  }
  return readLegacySyncMeta(storage);
}

export function setSyncMeta(meta: StorageSyncMeta): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;
  try {
    const normalized: StorageSyncMeta = {
      updatedAt:
        Number.isFinite(meta.updatedAt) && meta.updatedAt >= 0
          ? Math.floor(meta.updatedAt)
          : 0,
      schemaVersion:
        Number.isFinite(meta.schemaVersion) && meta.schemaVersion >= 1
          ? Math.floor(meta.schemaVersion)
          : CURRENT_SCHEMA_VERSION,
    };
    storage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function readPortfolioRaw(): string | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    return storage.getItem(PORTFOLIO_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writePortfolioRaw(
  json: string,
  themeMode: ThemeMode,
  options?: WritePortfolioOptions,
): boolean {
  const storage = getLocalStorage();
  if (!storage) return false;

  try {
    storage.setItem(PORTFOLIO_STORAGE_KEY, json);
    storage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    return false;
  }

  let nextMeta: StorageSyncMeta | null = null;
  if (
    typeof options?.updatedAt === "number" &&
    Number.isFinite(options.updatedAt) &&
    options.updatedAt >= 0
  ) {
    nextMeta = {
      updatedAt: Math.floor(options.updatedAt),
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    setSyncMeta(nextMeta);
  } else if (options?.touchUpdatedAt !== false) {
    nextMeta = {
      updatedAt: Date.now(),
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    setSyncMeta(nextMeta);
  }

  if (
    nextMeta &&
    options?.source !== "remote" &&
    options?.touchUpdatedAt !== false
  ) {
    notifyLocalDataChange(nextMeta);
  }

  return true;
}

export function getSyncConfig(): DriveSyncConfig {
  const storage = getLocalStorage();
  if (!storage) return { ...DEFAULT_SYNC_CONFIG };
  try {
    const raw = storage.getItem(SYNC_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SYNC_CONFIG };
    const parsed = JSON.parse(raw) as Partial<DriveSyncConfig>;
    return {
      syncEnabled: Boolean(parsed.syncEnabled),
      lastSyncedAt:
        typeof parsed.lastSyncedAt === "number" &&
        Number.isFinite(parsed.lastSyncedAt) &&
        parsed.lastSyncedAt > 0
          ? Math.floor(parsed.lastSyncedAt)
          : null,
      driveFileId:
        typeof parsed.driveFileId === "string" && parsed.driveFileId.trim()
          ? parsed.driveFileId.trim()
          : null,
    };
  } catch {
    return { ...DEFAULT_SYNC_CONFIG };
  }
}

export function setSyncConfig(patch: Partial<DriveSyncConfig>): DriveSyncConfig {
  const current = getSyncConfig();
  const next: DriveSyncConfig = {
    syncEnabled:
      typeof patch.syncEnabled === "boolean"
        ? patch.syncEnabled
        : current.syncEnabled,
    lastSyncedAt:
      patch.lastSyncedAt === null
        ? null
        : typeof patch.lastSyncedAt === "number" &&
            Number.isFinite(patch.lastSyncedAt) &&
            patch.lastSyncedAt > 0
          ? Math.floor(patch.lastSyncedAt)
          : current.lastSyncedAt,
    driveFileId:
      patch.driveFileId === null
        ? null
        : typeof patch.driveFileId === "string" && patch.driveFileId.trim()
          ? patch.driveFileId.trim()
          : current.driveFileId,
  };

  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(SYNC_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors when saving sync config.
    }
  }
  return next;
}

export function listViewStateKeys(): string[] {
  const storage = getLocalStorage();
  if (!storage) return [];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const fullKey = storage.key(i);
    if (!fullKey || !fullKey.startsWith(VIEW_STATE_STORAGE_PREFIX)) continue;
    keys.push(fullKey);
  }
  return keys;
}

export function getViewStateItem(fullKey: string): string | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  return storage.getItem(fullKey);
}

export function setViewStateItem(
  fullKey: string,
  value: string,
  options?: ViewStateWriteOptions,
): void {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.setItem(fullKey, value);

  if (options?.source !== "remote") {
    const existingMeta = getSyncMeta();
    if (existingMeta.updatedAt > 0 || hasNonSamplePortfolioData(storage)) {
      const nextMeta: StorageSyncMeta = {
        updatedAt: Date.now(),
        schemaVersion: CURRENT_SCHEMA_VERSION,
      };
      setSyncMeta(nextMeta);
      notifyLocalDataChange(nextMeta);
    }
  }
}

export function removeViewStateItem(fullKey: string): void {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.removeItem(fullKey);
}

export function clearSyncMeta(): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(SYNC_META_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllViewStates(): void {
  const storage = getLocalStorage();
  if (!storage) return;
  const keys = listViewStateKeys();
  for (const fullKey of keys) {
    try {
      storage.removeItem(fullKey);
      if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new Event(`${fullKey}:change`));
      }
    } catch {
      // Ignore individual removal errors
    }
  }
}

export function subscribePortfolioStorage(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === PORTFOLIO_STORAGE_KEY || event.key === null) {
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener("storage", handleStorage);
  };
}

export function subscribeLocalDataChange(
  listener: LocalDataChangeListener,
): () => void {
  localDataChangeListeners.add(listener);
  return () => {
    localDataChangeListeners.delete(listener);
  };
}

export const storageService = {
  PORTFOLIO_STORAGE_KEY,
  THEME_STORAGE_KEY,
  VIEW_STATE_STORAGE_PREFIX,
  SYNC_META_STORAGE_KEY,
  SYNC_CONFIG_STORAGE_KEY,
  CURRENT_SCHEMA_VERSION,
  getSyncMeta,
  setSyncMeta,
  clearSyncMeta,
  readPortfolioRaw,
  writePortfolioRaw,
  getSyncConfig,
  setSyncConfig,
  listViewStateKeys,
  getViewStateItem,
  setViewStateItem,
  removeViewStateItem,
  clearAllViewStates,
  subscribePortfolioStorage,
  subscribeLocalDataChange,
};
