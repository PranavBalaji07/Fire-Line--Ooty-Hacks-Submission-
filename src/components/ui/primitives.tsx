"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { HoverPopover } from "./HoverPopover";
import { HoverIntentController } from "../fx/hoverIntent";
import {
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconInfo,
  IconTriangle,
  IconX,
} from "./icons";

/* ---------------- Card ---------------- */
export function Card({
  children,
  className = "",
  as: Tag = "div",
  id,
  spotlight = true,
}: {
  children: React.ReactNode;
  className?: string;
  as?: "div" | "section" | "article" | "aside";
  id?: string;
  spotlight?: boolean;
}) {
  return (
    <Tag id={id} className={`fl-card p-4 ${spotlight ? "ea-spotlight-card" : ""} ${className}`}>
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
  | "benchmark"
  | "real";

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: "border-white/15 bg-slate-900/75 text-slate-200",
  a: "border-[#4ea1d9]/55 bg-[#0c1d2b]/80 text-[#b7e0fb]",
  b: "border-[#f26a2e]/55 bg-[#29140c]/80 text-[#ffd2bc]",
  good: "border-[#38b8a6]/55 bg-[#0b2321]/80 text-[#a9f2e6]",
  warn: "border-[#e5a93c]/55 bg-[#261d0b]/80 text-[#fbe2b1]",
  bad: "border-[#d96b96]/55 bg-[#27101b]/80 text-[#f5c7d9]",
  purple: "border-[#9b82f3]/55 bg-[#1b1530]/80 text-[#dcd2ff]",
  synthetic: "border-[#e5a93c]/70 bg-[#271c08]/95 text-[#fce1ad]",
  benchmark: "border-[#4ea1d9]/70 bg-[#0d1d2b]/95 text-[#bfe4fc]",
  real: "border-[#38b8a6]/70 bg-[#0a2320]/95 text-[#adf3e8]",
};

export function formatDataSourceLabel(source?: string, compact = false): string {
  if (source === "real") return compact ? "REAL" : "REAL DATA";
  if (source === "benchmark") return compact ? "BENCHMARK (synth)" : "ORGANISER BENCHMARK (synthetic)";
  return compact ? "SYNTHETIC" : "SYNTHETIC DATA";
}

export function dataSourceTone(source?: string): BadgeTone {
  if (source === "real") return "real";
  if (source === "benchmark") return "benchmark";
  return "synthetic";
}

export function Badge({
  children,
  tone = "neutral",
  className = "",
  title,
  popoverContent,
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
  title?: string;
  popoverContent?: React.ReactNode;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const ctrlRef = useRef<HoverIntentController<string> | null>(null);
  const [pop, setPop] = useState<{ open: boolean; anchor: DOMRect | null }>({ open: false, anchor: null });
  const popId = useId();

  useEffect(() => {
    if (!popoverContent) return;
    const c = new HoverIntentController<string>();
    ctrlRef.current = c;
    const unsub = c.subscribe((st) => {
      const open = st.popupKey !== null || st.pinnedKey !== null;
      setPop({ open, anchor: open && ref.current ? ref.current.getBoundingClientRect() : null });
    });
    return () => {
      unsub();
      c.dispose();
    };
  }, [popoverContent]);

  return (
    <span
      ref={ref}
      title={popoverContent ? undefined : title}
      tabIndex={popoverContent ? 0 : undefined}
      aria-describedby={popoverContent && pop.open ? popId : undefined}
      onMouseEnter={popoverContent ? () => ctrlRef.current?.enter("badge") : undefined}
      onMouseLeave={popoverContent ? () => ctrlRef.current?.leave() : undefined}
      onFocus={popoverContent ? () => ctrlRef.current?.enter("badge", { immediate: true }) : undefined}
      onBlur={popoverContent ? () => ctrlRef.current?.forceCloseHover() : undefined}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap ${BADGE_CLASSES[tone]} ${popoverContent ? "cursor-help" : ""} ${className}`}
    >
      {children}
      {popoverContent && (
        <HoverPopover
          open={pop.open}
          id={popId}
          anchor={pop.anchor}
          preferredSide="bottom"
          width={290}
          estimatedHeight={135}
          onMouseEnter={() => ctrlRef.current?.enterPopup()}
          onMouseLeave={() => ctrlRef.current?.leavePopup()}
        >
          {popoverContent}
        </HoverPopover>
      )}
    </span>
  );
}

/* ---------------- SyntheticWatermark / Caption ---------------- */
export function SyntheticMark({
  source,
  variant = "caption",
  className = "",
}: {
  source?: "real" | "benchmark" | "synthetic" | string;
  variant?: "caption" | "pill";
  className?: string;
}) {
  if (source === "real") return null;
  const isBenchmark = source === "benchmark";
  if (variant === "pill") {
    return (
      <Badge tone={isBenchmark ? "benchmark" : "synthetic"} className={`font-bold tracking-wider uppercase ${className}`}>
        <IconTriangle size={9} />
        {isBenchmark ? "ORGANISER BENCHMARK (synthetic)" : "SYNTHETIC DATA"}
      </Badge>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium tracking-wider uppercase ${
        isBenchmark ? "text-[#7cc4f0]" : "text-[#e5a93c]"
      } ${className}`}
    >
      <IconTriangle size={9} />
      {isBenchmark
        ? "ORGANISER BENCHMARK (synthetic) - PS 01 supplied benchmark"
        : "SYNTHETIC DATA - illustrative dry-run output"}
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
  className = "",
  hoverDetail,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: KpiDelta;
  sparkline?: React.ReactNode;
  note?: string;
  accent?: "neutral" | "a" | "b" | "good";
  className?: string;
  hoverDetail?: React.ReactNode;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const ctrlRef = useRef<HoverIntentController<string> | null>(null);
  const [pop, setPop] = useState<{ open: boolean; anchor: DOMRect | null }>({ open: false, anchor: null });
  const popId = useId();
  useEffect(() => {
    if (!hoverDetail && !delta?.sub) return;
    const c = new HoverIntentController<string>();
    ctrlRef.current = c;
    const unsub = c.subscribe((st) => {
      const open = st.popupKey !== null || st.pinnedKey !== null;
      setPop({ open, anchor: open && cardRef.current ? cardRef.current.getBoundingClientRect() : null });
    });
    return () => {
      unsub();
      c.dispose();
    };
  }, [hoverDetail, delta?.sub]);

  const accentBar =
    accent === "a"
      ? "bg-[#4ea1d9]"
      : accent === "b"
        ? "bg-[#f26a2e]"
        : accent === "good"
          ? "bg-[#38b8a6]"
          : "bg-slate-600";
  const deltaTone: BadgeTone =
    delta?.semantic === "good" ? "good" : delta?.semantic === "bad" ? "bad" : "neutral";
  const DeltaIcon =
    delta?.direction === "down"
      ? IconArrowDown
      : delta?.direction === "up"
        ? IconArrowUp
        : IconArrowRight;
  const hasPopup = Boolean(hoverDetail || delta?.sub);

  return (
    <div
      ref={cardRef}
      data-tilt-card="true"
      tabIndex={hasPopup ? 0 : undefined}
      aria-describedby={hasPopup && pop.open ? popId : undefined}
      onMouseEnter={hasPopup ? () => ctrlRef.current?.enter("kpi") : undefined}
      onMouseLeave={hasPopup ? () => ctrlRef.current?.leave() : undefined}
      onFocus={hasPopup ? () => ctrlRef.current?.enter("kpi", { immediate: true }) : undefined}
      onBlur={hasPopup ? () => ctrlRef.current?.forceCloseHover() : undefined}
      className={`fl-card ea-spotlight-card relative flex flex-col justify-between overflow-hidden p-4 transition-transform duration-150 ${className}`}
    >
      <div className={`absolute top-0 left-0 h-0.5 w-full opacity-80 ${accentBar}`} aria-hidden="true" />
      <div className="flex items-start justify-between gap-2">
        <span className="ea-label">{label}</span>
        {sparkline && <div className="shrink-0">{sparkline}</div>}
      </div>
      <div className="mt-2.5 flex items-baseline gap-1.5">
        <span className="tnum text-[32px] leading-none font-semibold tracking-tight text-[var(--ea-text)]">
          {value}
        </span>
        {unit && <span className="text-[12px] font-medium text-[var(--ea-text-muted)]">{unit}</span>}
      </div>
      {(delta || note) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5">
          {delta ? (
            <Badge tone={deltaTone} title={delta.sub}>
              <DeltaIcon size={11} />
              <span className="tnum">{delta.text}</span>
            </Badge>
          ) : (
            <span />
          )}
          {note && <span className="text-[11px] text-[var(--ea-text-muted)]">{note}</span>}
        </div>
      )}
      {hasPopup && (
        <HoverPopover
          open={pop.open}
          id={popId}
          anchor={pop.anchor}
          title={label}
          preferredSide="bottom"
          width={256}
          estimatedHeight={110}
          onMouseEnter={() => ctrlRef.current?.enterPopup()}
          onMouseLeave={() => ctrlRef.current?.leavePopup()}
        >
          {hoverDetail ?? (
            <div className="space-y-1 text-[11px] text-slate-300">
              {sparkline && <div className="mb-1">{sparkline}</div>}
              <div><b>{value}</b> {unit ?? ""}</div>
              {delta?.sub && <div className="text-[var(--ea-text-muted)]">{delta.sub}</div>}
            </div>
          )}
        </HoverPopover>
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
  const listRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [pill, setPill] = useState<{ left: number; width: number }>({ left: 4, width: 0 });
  const activeIdx = Math.max(0, items.findIndex((i) => i.id === value));
  const targetIdx = hoverIdx !== null ? hoverIdx : activeIdx;

  useEffect(() => {
    const el = refs.current[targetIdx];
    const list = listRef.current;
    if (!el || !list) return;
    const lr = list.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    setPill({ left: er.left - lr.left + list.scrollLeft, width: er.width });
  }, [targetIdx, items]);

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
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      onMouseLeave={() => setHoverIdx(null)}
      className={`relative inline-flex max-w-full flex-nowrap gap-1 overflow-x-auto rounded-[10px] border border-white/10 bg-[#0d1017]/90 p-1 ${className}`}
    >
      {pill.width > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-0 rounded-[7px] bg-[#f26a2e]/20 ring-1 ring-[#f26a2e]/45"
          style={{
            width: pill.width,
            transform: `translate3d(${pill.left}px, 0, 0)`,
            transition: "transform 180ms cubic-bezier(0.2, 0, 0, 1), width 180ms cubic-bezier(0.2, 0, 0, 1)",
          }}
        />
      )}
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
            data-magnetic="true"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onMouseEnter={() => setHoverIdx(idx)}
            onFocus={() => setHoverIdx(idx)}
            onBlur={() => setHoverIdx(null)}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, idx)}
            className={`relative z-10 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 py-1.5 text-[13px] font-medium transition ${
              active
                ? "bg-[#f26a2e] text-[#090b0f] shadow-sm"
                : "text-[var(--ea-text-muted)] hover:text-[var(--ea-text)]"
            }`}
          >
            <span>{item.label}</span>
            {item.badge && (
              <span
                className={`rounded px-1 text-[11px] font-semibold ${
                  active ? "bg-black/20 text-[#090b0f]" : "bg-white/10 text-slate-200"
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
  const pad = size === "xs" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-[12px]";
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex rounded-[8px] border border-white/10 bg-[#090b0f]/90 p-0.5 ${className}`}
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
                ? "bg-white/14 text-white shadow-sm"
                : "text-[var(--ea-text-muted)] hover:text-[var(--ea-text)]"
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
        <span className="tnum font-mono text-[11px] text-[var(--ea-text-muted)]">
          {format ? format(value) : String(value)}
        </span>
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
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[#f26a2e] disabled:cursor-not-allowed disabled:opacity-40"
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
      <label htmlFor={id} className="flex min-w-0 cursor-pointer items-center gap-2 text-[12px] text-slate-200">
        {swatch && (
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-sm border border-white/25"
            style={{ backgroundColor: swatch }}
            aria-hidden="true"
          />
        )}
        <span className="truncate">
          {label}
          {description && <span className="block text-[11px] text-[var(--ea-text-muted)]">{description}</span>}
        </span>
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        data-magnetic="true"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-40 ${
          checked
            ? "border-[#ff8c42]/70 bg-[#f26a2e]"
            : "border-white/20 bg-white/10"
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
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-max max-w-xs -translate-x-1/2 rounded-[8px] border border-white/20 bg-[#0d1018]/95 px-2.5 py-1.5 text-[11px] leading-snug text-slate-100 shadow-lg"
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
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300 ${className}`}>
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
              className="inline-block h-2.5 w-2.5 rounded-sm border border-[#7ac3f0]/70"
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
  icon,
  title,
  description,
  action,
  className = "",
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-[12px] border border-dashed border-white/15 bg-[#0c0f16]/70 px-6 py-10 text-center ${className}`}
    >
      <span className="mb-2 text-[var(--ea-text-muted)]" aria-hidden="true">
        {icon ?? <IconInfo size={20} />}
      </span>
      <h3 className="text-[15px] font-semibold text-slate-100">{title}</h3>
      <p className="mt-1 max-w-lg text-[13px] text-[var(--ea-text-muted)]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/* ---------------- Skeleton (single-pass shimmer) ---------------- */
export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return (
    <div
      className={`ea-skeleton rounded-[6px] ${className}`}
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className={`fl-card ea-enter w-full ${maxWidth} max-h-[85vh] overflow-y-auto p-5`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2 border-b border-white/10 pb-2">
          <h2 className="text-[15px] font-semibold text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <IconX size={14} />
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
            ? "border-[#d96b96]/60 bg-[#140c12]/95 text-[#f7d0df]"
            : t.tone === "success"
              ? "border-[#38b8a6]/60 bg-[#0b1514]/95 text-[#baf5eb]"
              : "border-[#4ea1d9]/60 bg-[#0c131c]/95 text-[#c7e6fb]";
        return (
          <div
            key={t.id}
            role="status"
            className={`ea-enter flex items-start justify-between gap-3 rounded-[10px] border p-3 text-[12px] shadow-xl ${cls}`}
          >
            <div className="min-w-0">
              <div className="font-semibold">{t.title}</div>
              {t.detail && <div className="mt-0.5 text-[11px] text-slate-300">{t.detail}</div>}
              {t.retry && (
                <button
                  type="button"
                  onClick={() => {
                    onDismiss(t.id);
                    t.retry?.();
                  }}
                  className="mt-2 rounded border border-white/20 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-white/20"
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
              <IconX size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
