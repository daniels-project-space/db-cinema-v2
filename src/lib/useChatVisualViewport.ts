"use client";

import { useLayoutEffect, type RefObject } from "react";

export function activeChatKeyboardViewport() {
  const viewport = window.visualViewport;
  // Pinch zoom also reduces the visual viewport. Keep native zoom behavior.
  return viewport?.scale === 1 && window.innerWidth <= 1023 && window.innerHeight - viewport.height >= 100
    ? viewport : undefined;
}

export function useChatVisualViewport(
  root: RefObject<HTMLElement | null>,
  enabled: boolean,
  scope?: string | number | null,
  overlayRef?: RefObject<HTMLElement | null>,
  ancestorSelector?: string,
) {
  useLayoutEffect(() => {
    const node = ancestorSelector ? root.current?.closest<HTMLElement>(ancestorSelector) : root.current;
    const viewport = window.visualViewport;
    if (!enabled || !node || !viewport) return;
    const overlay = overlayRef?.current;
    const clear = () => {
      node.style.removeProperty("--chat-visible-height");
      node.style.removeProperty("--chat-keyboard-inset");
      node.removeAttribute("data-chat-keyboard");
      overlay?.style.removeProperty("--chat-visual-top");
      overlay?.style.removeProperty("--chat-visual-height");
    };
    const update = () => {
      if (!activeChatKeyboardViewport()) { clear(); return; }
      const top = Math.max(0, viewport.offsetTop);
      const bottom = top + viewport.height;
      node.style.setProperty("--chat-visible-height", `${Math.max(0, Math.floor(bottom - node.getBoundingClientRect().top))}px`);
      node.style.setProperty("--chat-keyboard-inset", `${Math.max(0, window.innerHeight - bottom)}px`);
      node.setAttribute("data-chat-keyboard", "");
      overlay?.style.setProperty("--chat-visual-top", `${top}px`);
      overlay?.style.setProperty("--chat-visual-height", `${viewport.height}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      clear();
    };
  }, [enabled, scope, overlayRef, root, ancestorSelector]);
}
