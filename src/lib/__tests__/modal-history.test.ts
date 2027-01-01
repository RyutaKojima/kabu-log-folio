import { describe, expect, it, vi } from "vitest";
import {
  MODAL_HISTORY_STATE_KEY,
  buildModalHistoryState,
  createModalHistoryController,
  getModalHistoryToken,
  type PopStateLikeEvent,
} from "@/lib/modal-history";

interface HistoryEntry {
  state: unknown;
  url: string;
}

function createMockHistoryHost(
  initialState: unknown = null,
  initialUrl = "/",
  initialScrollRestoration: ScrollRestoration = "auto",
) {
  const entries: HistoryEntry[] = [{ state: initialState, url: initialUrl }];
  let index = 0;
  let scrollRestoration: ScrollRestoration = initialScrollRestoration;
  const listeners = new Set<(event: PopStateLikeEvent) => void>();
  const microtasks: Array<() => void> = [];
  const timers = new Map<number, { cb: () => void; ms: number }>();
  let nextTimerId = 1;
  const pendingGos: Array<() => void> = [];
  let autoFlushGo = true;
  let throwOnPush = false;

  const pushStateSpy = vi.fn((state: Record<string, unknown>) => {
    if (throwOnPush) {
      throw new Error("pushState blocked");
    }
    const currentUrl = entries[index].url;
    entries.splice(index + 1);
    entries.push({ state, url: currentUrl });
    index = entries.length - 1;
  });

  const navigateBy = (delta: number) => {
    const target = Math.max(0, Math.min(entries.length - 1, index + delta));
    if (target === index) return;
    index = target;
    const event: PopStateLikeEvent = { state: entries[index].state };
    for (const listener of [...listeners]) {
      listener(event);
    }
  };

  const goSpy = vi.fn((delta: number) => {
    const run = () => navigateBy(delta);
    if (autoFlushGo) {
      run();
    } else {
      pendingGos.push(run);
    }
  });

  const getScrollRestorationSpy = vi.fn(() => scrollRestoration);
  const setScrollRestorationSpy = vi.fn((value: ScrollRestoration) => {
    scrollRestoration = value;
  });

  const host = {
    getState: () => entries[index].state,
    pushState: pushStateSpy,
    go: goSpy,
    addPopStateListener: vi.fn((listener: (event: PopStateLikeEvent) => void) => {
      listeners.add(listener);
    }),
    removePopStateListener: vi.fn(
      (listener: (event: PopStateLikeEvent) => void) => {
        listeners.delete(listener);
      },
    ),
    getScrollRestoration: getScrollRestorationSpy,
    setScrollRestoration: setScrollRestorationSpy,
    scheduleMicrotask: (cb: () => void) => {
      microtasks.push(cb);
    },
    setTimeout: (cb: () => void, ms: number) => {
      const id = nextTimerId++;
      timers.set(id, { cb, ms });
      return id;
    },
    clearTimeout: (id: unknown) => {
      timers.delete(id as number);
    },
  };

  const flushMicrotasks = () => {
    let guard = 0;
    while (microtasks.length > 0) {
      if (++guard > 50) {
        throw new Error("Too many microtasks");
      }
      const task = microtasks.shift()!;
      task();
    }
  };

  const flushNextGo = () => {
    const run = pendingGos.shift();
    if (run) run();
  };

  const flushTimers = () => {
    const list = [...timers.values()];
    timers.clear();
    for (const timer of list) {
      timer.cb();
    }
  };

  const externalPush = (state: unknown, url: string) => {
    entries.splice(index + 1);
    entries.push({ state, url });
    index = entries.length - 1;
  };

  return {
    host,
    entries,
    getIndex: () => index,
    getCurrentEntry: () => entries[index],
    getListenerCount: () => listeners.size,
    getScrollRestoration: () => scrollRestoration,
    getScrollRestorationSpy,
    setScrollRestorationSpy,
    pushStateSpy,
    goSpy,
    flushMicrotasks,
    flushNextGo,
    flushTimers,
    userBack: (steps = 1) => navigateBy(-steps),
    userForward: (steps = 1) => navigateBy(steps),
    externalPush,
    setAutoFlushGo: (value: boolean) => {
      autoFlushGo = value;
    },
    setThrowOnPush: (value: boolean) => {
      throwOnPush = value;
    },
    clearPendingGosWithoutFiring: () => {
      pendingGos.length = 0;
    },
  };
}

