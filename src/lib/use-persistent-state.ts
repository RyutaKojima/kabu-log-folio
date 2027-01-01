"use client";

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  sanitizeViewStates,
  stripForbiddenKeysDeep,
} from "./backup-validation";
import {
  VIEW_STATE_STORAGE_PREFIX,
  getViewStateItem,
  listViewStateKeys,
  removeViewStateItem,
  setViewStateItem,
} from "./storage-service";

export { VIEW_STATE_STORAGE_PREFIX };

function serialize(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

function isPlainObjectValue(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function matchesInitialShape(parsed: unknown, fallback: unknown): boolean {
  if (fallback === null) {
    return (
      parsed === null ||
      typeof parsed === "string" ||
      typeof parsed === "boolean" ||
      (typeof parsed === "number" && Number.isFinite(parsed))
    );
  }
  if (typeof fallback === "string") {
    return typeof parsed === "string";
  }
  if (typeof fallback === "boolean") {
    return typeof parsed === "boolean";
  }
  if (typeof fallback === "number") {
    return typeof parsed === "number" && Number.isFinite(parsed);
  }
  if (Array.isArray(fallback)) {
    return Array.isArray(parsed);
  }
  if (isPlainObjectValue(fallback)) {
    return isPlainObjectValue(parsed);
  }
  return true;
}

function parseWithFallback<T>(snapshot: string, fallbackSnapshot: string): T {
  const fallbackValue = JSON.parse(fallbackSnapshot) as T;
  const parsed = JSON.parse(snapshot) as unknown;
  if (!matchesInitialShape(parsed, fallbackValue)) {
    return fallbackValue;
  }
  return stripForbiddenKeysDeep(parsed) as T;
}

export function readAllViewStates(): Record<string, unknown> {
  if (typeof window === "undefined") return {};
  const entries: Array<[string, unknown]> = [];
  try {
    const keys = listViewStateKeys();
    for (const fullKey of keys) {
      const shortKey = fullKey.slice(VIEW_STATE_STORAGE_PREFIX.length);
      if (!shortKey || shortKey.length > 120) continue;
      const raw = getViewStateItem(fullKey);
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
  options: { replace?: boolean; source?: "local" | "remote" } = {},
): number {
  if (typeof window === "undefined") return 0;
  const replace = options.replace !== false;
  const source = options.source ?? "local";
  const sanitized = sanitizeViewStates(viewStates);
  const incomingKeys = new Set<string>();
  const validEntries: Array<[string, unknown]> = [];

  for (const [shortKey, val] of Object.entries(sanitized)) {
    incomingKeys.add(`${VIEW_STATE_STORAGE_PREFIX}${shortKey}`);
    validEntries.push([shortKey, val]);
  }

  try {
    if (replace) {
      const toRemove: string[] = [];
      for (const fullKey of listViewStateKeys()) {
        if (!incomingKeys.has(fullKey)) {
          toRemove.push(fullKey);
        }
      }
      for (const fullKey of toRemove) {
        removeViewStateItem(fullKey);
        window.dispatchEvent(new Event(`${fullKey}:change`));
      }
    }

    let restored = 0;
    for (const [shortKey, val] of validEntries) {
      const fullKey = `${VIEW_STATE_STORAGE_PREFIX}${shortKey}`;
      setViewStateItem(fullKey, serialize(val), { source });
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
      return getViewStateItem(storageKey) ?? fallbackSnapshot;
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
      return parseWithFallback<T>(snapshot, fallbackSnapshot);
    } catch (error) {
      console.error(`Failed to parse saved view state for "${key}".`, error);
      return JSON.parse(fallbackSnapshot) as T;
    }
  }, [fallbackSnapshot, key, snapshot]);

  const setValue = useCallback<Dispatch<SetStateAction<T>>>(
    (nextValue) => {
      const currentValue = (() => {
        try {
          return parseWithFallback<T>(getSnapshot(), fallbackSnapshot);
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
        setViewStateItem(storageKey, serialize(next), { source: "local" });
        window.dispatchEvent(new Event(eventName));
      } catch (error) {
        console.error(`Failed to save view state for "${key}".`, error);
      }
    },
    [eventName, fallbackSnapshot, getSnapshot, key, storageKey],
  );

  return [value, setValue];
}
