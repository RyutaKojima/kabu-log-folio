export const MODAL_HISTORY_STATE_KEY = "__kabuLogFolioModalToken";

export interface PopStateLikeEvent {
  state?: unknown;
}

export interface ModalHistoryHost {
  getState: () => unknown;
  pushState: (state: Record<string, unknown>) => void;
  go: (delta: number) => void;
  addPopStateListener: (listener: (event: PopStateLikeEvent) => void) => void;
  removePopStateListener: (listener: (event: PopStateLikeEvent) => void) => void;
  getScrollRestoration?: () => ScrollRestoration | undefined;
  setScrollRestoration?: (value: ScrollRestoration) => void;
  scheduleMicrotask?: (callback: () => void) => void;
  setTimeout?: (callback: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
}

export interface ModalHistoryRegistration {
  updateOnClose: (onClose: () => void) => void;
  unregister: () => void;
}

export interface ModalHistoryController {
  register: (onClose: () => void) => ModalHistoryRegistration;
  getActiveCount: () => number;
  getPushedTokens: () => readonly string[];
  dispose: () => void;
}

export interface ModalHistoryControllerOptions {
  sessionPrefix?: string;
  internalBackTimeoutMs?: number;
  scrollRestorationRestoreDelayMs?: number;
}

interface ActiveModalEntry {
  id: string;
  onClose: () => void;
}

const DEFAULT_INTERNAL_BACK_TIMEOUT_MS = 300;
const DEFAULT_SCROLL_RESTORATION_RESTORE_DELAY_MS = 50;

export function getModalHistoryToken(state: unknown): string | null {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return null;
  }
  const value = (state as Record<string, unknown>)[MODAL_HISTORY_STATE_KEY];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Preserves existing history.state fields (notably Next.js App Router's
 * `__NA` and `__PRIVATE_NEXTJS_INTERNALS_TREE`) while stamping a modal token.
 */
export function buildModalHistoryState(
  currentState: unknown,
  token: string,
): Record<string, unknown> {
  const base =
    currentState &&
    typeof currentState === "object" &&
    !Array.isArray(currentState)
      ? (currentState as Record<string, unknown>)
      : {};
  return {
    ...base,
    [MODAL_HISTORY_STATE_KEY]: token,
  };
}

function createDefaultSessionPrefix(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${Date.now().toString(36)}-${rand}`;
}

export function createModalHistoryController(
  host: ModalHistoryHost,
  options?: ModalHistoryControllerOptions,
): ModalHistoryController {
  const sessionPrefix =
    options?.sessionPrefix ?? createDefaultSessionPrefix();
  const internalBackTimeoutMs =
    options?.internalBackTimeoutMs ?? DEFAULT_INTERNAL_BACK_TIMEOUT_MS;
  const scrollRestorationRestoreDelayMs =
    options?.scrollRestorationRestoreDelayMs ??
    DEFAULT_SCROLL_RESTORATION_RESTORE_DELAY_MS;

  const scheduleMicrotask =
    host.scheduleMicrotask ??
    ((cb: () => void) => {
      queueMicrotask(cb);
    });
  const setTimer =
    host.setTimeout ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimer =
    host.clearTimeout ??
    ((id: unknown) => {
      clearTimeout(id as ReturnType<typeof setTimeout>);
    });

  let activeModals: ActiveModalEntry[] = [];
  let pushedTokens: string[] = [];
  let modalIdSeq = 0;
  let tokenSeq = 0;
  let pendingInternalBack = false;
  let backTimeoutId: unknown = null;
  let savedScrollRestoration: ScrollRestoration | null = null;
  let restoreScrollRestorationTimerId: unknown = null;
  let reconcileScheduled = false;
  let attached = false;
  let disposed = false;

  const clearBackTimeout = () => {
    if (backTimeoutId !== null) {
      clearTimer(backTimeoutId);
      backTimeoutId = null;
    }
  };

  const clearRestoreScrollRestorationTimer = () => {
    if (restoreScrollRestorationTimerId !== null) {
      clearTimer(restoreScrollRestorationTimerId);
      restoreScrollRestorationTimerId = null;
    }
  };

  const suspendScrollRestoration = () => {
    clearRestoreScrollRestorationTimer();
    if (
      savedScrollRestoration !== null ||
      !host.getScrollRestoration ||
      !host.setScrollRestoration
    ) {
      return;
    }
    try {
      const current = host.getScrollRestoration();
      if (current && current !== "manual") {
        savedScrollRestoration = current;
        host.setScrollRestoration("manual");
      }
    } catch {
      // Ignore environments that disallow mutating history.scrollRestoration.
    }
  };

  const restoreScrollRestorationNow = () => {
    clearRestoreScrollRestorationTimer();
    if (savedScrollRestoration === null || !host.setScrollRestoration) {
      return;
    }
    const prev = savedScrollRestoration;
    savedScrollRestoration = null;
    try {
      host.setScrollRestoration(prev);
    } catch {
      // Ignore environments that disallow mutating history.scrollRestoration.
    }
  };

  const scheduleRestoreScrollRestoration = () => {
    if (
      savedScrollRestoration === null ||
      restoreScrollRestorationTimerId !== null
    ) {
      return;
    }
    restoreScrollRestorationTimerId = setTimer(() => {
      restoreScrollRestorationTimerId = null;
      if (
        disposed ||
        activeModals.length > 0 ||
        pushedTokens.length > 0 ||
        pendingInternalBack
      ) {
        return;
      }
      restoreScrollRestorationNow();
    }, scrollRestorationRestoreDelayMs);
  };

  const maybeDetachListener = () => {
    if (
      activeModals.length === 0 &&
      pushedTokens.length === 0 &&
      !pendingInternalBack
    ) {
      if (attached) {
        host.removePopStateListener(handlePopState);
        attached = false;
      }
      // Delay restoring scrollRestoration so post-popstate browser scroll
      // restoration still sees "manual" and cannot jump back to scrollY = 0.
      scheduleRestoreScrollRestoration();
    }
  };

  const attachListener = () => {
    if (!attached && !disposed) {
      host.addPopStateListener(handlePopState);
      attached = true;
    }
  };

  const pushEntries = (count: number) => {
    for (let i = 0; i < count; i++) {
      const token = `${sessionPrefix}-${++tokenSeq}`;
      const nextState = buildModalHistoryState(host.getState(), token);
      try {
        host.pushState(nextState);
        pushedTokens.push(token);
      } catch {
        break;
      }
    }
  };

  const scheduleReconcile = () => {
    if (reconcileScheduled || disposed) return;
    reconcileScheduled = true;
    scheduleMicrotask(() => {
      reconcileScheduled = false;
      reconcile();
    });
  };

  const armBackTimeout = () => {
    clearBackTimeout();
    backTimeoutId = setTimer(() => {
      backTimeoutId = null;
      if (disposed || !pendingInternalBack) return;
      pendingInternalBack = false;

      const hostToken = getModalHistoryToken(host.getState());
      if (pushedTokens.length > 0) {
        const idx = hostToken ? pushedTokens.indexOf(hostToken) : -1;
        pushedTokens = idx >= 0 ? pushedTokens.slice(0, idx + 1) : [];
      }

      if (activeModals.length > pushedTokens.length) {
        scheduleReconcile();
      } else {
        maybeDetachListener();
      }
    }, internalBackTimeoutMs);
  };

  const reconcile = () => {
    if (disposed || pendingInternalBack) return;

    const desiredCount = activeModals.length;
    const currentCount = pushedTokens.length;
    const hostToken = getModalHistoryToken(host.getState());

    if (desiredCount === currentCount) {
      if (currentCount > 0 && hostToken !== pushedTokens[currentCount - 1]) {
        pushedTokens = [];
        pushEntries(desiredCount);
      } else {
        maybeDetachListener();
      }
      return;
    }

    if (desiredCount > currentCount) {
      if (currentCount > 0 && hostToken !== pushedTokens[currentCount - 1]) {
        pushedTokens = [];
        pushEntries(desiredCount);
      } else {
        pushEntries(desiredCount - currentCount);
      }
      return;
    }

    // desiredCount < currentCount
    const topToken = pushedTokens[currentCount - 1];
    // External navigation (e.g. Next.js <Link>) already moved history forward;
    // do not rewind it with history.go(-delta).
    if (hostToken !== topToken) {
      pushedTokens = [];
      if (desiredCount > 0) {
        pushEntries(desiredCount);
      } else {
        maybeDetachListener();
      }
      return;
    }

    const delta = currentCount - desiredCount;
    pushedTokens = pushedTokens.slice(0, desiredCount);
    pendingInternalBack = true;
    armBackTimeout();
    host.go(-delta);
  };

  const handlePopState = (event: PopStateLikeEvent) => {
    if (disposed) return;

    const currentState =
      event.state !== undefined ? event.state : host.getState();
    const currentToken = getModalHistoryToken(currentState);

    if (pendingInternalBack) {
      clearBackTimeout();
      pendingInternalBack = false;

      if (pushedTokens.length > 0) {
        const idx = currentToken ? pushedTokens.indexOf(currentToken) : -1;
        if (idx < pushedTokens.length - 1) {
          const extraPoppedCount = pushedTokens.length - 1 - idx;
          pushedTokens = idx >= 0 ? pushedTokens.slice(0, idx + 1) : [];
          const modalsToClose = activeModals
            .splice(
              Math.max(0, activeModals.length - extraPoppedCount),
              extraPoppedCount,
            )
            .reverse();
          for (const modal of modalsToClose) {
            modal.onClose();
          }
        }
      }

      if (activeModals.length !== pushedTokens.length) {
        scheduleReconcile();
      } else {
        maybeDetachListener();
      }
      return;
    }

    if (pushedTokens.length === 0) {
      maybeDetachListener();
      return;
    }

    const landedIndex = currentToken ? pushedTokens.indexOf(currentToken) : -1;
    if (landedIndex === pushedTokens.length - 1) {
      return;
    }

    const popCount = pushedTokens.length - 1 - landedIndex;
    pushedTokens = landedIndex >= 0 ? pushedTokens.slice(0, landedIndex + 1) : [];

    const modalsToClose = activeModals
      .splice(Math.max(0, activeModals.length - popCount), popCount)
      .reverse();
    for (const modal of modalsToClose) {
      modal.onClose();
    }

    maybeDetachListener();
  };

  return {
    register(onClose: () => void): ModalHistoryRegistration {
      const entry: ActiveModalEntry = {
        id: `${sessionPrefix}-m-${++modalIdSeq}`,
        onClose,
      };
      activeModals.push(entry);
      suspendScrollRestoration();
      attachListener();
      scheduleReconcile();

      return {
        updateOnClose(nextOnClose: () => void) {
          entry.onClose = nextOnClose;
        },
        unregister() {
          const idx = activeModals.indexOf(entry);
          if (idx !== -1) {
            activeModals.splice(idx, 1);
          }
          scheduleReconcile();
        },
      };
    },
    getActiveCount() {
      return activeModals.length;
    },
    getPushedTokens() {
      return pushedTokens.slice();
    },
    dispose() {
      disposed = true;
      clearBackTimeout();
      restoreScrollRestorationNow();
      if (attached) {
        host.removePopStateListener(handlePopState);
        attached = false;
      }
      activeModals = [];
      pushedTokens = [];
      pendingInternalBack = false;
    },
  };
}

let browserController: ModalHistoryController | null = null;

export function getBrowserModalHistoryController(): ModalHistoryController | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (!browserController) {
    browserController = createModalHistoryController({
      getState: () => window.history.state,
      // Omit the 3rd URL argument so exact URL/search/hash is preserved and
      // Next.js App Router's patched pushState skips dispatching ACTION_RESTORE.
      pushState: (state) => {
        window.history.pushState(state, "");
      },
      go: (delta) => {
        window.history.go(delta);
      },
      addPopStateListener: (listener) => {
        window.addEventListener("popstate", listener);
      },
      removePopStateListener: (listener) => {
        window.removeEventListener("popstate", listener);
      },
      getScrollRestoration: () =>
        "scrollRestoration" in window.history
          ? window.history.scrollRestoration
          : undefined,
      setScrollRestoration: (value) => {
        if ("scrollRestoration" in window.history) {
          window.history.scrollRestoration = value;
        }
      },
    });
  }
  return browserController;
}
