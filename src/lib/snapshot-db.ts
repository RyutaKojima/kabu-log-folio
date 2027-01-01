import type {
  LocalGenerationSnapshot,
  PortfolioBackupPayload,
} from "./types";

const DB_NAME = "kabu-log-folio-local-db";
const DB_VERSION = 1;
const STORE_NAME = "generation_snapshots";
export const MAX_GENERATION_SNAPSHOTS = 10;

function isIndexedDbSupported(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open error"));
  });
}

function getAllFromStore(db: IDBDatabase): Promise<LocalGenerationSnapshot[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = Array.isArray(req.result)
        ? (req.result as LocalGenerationSnapshot[])
        : [];
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      resolve(items);
    };
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read error"));
  });
}

export async function listGenerationSnapshots(): Promise<
  LocalGenerationSnapshot[]
> {
  if (!isIndexedDbSupported()) return [];
  try {
    const db = await openSnapshotDb();
    const list = await getAllFromStore(db);
    db.close();
    return list;
  } catch {
    return [];
  }
}

export async function saveGenerationSnapshot(
  reason: string,
  payload: PortfolioBackupPayload,
): Promise<LocalGenerationSnapshot | null> {
  if (!isIndexedDbSupported()) return null;

  const totalItems =
    payload.data.holdings.length +
    payload.data.trades.length +
    payload.data.dividends.length +
    (payload.data.watchlist?.length ?? 0);

  // Skip auto-saving completely empty snapshots
  if (totalItems === 0 && payload.data.dataMode === "empty") {
    return null;
  }

  try {
    const db = await openSnapshotDb();
    const existing = await getAllFromStore(db);

    // Avoid duplicate back-to-back snapshots within 3 seconds with identical counts & reason
    if (existing.length > 0) {
      const latest = existing[0];
      const elapsedMs =
        Date.now() - new Date(latest.createdAt).getTime();
      if (
        elapsedMs < 3000 &&
        latest.reason === reason &&
        latest.counts.holdings === payload.data.holdings.length &&
        latest.counts.trades === payload.data.trades.length &&
        latest.counts.dividends === payload.data.dividends.length &&
        latest.counts.watchlist === (payload.data.watchlist?.length ?? 0)
      ) {
        db.close();
        return latest;
      }
    }

    const nowIso = new Date().toISOString();
    const snapshot: LocalGenerationSnapshot = {
      id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: nowIso,
      reason,
      counts: {
        holdings: payload.data.holdings.length,
        trades: payload.data.trades.length,
        dividends: payload.data.dividends.length,
        watchlist: payload.data.watchlist?.length ?? 0,
      },
      payload,
    };

    const toDelete = existing.slice(MAX_GENERATION_SNAPSHOTS - 1);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(snapshot);
      for (const old of toDelete) {
        store.delete(old.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB write error"));
    });

    db.close();
    return snapshot;
  } catch {
    return null;
  }
}

export async function deleteGenerationSnapshot(id: string): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openSnapshotDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB delete error"));
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors
  }
}

export async function clearAllGenerationSnapshots(): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openSnapshotDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error("IndexedDB clear error"));
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors
  }
}
