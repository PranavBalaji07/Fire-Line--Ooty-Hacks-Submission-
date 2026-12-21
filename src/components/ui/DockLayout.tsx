"use client";
import React, { useEffect, useState } from "react";
import { IconArrowDown, IconArrowUp, IconGrip, IconReset } from "./icons";

export interface DockItem {
  id: string;
  label: string;
  content: React.ReactNode;
}

interface Props {
  storageKey: string;
  items: DockItem[];
  className?: string;
}

function loadOrder(storageKey: string, defaults: string[]): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaults;
    const valid = parsed.filter((id): id is string => typeof id === "string" && defaults.includes(id));
    for (const d of defaults) {
      if (!valid.includes(d)) valid.push(d);
    }
    return valid;
  } catch {
    return defaults;
  }
}

function saveOrder(storageKey: string, order: string[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(order));
  } catch {
    // ignore quota / privacy errors
  }
}

/**
 * Rearrangeable workspace dock container with HTML5 drag-and-drop AND keyboard
 * Move Up / Move Down buttons, persisted in localStorage with a Reset command.
 */
export default function DockLayout({ storageKey, items, className = "" }: Props) {
  const defaultIds = items.map((it) => it.id);
  const [order, setOrder] = useState<string[]>(defaultIds);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setOrder(loadOrder(storageKey, items.map((it) => it.id)));
    }, 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const commit = (next: string[]) => {
    setOrder(next);
    saveOrder(storageKey, next);
  };

  const move = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const cur = [...order];
    const fi = cur.indexOf(fromId);
    const ti = cur.indexOf(toId);
    if (fi < 0 || ti < 0) return;
    cur.splice(fi, 1);
    cur.splice(ti, 0, fromId);
    commit(cur);
  };

  const shift = (id: string, delta: -1 | 1) => {
    const cur = [...order];
    const idx = cur.indexOf(id);
    const nxt = idx + delta;
    if (idx < 0 || nxt < 0 || nxt >= cur.length) return;
    [cur[idx], cur[nxt]] = [cur[nxt], cur[idx]];
    commit(cur);
  };

  const isCustom = order.some((id, idx) => id !== defaultIds[idx]);
  const map = new Map(items.map((it) => [it.id, it]));
  const ordered = order.map((id) => map.get(id)).filter((x): x is DockItem => Boolean(x));

  return (
    <div className={`space-y-3 ${className}`}>
      <div className="no-print flex items-center justify-end gap-2">
        <span className="text-[11px] text-[var(--ea-text-dim)]">
          Dock panels: drag handle or use keyboard arrows
        </span>
        {isCustom && (
          <button
            type="button"
            onClick={() => commit(defaultIds)}
            className="inline-flex items-center gap-1 rounded-[6px] border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <IconReset size={11} />
            Reset layout
          </button>
        )}
      </div>

      {ordered.map((it, idx) => (
        <div
          key={it.id}
          draggable
          onDragStart={() => setDragId(it.id)}
          onDragOver={(e) => {
            e.preventDefault();
            if (dragId && dragId !== it.id) setOverId(it.id);
          }}
          onDragLeave={() => {
            if (overId === it.id) setOverId(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragId) move(dragId, it.id);
            setDragId(null);
            setOverId(null);
          }}
          onDragEnd={() => {
            setDragId(null);
            setOverId(null);
          }}
          className={`group/dock relative space-y-1.5 rounded-[12px] transition ${
            overId === it.id ? "ring-2 ring-[#f26a2e]/70" : ""
          } ${dragId === it.id ? "opacity-60" : ""}`}
        >
          <div className="no-print presenter-hide flex items-center justify-between px-1">
            <div
              data-cursor="grab"
              className="inline-flex cursor-grab items-center gap-1 text-[11px] font-medium tracking-wider text-[var(--ea-text-dim)] uppercase hover:text-slate-200 active:cursor-grabbing"
            >
              <IconGrip size={12} />
              <span>{it.label}</span>
            </div>
            <div className="flex items-center gap-1 opacity-70 transition group-hover/dock:opacity-100">
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => shift(it.id, -1)}
                aria-label={`Move ${it.label} panel up`}
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 disabled:opacity-30"
              >
                <IconArrowUp size={11} />
              </button>
              <button
                type="button"
                disabled={idx === ordered.length - 1}
                onClick={() => shift(it.id, 1)}
                aria-label={`Move ${it.label} panel down`}
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 disabled:opacity-30"
              >
                <IconArrowDown size={11} />
              </button>
            </div>
          </div>
          {it.content}
        </div>
      ))}
    </div>
  );
}
