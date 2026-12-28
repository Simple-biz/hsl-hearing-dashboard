"use client";

import { useEffect, useId, useRef } from "react";
import { Separator } from "@/components/ui/separator";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { cn } from "@/lib/utils";
import { useEscapeKey } from "@/hooks/use-escape-key";

interface ModalShellProps {
  /** Modal title shown in the header */
  title: string;
  /** Optional Lucide icon rendered before the title */
  icon?: React.ElementType;
  /** Called when backdrop is clicked or Escape is pressed */
  onClose: () => void;
  /** Tailwind max-width class — defaults to "max-w-md" */
  maxWidth?: string;
  /** Buttons / controls rendered to the left of the close button in the header */
  actions?: React.ReactNode;
  children: React.ReactNode;
  /**
   * "default" — wraps children in `overflow-y-auto flex-1` (simple single-scroll modals).
   * "bare"    — renders children directly as flex children of the panel, giving
   *             complex modals (multi-zone scroll, split-pane, sticky headers, footers)
   *             full control over their internal layout.
   */
  layout?: "default" | "bare";
}

/**
 * Shared modal wrapper used across the dashboard.
 *
 * All layouts share:
 *   - bg-black/60 backdrop-blur-sm backdrop
 *   - animate-in fade-in-0 zoom-in-95 entry animation
 *   - Escape key dismiss + body scroll lock
 *   - Consistent header (title + optional icon + optional actions + close button)
 *   - Separator below header
 *
 * Use layout="bare" for modals with multiple internal scroll zones, sticky
 * column headers, pagination footers, or split-pane layouts (e.g. HearingsModal,
 * PostHrgModal, TeamStatsModal). Children become direct flex children of the panel.
 *
 * Use layout="default" (or omit) for simple single-scroll content
 * (e.g. report detail modals).
 */
export function ModalShell({
  title,
  icon: Icon,
  onClose,
  maxWidth = "max-w-md",
  actions,
  children,
  layout = "default",
}: ModalShellProps) {
  useBodyScrollLock(true);

  useEscapeKey(onClose); // [HSLD-13-ST81]

  // Screen readers hear a dialog; focus moves into it on open and goes back
  // to where it was on close. [HSLD-13-ST81]
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // A child field with autoFocus keeps its focus.
    if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative w-full rounded-xl border bg-card shadow-2xl outline-none",
          "animate-in fade-in-0 zoom-in-95",
          "max-h-[92vh] sm:max-h-[88vh] flex flex-col overflow-hidden",
          maxWidth,
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 shrink-0 gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {Icon && (
              <Icon size={17} className="text-muted-foreground shrink-0" />
            )}
            <h2 id={titleId} className="text-base font-semibold truncate">{title}</h2>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            {actions}
            {/* SVG close button — matches settings & admin pattern */}
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <svg width="14" height="14" viewBox="0 0 14 14">
                <path
                  d="M1 1l12 12M13 1L1 13"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <Separator />

        {/*
         * "default": single overflow-y-auto scroll container — for simple modals.
         * "bare":    children are direct flex children of the panel so they can
         *            define their own sections (filters, sticky headers, split panes,
         *            paginated footers, etc.) without fighting a wrapper scroll context.
         */}
        {layout === "default" ? (
          <div className="overflow-y-auto flex-1">
            {children}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
