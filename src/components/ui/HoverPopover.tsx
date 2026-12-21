"use client";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { computePopoverPlacement, type PopoverSide, type RectLike } from "../fx/popoverPlace";
import { IconPin, IconX } from "./icons";

interface HoverPopoverProps {
  open: boolean;
  anchor: RectLike | null;
  id?: string;
  title?: React.ReactNode;
  pinned?: boolean;
  preferredSide?: PopoverSide;
  width?: number;
  estimatedHeight?: number;
  showConnector?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onClose?: () => void;
  children: React.ReactNode;
}

/**
 * Portal-based, collision-aware glass pop-up using transform positioning and z-index tokens.
 * - Transient hover mode: role="tooltip"
 * - Pinned mode: role="dialog" (non-modal), draggable by header, Escape-closable
 */
export function HoverPopover({
  open,
  anchor,
  id,
  title,
  pinned = false,
  preferredSide = "right",
  width = 276,
  estimatedHeight = 220,
  showConnector = false,
  onMouseEnter,
  onMouseLeave,
  onClose,
  children,
}: HoverPopoverProps) {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; ox: number; oy: number } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setDragOffset({ x: d.ox + (e.clientX - d.startX), y: d.oy + (e.clientY - d.startY) });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [pinned, onClose]);

  if (!open || !anchor || typeof document === "undefined") return null;

  const vp = { width: window.innerWidth, height: window.innerHeight };
  const placed = computePopoverPlacement(
    anchor,
    { width, height: estimatedHeight },
    vp,
    { preferred: preferredSide, offset: 14, margin: 12 },
  );
  const px = placed.x + (pinned ? dragOffset.x : 0);
  const py = placed.y + (pinned ? dragOffset.y : 0);

  const arrowStyle: React.CSSProperties =
    placed.side === "right"
      ? { left: -5, top: placed.arrowOffset - 5, borderLeft: "1px solid var(--ea-border-strong)", borderBottom: "1px solid var(--ea-border-strong)" }
      : placed.side === "left"
        ? { right: -5, top: placed.arrowOffset - 5, borderRight: "1px solid var(--ea-border-strong)", borderTop: "1px solid var(--ea-border-strong)" }
        : placed.side === "bottom"
          ? { top: -5, left: placed.arrowOffset - 5, borderTop: "1px solid var(--ea-border-strong)", borderLeft: "1px solid var(--ea-border-strong)" }
          : { bottom: -5, left: placed.arrowOffset - 5, borderBottom: "1px solid var(--ea-border-strong)", borderRight: "1px solid var(--ea-border-strong)" };

  const ax = anchor.left + anchor.width * 0.5;
  const ay = anchor.top + anchor.height * 0.5;
  const bx =
    placed.side === "right"
      ? px
      : placed.side === "left"
        ? px + width
        : px + placed.arrowOffset;
  const by =
    placed.side === "bottom"
      ? py
      : placed.side === "top"
        ? py + estimatedHeight
        : py + placed.arrowOffset;

  return createPortal(
    <>
      {showConnector && !pinned && (
        <svg
          data-portal="true"
          className="pointer-events-none fixed inset-0 h-full w-full"
          style={{ position: "fixed", inset: 0, zIndex: "calc(var(--z-popover) - 1)" }}
          aria-hidden="true"
        >
          <line
            x1={ax}
            y1={ay}
            x2={bx}
            y2={by}
            stroke="rgba(242, 106, 46, 0.55)"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
          <circle cx={ax} cy={ay} r={2.4} fill="#f26a2e" />
        </svg>
      )}
      <div
        ref={popRef}
        id={id}
        data-portal="true"
        role={pinned ? "dialog" : "tooltip"}
        aria-modal={pinned ? false : undefined}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className="ea-popover pointer-events-auto text-[12px] leading-snug text-[var(--ea-text)]"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width,
          zIndex: pinned ? "calc(var(--z-popover) + 1)" : "var(--z-popover)",
          transform: `translate3d(${px}px, ${py}px, 0)`,
          transition: pinned ? undefined : "transform 130ms cubic-bezier(0.2, 0, 0, 1)",
        }}
      >
        <div className="ea-pop-enter">
          {!pinned && (
            <span
              aria-hidden="true"
              className="absolute h-2.5 w-2.5 rotate-45 bg-[#0e121c]"
              style={arrowStyle}
            />
          )}
          {(title || pinned) && (
            <div
              className={`flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 ${
                pinned ? "cursor-grab active:cursor-grabbing" : ""
              }`}
              onPointerDown={
                pinned
                  ? (e) => {
                      if ((e.target as HTMLElement).closest("button")) return;
                      dragRef.current = {
                        startX: e.clientX,
                        startY: e.clientY,
                        ox: dragOffset.x,
                        oy: dragOffset.y,
                      };
                    }
                  : undefined
              }
            >
              <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-100">
                {pinned && <IconPin size={11} className="shrink-0 text-[#f26a2e]" />}
                <span className="truncate">{title}</span>
              </div>
              {pinned && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close pinned popover"
                  className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/15 text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <IconX size={11} />
                </button>
              )}
            </div>
          )}
          <div className="px-3 py-2">{children}</div>
        </div>
      </div>
    </>,
    document.body,
  );
}