describe("modal-history", () => {
  it("extracts valid tokens and preserves Next.js internal history state", () => {
    expect(getModalHistoryToken(null)).toBeNull();
    expect(getModalHistoryToken(undefined)).toBeNull();
    expect(getModalHistoryToken("str")).toBeNull();
    expect(getModalHistoryToken([])).toBeNull();
    expect(getModalHistoryToken({})).toBeNull();
    expect(getModalHistoryToken({ [MODAL_HISTORY_STATE_KEY]: "" })).toBeNull();
    expect(getModalHistoryToken({ [MODAL_HISTORY_STATE_KEY]: "tok-1" })).toBe(
      "tok-1",
    );

    const nextState = {
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: ["__PAGE__", {}] }],
      custom: 42,
    };
    const stamped = buildModalHistoryState(nextState, "session-1");
    expect(stamped).toEqual({
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["", { children: ["__PAGE__", {}] }],
      custom: 42,
      [MODAL_HISTORY_STATE_KEY]: "session-1",
    });
    expect(nextState).not.toHaveProperty(MODAL_HISTORY_STATE_KEY);

    expect(buildModalHistoryState(null, "session-2")).toEqual({
      [MODAL_HISTORY_STATE_KEY]: "session-2",
    });
    expect(buildModalHistoryState(["invalid"], "session-3")).toEqual({
      [MODAL_HISTORY_STATE_KEY]: "session-3",
    });
  });

  it("closes an open modal on browser Back while keeping Next.js state intact", () => {
    const baseState = {
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["root"],
    };
    const mock = createMockHistoryHost(baseState, "/");
    mock.externalPush(baseState, "/dividends");
    mock.externalPush(baseState, "/");

    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s1",
    });
    const onClose = vi.fn();

    const reg = controller.register(onClose);
    mock.flushMicrotasks();

    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);
    expect(mock.getCurrentEntry().state).toEqual({
      __NA: true,
      __PRIVATE_NEXTJS_INTERNALS_TREE: ["root"],
      [MODAL_HISTORY_STATE_KEY]: "s1-1",
    });
    expect(mock.getCurrentEntry().url).toBe("/");
    expect(mock.getIndex()).toBe(3);

    mock.userBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mock.getIndex()).toBe(2);
    expect(mock.getCurrentEntry().url).toBe("/");
    expect(mock.getCurrentEntry().state).toEqual(baseState);

    // React cleanup after state becomes closed
    reg.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).not.toHaveBeenCalled();
    expect(mock.getIndex()).toBe(2);
    expect(mock.getListenerCount()).toBe(0);
    expect(controller.getPushedTokens()).toEqual([]);
  });

  it("rewinds history entry when closed programmatically without invoking onClose", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s2",
    });
    const onClose = vi.fn();

    const reg = controller.register(onClose);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(1);

    reg.unregister();
    mock.flushMicrotasks();

    expect(mock.goSpy).toHaveBeenCalledWith(-1);
    expect(mock.getIndex()).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(mock.getListenerCount()).toBe(0);
  });

  it("unwinds stacked modals one layer at a time on Back and in one go when closed together", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s3",
    });
    const closeDetail = vi.fn();
    const closeEdit = vi.fn();

    const detailReg = controller.register(closeDetail);
    mock.flushMicrotasks();
    const editReg = controller.register(closeEdit);
    mock.flushMicrotasks();

    expect(mock.getIndex()).toBe(2);
    expect(controller.getPushedTokens()).toEqual(["s3-1", "s3-2"]);

    // Back #1 closes Edit only
    mock.userBack();
    expect(closeEdit).toHaveBeenCalledTimes(1);
    expect(closeDetail).not.toHaveBeenCalled();
    editReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(1);

    // Back #2 closes Detail
    mock.userBack();
    expect(closeDetail).toHaveBeenCalledTimes(1);
    detailReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(0);
    expect(mock.goSpy).not.toHaveBeenCalled();

    // Open both and close Edit programmatically, then Back closes Detail
    const d2 = controller.register(closeDetail);
    mock.flushMicrotasks();
    const e2 = controller.register(closeEdit);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(2);

    e2.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledTimes(1);
    expect(mock.goSpy).toHaveBeenLastCalledWith(-1);
    expect(mock.getIndex()).toBe(1);

    mock.userBack();
    expect(closeDetail).toHaveBeenCalledTimes(2);
    d2.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(0);

    // Open both and close both simultaneously -> single go(-2)
    const d3 = controller.register(closeDetail);
    mock.flushMicrotasks();
    const e3 = controller.register(closeEdit);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(2);

    e3.unregister();
    d3.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledTimes(2);
    expect(mock.goSpy).toHaveBeenLastCalledWith(-2);
    expect(mock.getIndex()).toBe(0);
    expect(mock.getListenerCount()).toBe(0);
  });

  it("coalesces same-tick modal handoff without calling go(-1) or pushing a second entry", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s4",
    });
    const closeDetail = vi.fn();
    const closeEdit = vi.fn();

    const detailReg = controller.register(closeDetail);
    mock.flushMicrotasks();
    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);
    expect(mock.getIndex()).toBe(1);

    // Same React commit: close Detail and open Edit
    detailReg.unregister();
    const editReg = controller.register(closeEdit);
    mock.flushMicrotasks();

    expect(mock.goSpy).not.toHaveBeenCalled();
    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);
    expect(mock.getIndex()).toBe(1);

    mock.userBack();
    expect(closeEdit).toHaveBeenCalledTimes(1);
    expect(closeDetail).not.toHaveBeenCalled();
    editReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(0);
  });

  it("coalesces React StrictMode double-effect into a single pushState", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s5",
    });
    const onClose = vi.fn();

    const reg1 = controller.register(onClose);
    reg1.unregister();
    const reg2 = controller.register(onClose);
    mock.flushMicrotasks();

    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);
    expect(mock.goSpy).not.toHaveBeenCalled();
    expect(mock.getIndex()).toBe(1);

    reg2.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledTimes(1);
    expect(mock.getIndex()).toBe(0);
  });

  it("does not rewind history when an internal Link navigates away while modal is open", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s6",
    });
    const onClose = vi.fn();

    const reg = controller.register(onClose);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(1);

    // Next.js <Link> pushes the new route entry before/during unmount
    mock.externalPush({ __NA: true, route: "/dividends" }, "/dividends");
    reg.unregister();
    mock.flushMicrotasks();

    expect(mock.goSpy).not.toHaveBeenCalled();
    expect(mock.getCurrentEntry().url).toBe("/dividends");
    expect(mock.getIndex()).toBe(2);
    expect(controller.getPushedTokens()).toEqual([]);
    expect(mock.getListenerCount()).toBe(0);
  });

  it("waits for in-flight internal go(-1) before pushing a rapidly reopened modal", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    mock.setAutoFlushGo(false);
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s7",
    });
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();

    const firstReg = controller.register(closeFirst);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(1);

    // Close first modal -> go(-1) is queued (not flushed yet)
    firstReg.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledTimes(1);
    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);

    // Reopen second modal before popstate arrives
    const secondReg = controller.register(closeSecond);
    mock.flushMicrotasks();
    // Should wait until go(-1) completes
    expect(mock.pushStateSpy).toHaveBeenCalledTimes(1);

    // In-flight go(-1) finishes
    mock.flushNextGo();
    mock.flushMicrotasks();

    expect(mock.pushStateSpy).toHaveBeenCalledTimes(2);
    expect(mock.getIndex()).toBe(1);
    expect(controller.getPushedTokens()).toEqual(["s7-2"]);
    expect(closeFirst).not.toHaveBeenCalled();

    // Now user presses Back -> closes second modal cleanly
    mock.userBack();
    expect(closeSecond).toHaveBeenCalledTimes(1);
    secondReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(0);
  });

  it("ignores stale modal tokens from a previous session without spurious closes", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const prevSession = createModalHistoryController(mock.host, {
      sessionPrefix: "old-session",
    });
    const prevReg = prevSession.register(vi.fn());
    mock.flushMicrotasks();
    // Simulate reload: history retains "old-session-1" entry, new controller starts fresh
    mock.userBack();
    prevSession.dispose();
    prevReg.unregister();

    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "new-session",
    });
    const onClose = vi.fn();
    const reg = controller.register(onClose);
    mock.flushMicrotasks();

    expect(getModalHistoryToken(mock.getCurrentEntry().state)).toBe(
      "new-session-1",
    );

    mock.userBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    reg.unregister();
    mock.flushMicrotasks();
    expect(mock.getListenerCount()).toBe(0);
  });

  it("handles out-of-order unmount of a lower modal while keeping upper modal closeable by Back", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s9",
    });
    const closeLower = vi.fn();
    const closeUpper = vi.fn();

    const lowerReg = controller.register(closeLower);
    mock.flushMicrotasks();
    const upperReg = controller.register(closeUpper);
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(2);

    lowerReg.unregister();
    mock.flushMicrotasks();

    expect(mock.goSpy).toHaveBeenCalledWith(-1);
    expect(mock.getIndex()).toBe(1);
    expect(closeUpper).not.toHaveBeenCalled();

    mock.userBack();
    expect(closeUpper).toHaveBeenCalledTimes(1);
    upperReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getIndex()).toBe(0);
    expect(mock.getListenerCount()).toBe(0);
  });

  it("recovers via safety timeout if popstate never fires after internal go(-1)", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    mock.setAutoFlushGo(false);
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s10",
    });
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();

    const reg1 = controller.register(closeFirst);
    mock.flushMicrotasks();

    reg1.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledTimes(1);

    // Reopen while popstate is stuck, then fire timeout
    const reg2 = controller.register(closeSecond);
    mock.flushMicrotasks();
    mock.clearPendingGosWithoutFiring();
    mock.flushTimers();
    mock.flushMicrotasks();

    expect(mock.pushStateSpy).toHaveBeenCalledTimes(2);
    expect(controller.getPushedTokens()).toEqual(["s10-2"]);

    mock.userBack();
    expect(closeSecond).toHaveBeenCalledTimes(1);
    reg2.unregister();
    mock.flushMicrotasks();
    expect(mock.getListenerCount()).toBe(0);
  });

  it("degrades gracefully when pushState throws", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    mock.setThrowOnPush(true);
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s11",
    });
    const onClose = vi.fn();

    const reg = controller.register(onClose);
    expect(() => mock.flushMicrotasks()).not.toThrow();
    expect(controller.getPushedTokens()).toEqual([]);
    expect(mock.getIndex()).toBe(0);

    reg.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).not.toHaveBeenCalled();
    expect(mock.getListenerCount()).toBe(0);
  });

  it("closes remaining lower modal if user also presses Back during in-flight internal go(-1)", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/");
    mock.setAutoFlushGo(false);
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "s12",
    });
    const closeDetail = vi.fn();
    const closeEdit = vi.fn();

    const detailReg = controller.register(closeDetail);
    mock.flushMicrotasks();
    const editReg = controller.register(closeEdit);
    mock.flushMicrotasks();

    editReg.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledWith(-1);

    // Simulate landing all the way back at base state (index 0) before the internal go resolves
    mock.clearPendingGosWithoutFiring();
    mock.userBack(2);

    expect(closeDetail).toHaveBeenCalledTimes(1);
    expect(closeEdit).not.toHaveBeenCalled();
    detailReg.unregister();
    mock.flushMicrotasks();
    expect(mock.getListenerCount()).toBe(0);
  });

  it("suspends scrollRestoration on register and restores it after delayed timer for Back and programmatic close", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/", "auto");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "sr1",
      scrollRestorationRestoreDelayMs: 50,
    });
    const onClose = vi.fn();

    // Browser Back path
    const reg1 = controller.register(onClose);
    expect(mock.getScrollRestoration()).toBe("manual");
    mock.flushMicrotasks();

    mock.userBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    reg1.unregister();
    mock.flushMicrotasks();
    // Must remain "manual" synchronously after popstate until restore delay fires
    expect(mock.getScrollRestoration()).toBe("manual");

    mock.flushTimers();
    expect(mock.getScrollRestoration()).toBe("auto");

    // Programmatic close (× / go(-1)) path
    const reg2 = controller.register(onClose);
    expect(mock.getScrollRestoration()).toBe("manual");
    mock.flushMicrotasks();

    reg2.unregister();
    mock.flushMicrotasks();
    expect(mock.goSpy).toHaveBeenCalledWith(-1);
    expect(mock.getScrollRestoration()).toBe("manual");

    mock.flushTimers();
    expect(mock.getScrollRestoration()).toBe("auto");
  });

  it("preserves scrollRestoration when it was already manual before opening a modal", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/", "manual");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "sr2",
    });

    const reg = controller.register(vi.fn());
    mock.flushMicrotasks();
    reg.unregister();
    mock.flushMicrotasks();
    mock.flushTimers();

    expect(mock.getScrollRestoration()).toBe("manual");
    expect(mock.setScrollRestorationSpy).not.toHaveBeenCalled();
  });

  it("cancels pending scrollRestoration restore when rapidly opening a second modal", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/", "auto");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "sr3",
    });

    const reg1 = controller.register(vi.fn());
    mock.flushMicrotasks();
    reg1.unregister();
    mock.flushMicrotasks();
    expect(mock.getScrollRestoration()).toBe("manual");

    // Reopen before restore delay fires
    const reg2 = controller.register(vi.fn());
    mock.flushMicrotasks();
    mock.flushTimers();
    expect(mock.getScrollRestoration()).toBe("manual");

    reg2.unregister();
    mock.flushMicrotasks();
    expect(mock.getScrollRestoration()).toBe("manual");

    mock.flushTimers();
    expect(mock.getScrollRestoration()).toBe("auto");
  });

  it("restores scrollRestoration after an external Link navigation unmounts the modal", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/", "auto");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "sr4",
    });

    const reg = controller.register(vi.fn());
    mock.flushMicrotasks();
    expect(mock.getScrollRestoration()).toBe("manual");

    mock.externalPush({ __NA: true, route: "/dividends" }, "/dividends");
    reg.unregister();
    mock.flushMicrotasks();
    expect(mock.getScrollRestoration()).toBe("manual");

    mock.flushTimers();
    expect(mock.getScrollRestoration()).toBe("auto");
  });

  it("restores scrollRestoration immediately on dispose", () => {
    const mock = createMockHistoryHost({ __NA: true }, "/", "auto");
    const controller = createModalHistoryController(mock.host, {
      sessionPrefix: "sr5",
    });

    controller.register(vi.fn());
    mock.flushMicrotasks();
    expect(mock.getScrollRestoration()).toBe("manual");

    controller.dispose();
    expect(mock.getScrollRestoration()).toBe("auto");
  });
});
