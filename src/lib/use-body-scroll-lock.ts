"use client";

import { useEffect, useRef } from "react";
import { getBrowserModalHistoryController } from "./modal-history";

interface SavedScrollLockState {
  scrollX: number;
  scrollY: number;
  lockedUrl: string;
  htmlOverflow: string;
  htmlOverscroll: string;
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
  bodyOverscroll: string;
}

interface EscapeStackEntry {
  id: number;
  onClose: () => void;
}

export interface UseBodyScrollLockOptions {
  /** Whether pressing the browser Back button closes this overlay (default: true). */
  closeOnBack?: boolean;
}

let scrollLockCount = 0;
let savedScrollLockState: SavedScrollLockState | null = null;

let escapeIdSeq = 0;
const escapeStack: EscapeStackEntry[] = [];
let escapeListenerAttached = false;

function handleGlobalKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  const top = escapeStack[escapeStack.length - 1];
  if (top) {
    top.onClose();
  }
}

function registerEscapeHandler(onClose: () => void): () => void {
  const entry: EscapeStackEntry = {
    id: ++escapeIdSeq,
    onClose,
  };
  escapeStack.push(entry);

  if (!escapeListenerAttached) {
    window.addEventListener("keydown", handleGlobalKeyDown);
    escapeListenerAttached = true;
  }

  return () => {
    const idx = escapeStack.indexOf(entry);
    if (idx !== -1) {
      escapeStack.splice(idx, 1);
    }
    if (escapeStack.length === 0 && escapeListenerAttached) {
      window.removeEventListener("keydown", handleGlobalKeyDown);
      escapeListenerAttached = false;
    }
  };
}

function acquireScrollLock() {
  scrollLockCount += 1;
  if (scrollLockCount > 1) return;

  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const html = document.documentElement;
  const body = document.body;
  const scrollbarWidth = window.innerWidth - html.clientWidth;

  savedScrollLockState = {
    scrollX,
    scrollY,
    lockedUrl: window.location.href,
    htmlOverflow: html.style.overflow,
    htmlOverscroll: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyPaddingRight: body.style.paddingRight,
    bodyOverscroll: body.style.overscrollBehavior,
  };

  html.style.overflow = "hidden";
  html.style.overscrollBehavior = "none";
  body.style.overflow = "hidden";
  body.style.position = "fixed";
  body.style.top = `-${scrollY}px`;
  body.style.left = "0";
  body.style.right = "0";
  body.style.width = "100%";
  body.style.overscrollBehavior = "none";
  if (scrollbarWidth > 0) {
    body.style.paddingRight = `${scrollbarWidth}px`;
  }
}

function releaseScrollLock() {
  if (scrollLockCount <= 0) return;
  scrollLockCount -= 1;
  if (scrollLockCount > 0) return;

  const saved = savedScrollLockState;
  savedScrollLockState = null;
  if (!saved) return;

  const html = document.documentElement;
  const body = document.body;

  html.style.overflow = saved.htmlOverflow;
  html.style.overscrollBehavior = saved.htmlOverscroll;
  body.style.overflow = saved.bodyOverflow;
  body.style.position = saved.bodyPosition;
  body.style.top = saved.bodyTop;
  body.style.left = saved.bodyLeft;
  body.style.right = saved.bodyRight;
  body.style.width = saved.bodyWidth;
  body.style.paddingRight = saved.bodyPaddingRight;
  body.style.overscrollBehavior = saved.bodyOverscroll;

  // Avoid jumping to the previous page's scroll offset after a <Link> navigation.
  if (window.location.href === saved.lockedUrl) {
    window.scrollTo(saved.scrollX, saved.scrollY);
  }
}

/**
 * Locks background scrolling while an overlay is open and wires top-of-stack
 * Escape key and browser Back button dismissal when `onClose` is provided.
 */
export function useBodyScrollLock(
  locked: boolean,
  onClose?: () => void,
  options?: UseBodyScrollLockOptions,
) {
  const onCloseRef = useRef(onClose);
  const hasOnClose = Boolean(onClose);
  const closeOnBack = options?.closeOnBack ?? true;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!locked) return;
    acquireScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, [locked]);

  useEffect(() => {
    if (!locked || !hasOnClose) return;

    const lockedUrl = window.location.href;
    const closeLatest = () => {
      onCloseRef.current?.();
    };

    const unregisterEscape = registerEscapeHandler(closeLatest);
    const historyController = closeOnBack
      ? getBrowserModalHistoryController()
      : null;
    const historyRegistration = historyController?.register(closeLatest);

    return () => {
      unregisterEscape();
      historyRegistration?.unregister();
      if (window.location.href !== lockedUrl) {
        closeLatest();
      } else {
        queueMicrotask(() => {
          if (window.location.href !== lockedUrl) {
            closeLatest();
          }
        });
      }
    };
  }, [locked, hasOnClose, closeOnBack]);
}
