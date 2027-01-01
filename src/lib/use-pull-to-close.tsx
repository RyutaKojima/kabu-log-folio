"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type PullSource = "touch" | "wheel" | null;

export interface PullToCloseState {
  active: boolean;
  ready: boolean;
  source: PullSource;
}

const IDLE_STATE: PullToCloseState = {
  active: false,
  ready: false,
  source: null,
};

const TOP_TOLERANCE_PX = 2;
const TOUCH_DIRECTION_LOCK_PX = 8;
const TOUCH_CLOSE_DISTANCE_PX = 88;
const TOUCH_FLICK_MIN_DISTANCE_PX = 44;
const TOUCH_FLICK_VELOCITY_PX_PER_MS = 0.65;

const WHEEL_IDLE_GAP_MS = 160;
const WHEEL_ACTIVE_MIN_PX = 18;
const WHEEL_CLOSE_THRESHOLD_PX = 130;
const WHEEL_DECAY_MS = 240;

const CLOSE_ANIMATION_MS = 130;

function dampTouchPull(rawDy: number): number {
  if (rawDy <= 0) return 0;
  if (rawDy <= 90) return rawDy * 0.72;
  return Math.min(220, 64.8 + (rawDy - 90) * 0.34);
}

function normalizeWheelDeltaY(event: WheelEvent): number {
  if (event.deltaMode === 1) return event.deltaY * 32;
  if (event.deltaMode === 2) return event.deltaY * 300;
  return event.deltaY;
}

function shouldIgnoreGestureTarget(
  target: EventTarget | null,
  boundary: HTMLElement,
): boolean {
  if (!(target instanceof Element)) return false;

  if (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [data-no-pull-close], .touch-none',
    )
  ) {
    return true;
  }

  let node: HTMLElement | null =
    target instanceof HTMLElement ? target : target.parentElement;
  while (node && node !== boundary) {
    if (node.scrollHeight > node.clientHeight + 1) {
      const overflowY = window.getComputedStyle(node).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        return true;
      }
    }
    node = node.parentElement;
  }

  return false;
}

interface UsePullToCloseOptions {
  enabled: boolean;
  onClose: () => void;
}

