"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconCommand } from "./ui";

export interface PaletteAction {
  id: string;
  group: string;
  label: string;
  keywords?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  actions: PaletteAction[];
}

export default function CommandPalette({ open, onClose, onSelect, actions }: Props) {
  const [query, setQuery] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q) ||
        (a.keywords?.toLowerCase().includes(q) ?? false),
    );
  }, [actions, query]);

  const clampedIdx = Math.max(0, Math.min(filtered.length - 1, idx));

  const runSelected = (targetIdx: number) => {
    const item = filtered[targetIdx];
    if (!item) return;
    setQuery("");
    setIdx(0);
    onClose();
    onSelect(item.id);
  };

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/75 p-4 pt-[12vh] backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={() => {
        setQuery("");
        setIdx(0);
        onClose();
      }}
    >
      <div
        className="fl-card w-full max-w-lg overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-slate-700/80 px-3 py-2.5">
          <span className="mr-2 text-slate-400" aria-hidden="true"><IconCommand size={13} /></span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setQuery("");
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runSelected(clampedIdx);
              }
            }}
            placeholder="Jump to tab, run scenario, switch strategy, toggle layer…"
            aria-label="Search commands"
            className="w-full bg-transparent text-[14px] text-slate-100 placeholder-slate-500 focus:outline-none"
          />
          <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-400">
            Esc
          </kbd>
        </div>

        <ul className="max-h-72 overflow-y-auto p-1.5" role="listbox">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-[13px] text-slate-400">
              No matching commands
            </li>
          ) : (
            filtered.map((a, i) => {
              const active = i === clampedIdx;
              return (
                <li key={a.id} role="option" aria-selected={active}>
                  <button
                    type="button"
                    onMouseEnter={() => setIdx(i)}
                    onClick={() => runSelected(i)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[7px] px-3 py-2 text-left text-[13px] transition ${
                      active ? "bg-orange-500 text-slate-950 font-semibold" : "text-slate-200 hover:bg-slate-800"
                    }`}
                  >
                    <span>{a.label}</span>
                    <span className={`text-[11px] ${active ? "text-slate-900" : "text-slate-400"}`}>
                      {a.group}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
