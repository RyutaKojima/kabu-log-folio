"use client";

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

export const VIEW_STATE_STORAGE_PREFIX = "kabu-log-folio:view-state:";

function serialize(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

export function readAllViewStates(): Record<string, unknown> {
  if (typeof window === "undefined") return {};
  const entries: Array<[string, unknown]> = [];
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const fullKey = storage.key(i);
      if (!fullKey || !fullKey.startsWith(VIEW_STATE_STORAGE_PREFIX)) continue;
      const shortKey = fullKey.slice(VIEW_STATE_STORAGE_PREFIX.length);
      if (!shortKey || shortKey.length > 120) continue;
      const raw = storage.getItem(fullKey);
      if (raw === null) continue;
      try {
        entries.push([shortKey, JSON.parse(raw) as unknown]);
      } catch {
        // Skip malformed entries
      }
    }
  } catch {
    return {};
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const result: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    result[k] = v;
  }
  return result;
}

export function restoreAllViewStates(
  viewStates: Record<string, unknown>,
  options: { replace?: boolean } = {},
): number {
  if (typeof window === "undefined") return 0;
  const replace = options.replace !== false;
  const storage = window.localStorage;
  const incomingKeys = new Set<string>();
  const validEntries: Array<[string, unknown]> = [];

  for (const [shortKey, val] of Object.entries(viewStates)) {
    if (!shortKey || shortKey.length > 120) continue;
    incomingKeys.add(`${VIEW_STATE_STORAGE_PREFIX}${shortKey}`);
    validEntries.push([shortKey, val]);
  }

  try {
    if (replace) {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const fullKey = storage.key(i);
        if (!fullKey || !fullKey.startsWith(VIEW_STATE_STORAGE_PREFIX)) continue;
        if (!incomingKeys.has(fullKey)) {
          toRemove.push(fullKey);
        }
      }
      for (const fullKey of toRemove) {
        storage.removeItem(fullKey);
        window.dispatchEvent(new Event(`${fullKey}:change`));
      }
    }

    let restored = 0;
    for (const [shortKey, val] of validEntries) {
      const fullKey = `${VIEW_STATE_STORAGE_PREFIX}${shortKey}`;
      storage.setItem(fullKey, serialize(val));
      window.dispatchEvent(new Event(`${fullKey}:change`));
      restored += 1;
    }
    return restored;
  } catch {
    return 0;
  }
}

export function usePersistentState<T>(
  key: string,
  initialValue: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const storageKey = `${VIEW_STATE_STORAGE_PREFIX}${key}`;
  const eventName = `${storageKey}:change`;
  const [fallbackSnapshot] = useState(() => {
    const initial =
      typeof initialValue === "function"
        ? (initialValue as () => T)()
        : initialValue;
    return serialize(initial);
  });

  const getSnapshot = useCallback(() => {
    try {
      return window.localStorage.getItem(storageKey) ?? fallbackSnapshot;
    } catch (error) {
      console.error(`Failed to load saved view state for "${key}".`, error);
      return fallbackSnapshot;
    }
  }, [fallbackSnapshot, key, storageKey]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const handleStorage = (event: StorageEvent) => {
        if (event.key === storageKey || event.key === null) onStoreChange();
      };
      window.addEventListener(eventName, onStoreChange);
      window.addEventListener("storage", handleStorage);
      return () => {
        window.removeEventListener(eventName, onStoreChange);
        window.removeEventListener("storage", handleStorage);
      };
    },
    [eventName, storageKey],
  );

  const snapshot = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => fallbackSnapshot,
  );

  const value = useMemo(() => {
    try {
      return JSON.parse(snapshot) as T;
    } catch (error) {
      console.error(`Failed to parse saved view state for "${key}".`, error);
      return JSON.parse(fallbackSnapshot) as T;
    }
  }, [fallbackSnapshot, key, snapshot]);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (nextValue) => {
      const currentValue = (() => {
        try {
          return JSON.parse(getSnapshot()) as T;
        } catch (error) {
          console.error(`Failed to parse saved view state for "${key}".`, error);
          return JSON.parse(fallbackSnapshot) as T;
        }
      })();
      const next =
        typeof nextValue === "function"
          ? (nextValue as (previous: T) => T)(currentValue)
          : nextValue;

      try {
        window.localStorage.setItem(storageKey, serialize(next));
        window.dispatchEvent(new Event(eventName));
      } catch (error) {
        console.error(`Failed to save view state for "${key}".`, error);
      }
    },
    [eventName, fallbackSnapshot, getSnapshot, key, storageKey],
  );

  return [value, setValue];
}
