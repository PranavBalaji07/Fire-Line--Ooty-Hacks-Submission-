"use client";
import React, { useEffect, useRef } from "react";
import { IconCopy, IconCrosshair, IconFlame, IconPin, IconReset } from "../ui";

export interface ContextMenuState {
  screenX: number;
  screenY: number;
  cellY: number;
  cellX: number;
}

interface Props {
  menu: ContextMenuState | null;
  onClose: () => void;
  onInspect: (y: number, x: number) => void;
  onSetIgnition?: (y: number, x: number) => void;
  onCopyCoords: (y: number, x: number) => void;
  onResetZoom: () => void;
}

export function MapContextMenu({
  menu,
  onClose,
  onInspect,
  onSetIgnition,
  onCopyCoords,
  onResetZoom,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const itemCls =
    "flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-slate-200 transition hover:bg-white/10 hover:text-white";

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for cell (${menu.cellY}, ${menu.cellX})`}
      className="fixed z-[85] min-w-[186px] rounded-[10px] border border-white/15 bg-[#0c0f17]/96 p-1.5 shadow-2xl backdrop-blur-md"
      style={{
        left: Math.min(typeof window !== "undefined" ? window.innerWidth - 200 : menu.screenX, Math.max(8, menu.screenX)),
        top: Math.min(typeof window !== "undefined" ? window.innerHeight - 170 : menu.screenY, Math.max(8, menu.screenY)),
      }}
    >
      <div className="mb-1 border-b border-white/10 px-2 py-1 font-mono text-[11px] text-[var(--ea-text-muted)]">
        Cell ({menu.cellY}, {menu.cellX})
      </div>
      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          onInspect(menu.cellY, menu.cellX);
          onClose();
        }}
      >
        <IconCrosshair size={13} className="text-[#4ea1d9]" />
        Inspect cell
      </button>
      {onSetIgnition && (
        <button
          type="button"
          role="menuitem"
          className={itemCls}
          onClick={() => {
            onSetIgnition(menu.cellY, menu.cellX);
            onClose();
          }}
        >
          <IconFlame size={13} className="text-[#f26a2e]" />
          Set ignition here
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          onCopyCoords(menu.cellY, menu.cellX);
          onClose();
        }}
      >
        <IconCopy size={13} className="text-slate-300" />
        Copy coordinates
      </button>
      <button
        type="button"
        role="menuitem"
        className={itemCls}
        onClick={() => {
          onResetZoom();
          onClose();
        }}
      >
        <IconReset size={13} className="text-slate-300" />
        Reset zoom and pan
      </button>
      <div className="mt-1 border-t border-white/10 px-2 pt-1 text-[10px] text-[var(--ea-text-dim)]">
        <span className="inline-flex items-center gap-1">
          <IconPin size={10} /> Shift+drag to measure
        </span>
      </div>
    </div>
  );
}
