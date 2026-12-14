"use client";

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";

const STORAGE_PREFIX = "kabu-log-folio:view-state:";

function serialize(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

export function usePersistentState<T>(
  key: string,
  initialValue: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const storageKey = `${STORAGE_PREFIX}${key}`;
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
