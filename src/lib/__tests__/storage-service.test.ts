import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  PORTFOLIO_STORAGE_KEY,
  SYNC_CONFIG_STORAGE_KEY,
  SYNC_META_STORAGE_KEY,
  THEME_STORAGE_KEY,
  VIEW_STATE_STORAGE_PREFIX,
  storageService,
} from "@/lib/storage-service";

function setupMockWindow(initialEntries: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initialEntries));
  const localStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(k: string) {
      return store.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      store.set(k, v);
    },
    removeItem(k: string) {
      store.delete(k);
    },
  };

  vi.stubGlobal("window", {
    localStorage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });

  return { store };
}

describe("storageService", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns updatedAt=0 for empty storage and sample data mode", () => {
    setupMockWindow();
    expect(storageService.getSyncMeta()).toEqual({
      updatedAt: 0,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });

    setupMockWindow({
      [PORTFOLIO_STORAGE_KEY]: JSON.stringify({
        dataMode: "sample",
        lastPortfolioMutationAt: "2026-04-01T00:00:00.000Z",
      }),
    });
    expect(storageService.getSyncMeta()).toEqual({
      updatedAt: 0,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });
  });

  it("derives legacy sync metadata from real portfolio timestamps", () => {
    const mutationIso = "2026-04-10T09:30:00.000Z";
    setupMockWindow({
      [PORTFOLIO_STORAGE_KEY]: JSON.stringify({
        dataMode: "real",
        lastPortfolioMutationAt: mutationIso,
      }),
    });
    expect(storageService.getSyncMeta()).toEqual({
      updatedAt: Date.parse(mutationIso),
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });

    setupMockWindow({
      [PORTFOLIO_STORAGE_KEY]: JSON.stringify({
        dataMode: "real",
      }),
    });
    expect(storageService.getSyncMeta()).toEqual({
      updatedAt: 1,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });
  });

  it("writes portfolio, theme, and syncMeta and only notifies for local mutating writes", () => {
    const { store } = setupMockWindow();
    const listener = vi.fn();
    const unsubscribe = storageService.subscribeLocalDataChange(listener);

    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

    const okLocal = storageService.writePortfolioRaw(
      JSON.stringify({ dataMode: "real" }),
      "dark",
    );
    expect(okLocal).toBe(true);
    expect(store.get(THEME_STORAGE_KEY)).toBe("dark");
    expect(JSON.parse(store.get(SYNC_META_STORAGE_KEY) ?? "{}")).toEqual({
      updatedAt: 1_700_000_000_000,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    // Remote write should update meta to remote timestamp without notifying local change listener.
    const okRemote = storageService.writePortfolioRaw(
      JSON.stringify({ dataMode: "real", holdings: [] }),
      "light",
      { updatedAt: 1_700_000_500_000, source: "remote" },
    );
    expect(okRemote).toBe(true);
    expect(storageService.getSyncMeta().updatedAt).toBe(1_700_000_500_000);
    expect(listener).toHaveBeenCalledTimes(1);

    // touchUpdatedAt: false should leave meta untouched and not notify.
    storageService.writePortfolioRaw(
      JSON.stringify({ dataMode: "sample" }),
      "system",
      { touchUpdatedAt: false },
    );
    expect(storageService.getSyncMeta().updatedAt).toBe(1_700_000_500_000);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("keeps sync config separated from portfolio data and defaults to OFF", () => {
    const { store } = setupMockWindow();
    expect(storageService.getSyncConfig()).toEqual({
      syncEnabled: false,
      lastSyncedAt: null,
      driveFileId: null,
    });

    const updated = storageService.setSyncConfig({
      syncEnabled: true,
      lastSyncedAt: 1_700_000_123_456,
      driveFileId: "file-123",
    });
    expect(updated).toEqual({
      syncEnabled: true,
      lastSyncedAt: 1_700_000_123_456,
      driveFileId: "file-123",
    });
    expect(store.has(PORTFOLIO_STORAGE_KEY)).toBe(false);
    expect(store.has(SYNC_CONFIG_STORAGE_KEY)).toBe(true);

    const disabled = storageService.setSyncConfig({ syncEnabled: false });
    expect(disabled).toEqual({
      syncEnabled: false,
      lastSyncedAt: 1_700_000_123_456,
      driveFileId: "file-123",
    });
  });

  it("notifies local listeners on view state changes only when non-sample data exists and source is local", () => {
    setupMockWindow({
      [PORTFOLIO_STORAGE_KEY]: JSON.stringify({ dataMode: "sample" }),
    });
    const listener = vi.fn();
    const unsubscribe = storageService.subscribeLocalDataChange(listener);

    storageService.setViewStateItem(
      `${VIEW_STATE_STORAGE_PREFIX}holdings.sort`,
      JSON.stringify("pnl"),
    );
    expect(listener).toHaveBeenCalledTimes(0);

    storageService.writePortfolioRaw(
      JSON.stringify({ dataMode: "real" }),
      "system",
      { touchUpdatedAt: false },
    );
    storageService.setViewStateItem(
      `${VIEW_STATE_STORAGE_PREFIX}holdings.sort`,
      JSON.stringify("yield"),
      { source: "remote" },
    );
    expect(listener).toHaveBeenCalledTimes(0);

    storageService.setViewStateItem(
      `${VIEW_STATE_STORAGE_PREFIX}holdings.sort`,
      JSON.stringify("value"),
      { source: "local" },
    );
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it("clears sync metadata and all view state keys without touching sync config", () => {
    const dispatchEvent = vi.fn();
    const { store } = setupMockWindow({
      [PORTFOLIO_STORAGE_KEY]: JSON.stringify({ dataMode: "real" }),
      [SYNC_META_STORAGE_KEY]: JSON.stringify({
        updatedAt: 1_700_000_000_000,
        schemaVersion: CURRENT_SCHEMA_VERSION,
      }),
      [SYNC_CONFIG_STORAGE_KEY]: JSON.stringify({
        syncEnabled: false,
        lastSyncedAt: null,
        driveFileId: null,
      }),
      [`${VIEW_STATE_STORAGE_PREFIX}holdings.sort`]: JSON.stringify("value"),
      [`${VIEW_STATE_STORAGE_PREFIX}trades.page`]: JSON.stringify(2),
    });
    vi.stubGlobal("window", {
      localStorage: {
        get length() {
          return store.size;
        },
        key(index: number) {
          return Array.from(store.keys())[index] ?? null;
        },
        getItem(k: string) {
          return store.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          store.set(k, v);
        },
        removeItem(k: string) {
          store.delete(k);
        },
      },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent,
    });

    storageService.clearSyncMeta();
    storageService.clearAllViewStates();

    expect(store.has(SYNC_META_STORAGE_KEY)).toBe(false);
    expect(storageService.listViewStateKeys()).toEqual([]);
    expect(store.has(SYNC_CONFIG_STORAGE_KEY)).toBe(true);
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
  });
});
