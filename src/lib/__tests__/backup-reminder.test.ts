import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateBackupReminder } from "@/lib/backup-reminder";
import {
  VIEW_STATE_STORAGE_PREFIX,
  readAllViewStates,
  restoreAllViewStates,
} from "@/lib/use-persistent-state";

describe("evaluateBackupReminder", () => {
  const nowIso = "2026-04-15T12:00:00.000Z";
  const nowMs = Date.parse(nowIso);
  const daysAgoIso = (days: number) =>
    new Date(nowMs - days * 86_400_000).toISOString();

  it("hides reminder during SSR (clientNowMs <= 0)", () => {
    const res = evaluateBackupReminder({
      clientNowMs: 0,
      hasRealData: true,
      lastJsonBackupAt: null,
      backupReminderDismissedAt: null,
      lastPortfolioMutationAt: nowIso,
      unsavedChangeCount: 2,
      unsavedChangeSummary: "保有銘柄を追加",
    });
    expect(res.show).toBe(false);
    expect(res.reason).toBeNull();
  });

  it("shows immediately on unsaved holding/watchlist changes even if backup is recent or sample mode", () => {
    const res = evaluateBackupReminder({
      clientNowMs: nowMs,
      hasRealData: false,
      lastJsonBackupAt: daysAgoIso(1),
      backupReminderDismissedAt: null,
      lastPortfolioMutationAt: daysAgoIso(0),
      unsavedChangeCount: 3,
      unsavedChangeSummary: "ウォッチリストを追加",
    });
    expect(res.show).toBe(true);
    expect(res.reason).toBe("unsaved_changes");
    expect(res.daysSinceBackup).toBe(1);
    expect(res.unsavedChangeCount).toBe(3);
    expect(res.unsavedChangeSummary).toBe("ウォッチリストを追加");
  });

  it("hides unsaved reminder if dismissed after the latest mutation within 7 days", () => {
    const res = evaluateBackupReminder({
      clientNowMs: nowMs,
      hasRealData: true,
      lastJsonBackupAt: daysAgoIso(2),
      backupReminderDismissedAt: new Date(nowMs - 60_000).toISOString(),
      lastPortfolioMutationAt: new Date(nowMs - 120_000).toISOString(),
      unsavedChangeCount: 1,
      unsavedChangeSummary: "保有銘柄を編集",
    });
    expect(res.show).toBe(false);
    expect(res.reason).toBeNull();
    expect(res.unsavedChangeCount).toBe(1);
  });

  it("re-shows unsaved reminder when a new mutation occurs after dismiss", () => {
    const res = evaluateBackupReminder({
      clientNowMs: nowMs,
      hasRealData: true,
      lastJsonBackupAt: daysAgoIso(2),
      backupReminderDismissedAt: new Date(nowMs - 120_000).toISOString(),
      lastPortfolioMutationAt: new Date(nowMs - 60_000).toISOString(),
      unsavedChangeCount: 2,
      unsavedChangeSummary: "ウォッチリストを削除",
    });
    expect(res.show).toBe(true);
    expect(res.reason).toBe("unsaved_changes");
  });

  it("distinguishes never_backed_up, stale_backup (>=14 days), and fresh backup", () => {
    expect(
      evaluateBackupReminder({
        clientNowMs: nowMs,
        hasRealData: true,
        lastJsonBackupAt: null,
        backupReminderDismissedAt: null,
        lastPortfolioMutationAt: null,
        unsavedChangeCount: 0,
        unsavedChangeSummary: null,
      }),
    ).toMatchObject({ show: true, reason: "never_backed_up" });

    expect(
      evaluateBackupReminder({
        clientNowMs: nowMs,
        hasRealData: true,
        lastJsonBackupAt: daysAgoIso(14),
        backupReminderDismissedAt: null,
        lastPortfolioMutationAt: null,
        unsavedChangeCount: 0,
        unsavedChangeSummary: null,
      }),
    ).toMatchObject({ show: true, reason: "stale_backup", daysSinceBackup: 14 });

    expect(
      evaluateBackupReminder({
        clientNowMs: nowMs,
        hasRealData: true,
        lastJsonBackupAt: daysAgoIso(13),
        backupReminderDismissedAt: null,
        lastPortfolioMutationAt: null,
        unsavedChangeCount: 0,
        unsavedChangeSummary: null,
      }),
    ).toMatchObject({ show: false, reason: null, daysSinceBackup: 13 });
  });
});

describe("readAllViewStates / restoreAllViewStates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function setupMockWindow(initialEntries: Record<string, string> = {}) {
    const store = new Map<string, string>(Object.entries(initialEntries));
    const dispatched: string[] = [];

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

    const windowMock = {
      localStorage,
      dispatchEvent(ev: Event) {
        dispatched.push(ev.type);
        return true;
      },
    };

    vi.stubGlobal("window", windowMock);
    return { store, dispatched };
  }

  it("reads only prefixed valid JSON view states sorted by key", () => {
    setupMockWindow({
      [`${VIEW_STATE_STORAGE_PREFIX}holdings.sortField`]: JSON.stringify("total_yield"),
      [`${VIEW_STATE_STORAGE_PREFIX}analytics.range`]: JSON.stringify("3y"),
      [`${VIEW_STATE_STORAGE_PREFIX}broken`]: "{not-json",
      "kabu-log-folio:theme": "dark",
    });

    const states = readAllViewStates();
    expect(Object.keys(states)).toEqual(["analytics.range", "holdings.sortField"]);
    expect(states).toEqual({
      "analytics.range": "3y",
      "holdings.sortField": "total_yield",
    });
  });

  it("restores view states, removes stale keys when replace=true, and dispatches change events", () => {
    const { store, dispatched } = setupMockWindow({
      [`${VIEW_STATE_STORAGE_PREFIX}stale.key`]: JSON.stringify(true),
      [`${VIEW_STATE_STORAGE_PREFIX}holdings.query`]: JSON.stringify("old"),
      "unrelated.key": "keep-me",
    });

    const restoredCount = restoreAllViewStates(
      {
        "holdings.query": "NTT",
        "dividends.taxMode": "gross",
      },
      { replace: true },
    );

    expect(restoredCount).toBe(2);
    expect(store.has(`${VIEW_STATE_STORAGE_PREFIX}stale.key`)).toBe(false);
    expect(store.get("unrelated.key")).toBe("keep-me");
    expect(store.get(`${VIEW_STATE_STORAGE_PREFIX}holdings.query`)).toBe(
      JSON.stringify("NTT"),
    );
    expect(store.get(`${VIEW_STATE_STORAGE_PREFIX}dividends.taxMode`)).toBe(
      JSON.stringify("gross"),
    );
    expect(dispatched).toEqual([
      `${VIEW_STATE_STORAGE_PREFIX}stale.key:change`,
      `${VIEW_STATE_STORAGE_PREFIX}holdings.query:change`,
      `${VIEW_STATE_STORAGE_PREFIX}dividends.taxMode:change`,
    ]);
  });
});