export function usePullToClose({ enabled, onClose }: UsePullToCloseOptions) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const backdropElRef = useRef<HTMLDivElement | null>(null);
  const progressElRef = useRef<HTMLDivElement | null>(null);
  const latestProgressRef = useRef(0);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const [pullState, setPullState] = useState<PullToCloseState>(IDLE_STATE);

  const updatePullState = useCallback((next: PullToCloseState) => {
    setPullState((prev) => {
      if (
        prev.active === next.active &&
        prev.ready === next.ready &&
        prev.source === next.source
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const scrollRef = useCallback((node: HTMLDivElement | null) => {
    setScrollEl(node);
  }, []);

  const backdropRef = useCallback((node: HTMLDivElement | null) => {
    backdropElRef.current = node;
  }, []);

  const progressRef = useCallback((node: HTMLDivElement | null) => {
    progressElRef.current = node;
    if (node) {
      node.style.transform = `scaleX(${latestProgressRef.current.toFixed(3)})`;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !scrollEl) return;

    let isClosing = false;
    let closeTimer: number | null = null;
    let wheelDecayTimer: number | null = null;

    // Touch tracking state
    let touchTracking = false;
    let touchPulling = false;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchLastY = 0;
    let touchLastTime = 0;
    let touchVelocityY = 0;

    // Wheel tracking state
    let wheelPullPx = 0;
    let lastWheelEventAt = 0;
    let lastNonTopAt = scrollEl.scrollTop > TOP_TOLERANCE_PX ? performance.now() : 0;
    let ignoreWheelUntilIdle = scrollEl.scrollTop > TOP_TOLERANCE_PX;

    const applyVisuals = (
      offsetPx: number,
      progress: number,
      animate: boolean,
    ) => {
      const clampedProgress = Math.max(0, Math.min(1, progress));
      latestProgressRef.current = clampedProgress;

      scrollEl.style.transition = animate
        ? "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)"
        : "none";
      scrollEl.style.transform =
        offsetPx > 0.5
          ? `translate3d(0, ${offsetPx.toFixed(1)}px, 0)`
          : "translate3d(0, 0px, 0)";

      const backdrop = backdropElRef.current;
      if (backdrop) {
        backdrop.style.transition = animate ? "opacity 180ms ease-out" : "none";
        backdrop.style.opacity =
          offsetPx > 0.5 ? String(Math.max(0.35, 1 - offsetPx / 260)) : "";
      }

      const progressBar = progressElRef.current;
      if (progressBar) {
        progressBar.style.transform = `scaleX(${clampedProgress.toFixed(3)})`;
      }
    };

    const resetPull = (animate: boolean) => {
      wheelPullPx = 0;
      touchTracking = false;
      touchPulling = false;
      applyVisuals(0, 0, animate);
      updatePullState(IDLE_STATE);
    };

    const triggerClose = (source: "touch" | "wheel") => {
      if (isClosing) return;
      isClosing = true;

      if (wheelDecayTimer !== null) {
        window.clearTimeout(wheelDecayTimer);
        wheelDecayTimer = null;
      }

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (prefersReducedMotion) {
        resetPull(false);
        isClosing = false;
        onCloseRef.current();
        return;
      }

      updatePullState({ active: true, ready: true, source });
      scrollEl.style.transition =
        "transform 130ms cubic-bezier(0.32, 0.72, 0, 1), opacity 130ms ease-out";
      scrollEl.style.transform = "translate3d(0, 140px, 0)";
      scrollEl.style.opacity = "0";

      const backdrop = backdropElRef.current;
      if (backdrop) {
        backdrop.style.transition = "opacity 130ms ease-out";
        backdrop.style.opacity = "0";
      }

      closeTimer = window.setTimeout(() => {
        closeTimer = null;
        isClosing = false;
        updatePullState(IDLE_STATE);
        onCloseRef.current();
      }, CLOSE_ANIMATION_MS);
    };

    const handleScroll = () => {
      if (scrollEl.scrollTop > TOP_TOLERANCE_PX) {
        lastNonTopAt = performance.now();
        ignoreWheelUntilIdle = true;
        if (wheelPullPx > 0 && !isClosing) {
          resetPull(false);
        }
      }
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (isClosing || event.touches.length !== 1) return;
      if (scrollEl.scrollTop > TOP_TOLERANCE_PX) {
        touchTracking = false;
        touchPulling = false;
        return;
      }
      if (shouldIgnoreGestureTarget(event.target, scrollEl)) {
        touchTracking = false;
        touchPulling = false;
        return;
      }

      if (wheelDecayTimer !== null) {
        window.clearTimeout(wheelDecayTimer);
        wheelDecayTimer = null;
        wheelPullPx = 0;
      }

      const touch = event.touches[0];
      touchTracking = true;
      touchPulling = false;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchLastY = touch.clientY;
      touchLastTime = performance.now();
      touchVelocityY = 0;
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (isClosing || !touchTracking || event.touches.length !== 1) return;

      const touch = event.touches[0];
      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;
      const now = performance.now();
      const dt = now - touchLastTime;
      if (dt > 0) {
        const instantVy = (touch.clientY - touchLastY) / dt;
        touchVelocityY = touchVelocityY * 0.4 + instantVy * 0.6;
        touchLastY = touch.clientY;
        touchLastTime = now;
      }

      if (!touchPulling) {
        if (
          Math.abs(dx) < TOUCH_DIRECTION_LOCK_PX &&
          Math.abs(dy) < TOUCH_DIRECTION_LOCK_PX
        ) {
          return;
        }
        // Cancel if user swipes horizontally or scrolls down into modal content
        if (
          dy <= 0 ||
          Math.abs(dx) * 1.15 > Math.abs(dy) ||
          scrollEl.scrollTop > TOP_TOLERANCE_PX
        ) {
          touchTracking = false;
          return;
        }
        touchPulling = true;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      const clampedDy = Math.max(0, dy);
      const offset = dampTouchPull(clampedDy);
      const progress = Math.min(1, clampedDy / TOUCH_CLOSE_DISTANCE_PX);
      const ready = clampedDy >= TOUCH_CLOSE_DISTANCE_PX;

      applyVisuals(offset, progress, false);
      updatePullState(
        clampedDy > 2
          ? { active: true, ready, source: "touch" }
          : IDLE_STATE,
      );
    };

    const handleTouchEnd = () => {
      if (isClosing || !touchTracking) return;

      if (!touchPulling) {
        touchTracking = false;
        return;
      }

      const totalDy = touchLastY - touchStartY;
      const shouldClose =
        (totalDy >= TOUCH_CLOSE_DISTANCE_PX && touchVelocityY > -0.2) ||
        (totalDy >= TOUCH_FLICK_MIN_DISTANCE_PX &&
          touchVelocityY >= TOUCH_FLICK_VELOCITY_PX_PER_MS);

      touchTracking = false;
      touchPulling = false;

      if (shouldClose) {
        triggerClose("touch");
      } else {
        resetPull(true);
      }
    };

    const handleTouchCancel = () => {
      if (isClosing) return;
      if (touchPulling || touchTracking) {
        resetPull(true);
      }
    };

    const handleWheel = (event: WheelEvent) => {
      if (isClosing) return;
      // Ignore browser pinch-to-zoom wheel events
      if (event.ctrlKey || event.metaKey) return;

      const now = performance.now();
      const gap = now - lastWheelEventAt;

      // macOS trackpad touch-down emits a 0-delta event that terminates prior momentum
      if (event.deltaY === 0 && event.deltaX === 0) {
        ignoreWheelUntilIdle = false;
        return;
      }
      lastWheelEventAt = now;

      if (shouldIgnoreGestureTarget(event.target, scrollEl)) {
        return;
      }

      const deltaY = normalizeWheelDeltaY(event);

      // Scrolling downward into the detail content cancels any accumulated pull
      if (scrollEl.scrollTop > TOP_TOLERANCE_PX || deltaY > 0) {
        if (scrollEl.scrollTop > TOP_TOLERANCE_PX) {
          lastNonTopAt = now;
          ignoreWheelUntilIdle = true;
        }
        if (wheelPullPx > 0) {
          wheelPullPx = Math.max(0, wheelPullPx - Math.max(0, deltaY));
          if (wheelPullPx < WHEEL_ACTIVE_MIN_PX) {
            if (wheelDecayTimer !== null) {
              window.clearTimeout(wheelDecayTimer);
              wheelDecayTimer = null;
            }
            resetPull(true);
          } else {
            const offset = Math.min(64, wheelPullPx * 0.36);
            const progress = wheelPullPx / WHEEL_CLOSE_THRESHOLD_PX;
            applyVisuals(offset, progress, false);
          }
        }
        return;
      }

      // Ignore predominantly horizontal trackpad pans
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        return;
      }

      // Guard against inertial/momentum wheel tails right after scrolling up to the top
      if (ignoreWheelUntilIdle) {
        if (gap <= WHEEL_IDLE_GAP_MS || now - lastNonTopAt <= WHEEL_IDLE_GAP_MS) {
          return;
        }
        ignoreWheelUntilIdle = false;
      } else if (now - lastNonTopAt <= WHEEL_IDLE_GAP_MS) {
        ignoreWheelUntilIdle = true;
        return;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      wheelPullPx += Math.abs(deltaY);

      if (wheelDecayTimer !== null) {
        window.clearTimeout(wheelDecayTimer);
        wheelDecayTimer = null;
      }

      if (wheelPullPx >= WHEEL_CLOSE_THRESHOLD_PX) {
        triggerClose("wheel");
        return;
      }

      if (wheelPullPx >= WHEEL_ACTIVE_MIN_PX) {
        const offset = Math.min(64, wheelPullPx * 0.36);
        const progress = wheelPullPx / WHEEL_CLOSE_THRESHOLD_PX;
        applyVisuals(offset, progress, false);
        updatePullState({
          active: true,
          ready: false,
          source: "wheel",
        });
      }

      wheelDecayTimer = window.setTimeout(() => {
        wheelDecayTimer = null;
        if (!isClosing) {
          resetPull(true);
        }
      }, WHEEL_DECAY_MS);
    };

    scrollEl.addEventListener("scroll", handleScroll, { passive: true });
    scrollEl.addEventListener("touchstart", handleTouchStart, { passive: true });
    scrollEl.addEventListener("touchmove", handleTouchMove, { passive: false });
    scrollEl.addEventListener("touchend", handleTouchEnd, { passive: true });
    scrollEl.addEventListener("touchcancel", handleTouchCancel, {
      passive: true,
    });
    scrollEl.addEventListener("wheel", handleWheel, { passive: false });

    return () => {
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
      }
      if (wheelDecayTimer !== null) {
        window.clearTimeout(wheelDecayTimer);
      }
      scrollEl.removeEventListener("scroll", handleScroll);
      scrollEl.removeEventListener("touchstart", handleTouchStart);
      scrollEl.removeEventListener("touchmove", handleTouchMove);
      scrollEl.removeEventListener("touchend", handleTouchEnd);
      scrollEl.removeEventListener("touchcancel", handleTouchCancel);
      scrollEl.removeEventListener("wheel", handleWheel);

      scrollEl.style.transition = "";
      scrollEl.style.transform = "translate3d(0, 0px, 0)";
      scrollEl.style.opacity = "";

      const backdrop = backdropElRef.current;
      if (backdrop) {
        backdrop.style.transition = "";
        backdrop.style.opacity = "";
      }
    };
  }, [enabled, scrollEl, updatePullState]);

  return {
    scrollRef,
    backdropRef,
    progressRef,
    pullState: enabled ? pullState : IDLE_STATE,
  };
}

interface PullToCloseHandleProps {
  pullState: PullToCloseState;
  progressRef: (node: HTMLDivElement | null) => void;
}

export function PullToCloseHandle({
  pullState,
  progressRef,
}: PullToCloseHandleProps) {
  const { active, ready, source } = pullState;
  const label =
    source === "wheel"
      ? ready
        ? "閉じる"
        : "さらに上へスクロールして閉じる"
      : ready
        ? "離して閉じる"
        : "下に引いて閉じる";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none flex select-none items-center justify-center pt-3 pb-1 sm:pt-3.5"
    >
      <div className="flex h-5 items-center justify-center">
        {active ? (
          <div
            className={`relative inline-flex items-center gap-1 overflow-hidden rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
              ready
                ? "border-brand bg-brand text-white shadow-xs"
                : "border-hairline bg-subtle/90 text-ink-secondary"
            }`}
          >
            {!ready && (
              <div
                ref={progressRef}
                className="pointer-events-none absolute inset-0 origin-left bg-brand/15"
                style={{ transform: "scaleX(0)" }}
              />
            )}
            <span className="relative z-10 leading-none">
              {source === "wheel" ? "↑" : "↓"} {label}
            </span>
          </div>
        ) : (
          <div className="h-1 w-10 rounded-full bg-border-strong/75" />
        )}
      </div>
    </div>
  );
}
