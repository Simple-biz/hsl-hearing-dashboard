"use client";

import { useEffect, useRef } from "react";

// Open overlays, newest last. Escape closes only the top one, so a modal
// opened over another closes alone. [HSLD-13-ST81]
const openStack: symbol[] = [];

/** Calls onEscape when Escape is pressed and this is the topmost open overlay.
 *  Pass `open` from a component that stays mounted while closed (it renders
 *  null), or it would sit on the list and take Escape from real overlays. */
export function useEscapeKey(onEscape: () => void, open = true) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });

  useEffect(() => {
    if (!open) return;
    const id = Symbol("overlay");
    openStack.push(id);
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || openStack[openStack.length - 1] !== id) return;
      // Escape typed in a field never closes a form and loses its typing.
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      latest.current();
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
      openStack.splice(openStack.indexOf(id), 1);
    };
  }, [open]);
}

/** Drop inside a hand-built overlay so Escape closes it like a backdrop click. */
export function EscapeToClose({ onClose }: { onClose: () => void }) {
  useEscapeKey(onClose);
  return null;
}
