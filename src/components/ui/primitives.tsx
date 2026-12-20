"use client";
import React, { useEffect, useId, useRef, useState } from "react";

/* ---------------- Card ---------------- */
export function Card({
  children,
  className = "",
  as: Tag = "div",
  id,
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "section" | "article" | "aside";
  id?: string;
}) {
  return (
    <Tag id={id} className={`fl-card p-4 ${className}`}>
      {children}
    </Tag>
  );
}

/* ---------------- Badge ---------------- */
export type BadgeTone =
  | "neutral"
  | "a"
  | "b"
  | "good"
  | "warn"
  | "bad"
  | "purple"
  | "synthetic"
  | "real";

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: "border-slate-600/80 bg-slate-800/80 text-slate-200",
  a: "border-sky-500/60 bg-sky-950/70 text-sky-200",
  b: "border-orange-500/60 bg-orange-950/70 text-orange-200",
  good: "border-teal-500/60 bg-teal-950/70 text-teal-200",
  warn: "border-amber-500/60 bg-amber-950/70 text-amber-200",
  bad: "border-pink-500/60 bg-pink-950/70 text-pink-200",
  purple: "border-violet-500/60 bg-violet-950/70 text-violet-200",
  synthetic: "border-amber-500/70 bg-amber-950/90 text-amber-200",
  real: "border-teal-500/70 bg-teal-950/90 text-teal-200",
};

export function Badge({
  children,
  tone = "neutral",
  className = "",
  title,
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] leading-tight font-medium whitespace-nowrap ${BADGE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/* ---------------- SyntheticWatermark / Caption ---------------- */
export function SyntheticMark({
  source,
  variant = "caption",
  className = "",
}: {
  source?: "real" | "synthetic" | string;
  variant?: "caption" | "pill";
  className?: string;
}) {
  const isReal = source === "real";
  if (isReal) return null;
  if (variant === "pill") {
    return (
      <Badge tone="synthetic" className={`font-bold tracking-wide uppercase ${className}`}>
        <span aria-hidden="true">▲</span> SYNTHETIC DATA
      </Badge>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 text-[12px] font-medium tracking-wide text-amber-300/90 uppercase ${className}`}
    >
      <span aria-hidden="true">▲</span> SYNTHETIC DATA — illustrative dry-run output
    </span>
  );
}

/* ---------------- KpiCard ---------------- */
export interface KpiDelta {
  text: string;
  direction: "up" | "down" | "flat";
  semantic: "good" | "bad" | "neutral";
  sub?: string;
}

export function KpiCard({
  label,
  value,
  unit,
  delta,
  sparkline,
  note,
  accent = "neutral",
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: KpiDelta;
  sparkline?: React.ReactNode;
  note?: string;
  accent?: "neutral" | "a" | "b" | "good";
}) {
  const accentBar =
    accent === "a"
      ? "bg-sky-400"
      : accent === "b"
        ? "bg-orange-400"
        : accent === "good"
          ? "bg-teal-400"
          : "bg-slate-600";
  const deltaTone: BadgeTone =
    delta?.semantic === "good" ? "good" : delta?.semantic === "bad" ? "bad" : "neutral";
  const arrow = delta?.direction === "down" ? "↓" : delta?.direction === "up" ? "↑" : "→";

  return (
    <div className="fl-card relative flex flex-col justify-between overflow-hidden p-4">
      <div className={`absolute top-0 left-0 h-0.5 w-full opacity-75 ${accentBar}`} aria-hidden="true" />
      <div className="flex items-start justify-between gap-2">
        <span className="text-[12px] font-medium tracking-wide text-slate-400 uppercase">{label}</span>
        {sparkline && <div className="shrink-0">{sparkline}</div>}
      </div>
      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="tnum text-[28px] leading-none font-bold tracking-tight text-slate-100">{value}</span>
        {unit && <span className="text-[13px] font-medium text-slate-400">{unit}</span>}
      </div>
      {(delta || note) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5">
          {delta ? (
            <Badge tone={deltaTone} title={delta.sub}>
              <span aria-hidden="true">{arrow}</span>
              <span className="tnum">{delta.text}</span>
            </Badge>
          ) : (
            <span />
          )}
          {note && <span className="text-[12px] text-slate-400">{note}</span>}
        </div>
      )}
    </div>
  );
}

/* ---------------- Tabs ---------------- */
export interface TabItem<T extends string> {
  id: T;
  label: string;
  badge?: string;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel = "Dashboard sections",
  className = "",
}: {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % items.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next >= 0) {
      e.preventDefault();
      onChange(items[next].id);
      refs.current[next]?.focus();
    }
  };
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap gap-1 rounded-[10px] border border-slate-700/80 bg-slate-900/90 p-1 ${className}`}
    >
      {items.map((item, idx) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, idx)}
            className={`inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[13px] font-medium transition ${
              active
                ? "bg-orange-500 text-slate-950 shadow-sm"
                : "text-slate-300 hover:bg-slate-800 hover:text-white"
            }`}
          >
            <span>{item.label}</span>
            {item.badge && (
              <span
                className={`rounded px-1 text-[11px] font-semibold ${
                  active ? "bg-slate-950/20 text-slate-950" : "bg-slate-700 text-slate-200"
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- SegmentedControl ---------------- */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "sm",
  className = "",
}: {
  options: ReadonlyArray<{ value: T; label: string; color?: string }>;
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
  size?: "xs" | "sm";
  className?: string;
}) {
  const pad = size === "xs" ? "px-2 py-0.5 text-[12px]" : "px-2.5 py-1 text-[13px]";
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex rounded-[8px] border border-slate-700 bg-slate-950/80 p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1 rounded-[6px] font-medium transition ${pad} ${
              active
                ? "bg-slate-700 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {opt.color && (
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: opt.color }}
                aria-hidden="true"
              />
            )}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------- Slider ---------------- */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  disabled,
  className = "",
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`space-y-1 ${className}`}>
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <label htmlFor={id} className="font-medium text-slate-300">
          {label}
        </label>
        <span className="tnum text-slate-400">{format ? format(value) : String(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-700 accent-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
      />
    </div>
  );
}

/* ---------------- Toggle ---------------- */
export function Toggle({
  label,
  checked,
  onChange,
  description,
  disabled,
  swatch,
  className = "",
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  disabled?: boolean;
  swatch?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`flex items-center justify-between gap-2 ${className}`}>
      <label htmlFor={id} className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px] text-slate-200">
        {swatch && (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-sm border border-white/20"
            style={{ backgroundColor: swatch }}
            aria-hidden="true"
          />
        )}
        <span className="truncate">
          {label}
          {description && <span className="block text-[12px] text-slate-400">{description}</span>}
        </span>
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-40 ${
          checked
            ? "border-orange-400/70 bg-orange-500"
            : "border-slate-600 bg-slate-800"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

/* ---------------- Tooltip ---------------- */
export function Tooltip({
  content,
  children,
  className = "",
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      aria-describedby={open ? id : undefined}
    >
      {children}
      {open && (
        <span
          id={id}
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-max max-w-xs -translate-x-1/2 rounded-[8px] border border-slate-600 bg-slate-900 px-2.5 py-1.5 text-[12px] leading-snug text-slate-100 shadow-lg"
        >
          {content}
        </span>
      )}
    </span>
  );
}

/* ---------------- Legend ---------------- */
export interface LegendItem {
  label: string;
  color: string;
  shape?: "square" | "circle" | "diamond" | "line" | "hatch";
}

export function Legend({
  items,
  className = "",
}: {
  items: LegendItem[];
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-300 ${className}`}>
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          {it.shape === "circle" ? (
            <span
              className="inline-block h-2.5 w-2.5 rounded-full border border-white/25"
              style={{ backgroundColor: it.color }}
              aria-hidden="true"
            />
          ) : it.shape === "diamond" ? (
            <span
              className="inline-block h-2.5 w-2.5 rotate-45 border border-white/25"
              style={{ backgroundColor: it.color }}
              aria-hidden="true"
            />
          ) : it.shape === "line" ? (
            <span
              className="inline-block h-0.5 w-3.5 rounded"
              style={{ backgroundColor: it.color }}
              aria-hidden="true"
            />
          ) : it.shape === "hatch" ? (
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm border border-sky-300/70"
              style={{
                backgroundImage: `repeating-linear-gradient(45deg, ${it.color}, ${it.color} 2px, transparent 2px, transparent 4px)`,
              }}
              aria-hidden="true"
            />
          ) : (
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm border border-white/20"
              style={{ backgroundColor: it.color }}
              aria-hidden="true"
            />
          )}
          <span>{it.label}</span>
        </span>
      ))}
    </div>
  );
}

/* ---------------- EmptyState ---------------- */
export function EmptyState({
  icon = "◌",
  title,
  description,
  action,
  className = "",
}: {
  icon?: string;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[12px] border border-dashed border-slate-700 bg-slate-900/50 px-6 py-10 text-center ${className}`}
    >
      <span className="mb-2 text-2xl text-slate-400" aria-hidden="true">
        {icon}
      </span>
      <h3 className="text-[16px] font-semibold text-slate-100">{title}</h3>
      <p className="mt-1 max-w-lg text-[13px] text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------------- Skeleton ---------------- */
export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-[6px] bg-slate-800/90 ${className}`}
      aria-hidden="true"
    />
  );
}

/* ---------------- Modal ---------------- */
export function Modal({
  open,
  onClose,
  title,
  children,
  maxWidth = "max-w-xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`fl-card w-full ${maxWidth} max-h-[85vh] overflow-y-auto p-5`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-slate-700/80 pb-2">
          <h2 className="text-[16px] font-semibold text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[13px] text-slate-300 hover:bg-slate-700 hover:text-white"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------------- Toast ---------------- */
export interface ToastMessage {
  id: number;
  tone: "info" | "success" | "error";
  title: string;
  detail?: string;
  retry?: () => void;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div
      aria-live="polite"
      className="no-print fixed right-4 bottom-4 z-[60] flex w-full max-w-sm flex-col gap-2"
    >
      {toasts.map((t) => {
        const cls =
          t.tone === "error"
            ? "border-pink-500/60 bg-slate-900 text-pink-100"
            : t.tone === "success"
              ? "border-teal-500/60 bg-slate-900 text-teal-100"
              : "border-sky-500/60 bg-slate-900 text-sky-100";
        return (
          <div
            key={t.id}
            role="status"
            className={`flex items-start justify-between gap-3 rounded-[10px] border p-3 text-[13px] shadow-xl ${cls}`}
          >
            <div className="min-w-0">
              <div className="font-semibold">{t.title}</div>
              {t.detail && <div className="mt-0.5 text-[12px] text-slate-300">{t.detail}</div>}
              {t.retry && (
                <button
                  type="button"
                  onClick={() => {
                    onDismiss(t.id);
                    t.retry?.();
                  }}
                  className="mt-2 rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-[12px] font-medium text-white hover:bg-slate-700"
                >
                  Retry
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="shrink-0 text-slate-400 hover:text-white"
            >
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}
