"use client";
import React, { useState } from "react";
import Link from "next/link";
import {
  Badge,
  Card,
  ContourBackdrop,
  DURATIONS,
  EASINGS,
  IconActivity,
  IconAlert,
  IconArrowDown,
  IconArrowRight,
  IconArrowUp,
  IconChart,
  IconCheck,
  IconClock,
  IconCommand,
  IconCompass,
  IconContrast,
  IconCooldown,
  IconCopy,
  IconCpu,
  IconCrew,
  IconCrosshair,
  IconDatabase,
  IconDot,
  IconDownload,
  IconEngine,
  IconFlag,
  IconFlame,
  IconGrip,
  IconIdle,
  IconInfo,
  IconLayers,
  IconLayout,
  IconMeasure,
  IconMoving,
  IconNext,
  IconPause,
  IconPin,
  IconPlay,
  IconPresenter,
  IconPrev,
  IconPrint,
  IconReset,
  IconSearch,
  IconShield,
  IconSliders,
  IconSpark,
  IconStepBack,
  IconStepForward,
  IconSuppress,
  IconTriangle,
  IconWind,
  IconX,
  IconZoomIn,
  IconZoomOut,
  KpiCard,
  Legend,
  SegmentedControl,
  Slider,
  SPRINGS,
  STRATEGY_COLORS,
  SyntheticMark,
  Toggle,
} from "@/components/ui";

const SWATCHES = [
  { name: "Ink Ground", token: "--ea-bg", hex: "#080a0f" },
  { name: "Glass Surface", token: "--ea-panel-solid", hex: "#10131c" },
  { name: "Elevated Surface", token: "--color-ea-surface-elev", hex: "#161b26" },
  { name: "Ember (B / Active)", token: "--ea-ember", hex: STRATEGY_COLORS.B },
  { name: "Steel Blue (A / Water)", token: "--ea-steel", hex: STRATEGY_COLORS.A },
  { name: "Muted Violet (Forecast)", token: "--ea-violet", hex: STRATEGY_COLORS.purple },
  { name: "Teal (Contained / Good)", token: "--ea-teal", hex: STRATEGY_COLORS.teal },
  { name: "Amber (Synthetic / Warn)", token: "--color-ea-amber", hex: STRATEGY_COLORS.caution },
  { name: "Rose (Settlement / Worse)", token: "--color-ea-rose", hex: STRATEGY_COLORS.bad },
];

const ICONS: Array<[string, React.ComponentType<{ size?: number }>]> = [
  ["Flame", IconFlame],
  ["Engine", IconEngine],
  ["Crew", IconCrew],
  ["Idle", IconIdle],
  ["Moving", IconMoving],
  ["Suppress", IconSuppress],
  ["Cooldown", IconCooldown],
  ["Play", IconPlay],
  ["Pause", IconPause],
  ["StepBack", IconStepBack],
  ["StepForward", IconStepForward],
  ["Prev", IconPrev],
  ["Next", IconNext],
  ["Reset", IconReset],
  ["Layers", IconLayers],
  ["Wind", IconWind],
  ["Compass", IconCompass],
  ["Crosshair", IconCrosshair],
  ["Measure", IconMeasure],
  ["ZoomIn", IconZoomIn],
  ["ZoomOut", IconZoomOut],
  ["Search", IconSearch],
  ["Check", IconCheck],
  ["Close", IconX],
  ["Alert", IconAlert],
  ["Info", IconInfo],
  ["Download", IconDownload],
  ["Copy", IconCopy],
  ["Print", IconPrint],
  ["Command", IconCommand],
  ["Contrast", IconContrast],
  ["Spark", IconSpark],
  ["Chart", IconChart],
  ["Sliders", IconSliders],
  ["Layout", IconLayout],
  ["Presenter", IconPresenter],
  ["Pin", IconPin],
  ["Dot", IconDot],
  ["Triangle", IconTriangle],
  ["ArrowRight", IconArrowRight],
  ["ArrowUp", IconArrowUp],
  ["ArrowDown", IconArrowDown],
  ["Flag", IconFlag],
  ["Database", IconDatabase],
  ["Cpu", IconCpu],
  ["Grip", IconGrip],
  ["Activity", IconActivity],
  ["Shield", IconShield],
  ["Clock", IconClock],
];

const TYPE_SCALE = [
  { px: 11, label: "Small-caps telemetry / badge" },
  { px: 12, label: "Control labels / table headers" },
  { px: 13, label: "Body copy / dense data rows" },
  { px: 15, label: "Panel titles / dialog headers" },
  { px: 18, label: "Section headers" },
  { px: 24, label: "Page titles" },
  { px: 36, label: "Primary KPI numeral" },
  { px: 56, label: "Hero display numeral" },
];

export default function StyleguidePage() {
  const [theme, setTheme] = useState<"dark" | "high-contrast">("dark");
  const [tier, setTier] = useState<"high" | "medium" | "low">("high");
  const [demoToggle, setDemoToggle] = useState(true);
  const [demoSlider, setDemoSlider] = useState(0.72);
  const [seg, setSeg] = useState("mpc");

  const applyTheme = (t: "dark" | "high-contrast") => {
    setTheme(t);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = t;
    }
  };

  const applyTier = (q: "high" | "medium" | "low") => {
    setTier(q);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.quality = q;
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden px-6 py-8">
      <ContourBackdrop className="fixed inset-0 h-full w-full" opacity={0.14} />

      <div className="relative z-10 mx-auto max-w-6xl space-y-8">
        <header className="fl-card flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <div className="flex items-center gap-2">
              <IconFlame size={20} className="text-[#f26a2e]" />
              <span className="ea-label">Ember Atlas Living Style Guide</span>
              <Badge tone="neutral">Hidden route: /styleguide</Badge>
            </div>
            <h1 className="mt-1 text-[24px] font-semibold tracking-tight text-[var(--ea-text)]">
              Design tokens, icons, surfaces and motion presets
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              ariaLabel="Theme preview"
              value={theme}
              onChange={applyTheme}
              options={[
                { value: "dark", label: "Dark" },
                { value: "high-contrast", label: "High contrast" },
              ]}
            />
            <SegmentedControl
              ariaLabel="Quality tier preview"
              value={tier}
              onChange={applyTier}
              options={[
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
            <Link
              href="/"
              className="rounded-[8px] border border-white/15 bg-white/5 px-3 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-white/10"
            >
              Back to Dashboard
            </Link>
          </div>
        </header>

        {/* Palette */}
        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold">Colour tokens (colour-blind safe primary contrast)</h2>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {SWATCHES.map((s) => (
              <div key={s.token} className="fl-card overflow-hidden p-0">
                <div className="h-14 w-full border-b border-white/10" style={{ backgroundColor: s.hex }} />
                <div className="p-2.5">
                  <div className="text-[12px] font-medium text-[var(--ea-text)]">{s.name}</div>
                  <div className="font-mono text-[11px] text-[var(--ea-text-muted)]">
                    {s.hex}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--ea-text-muted)] opacity-75">
                    {s.token}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Type scale */}
        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold">Type scale (11 / 12 / 13 / 15 / 18 / 24 / 36 / 56 px)</h2>
          <Card className="space-y-3">
            {TYPE_SCALE.map((t) => (
              <div key={t.px} className="flex flex-wrap items-baseline gap-4 border-b border-white/5 pb-2 last:border-b-0">
                <span className="w-16 font-mono text-[11px] text-[var(--ea-text-muted)] tnum">
                  {t.px} px
                </span>
                <span
                  className="tnum font-semibold tracking-tight text-[var(--ea-text)]"
                  style={{ fontSize: `${t.px}px`, lineHeight: 1.15 }}
                >
                  {t.px >= 36 ? "107 ha" : t.label}
                </span>
                <span className="text-[11px] text-[var(--ea-text-muted)]">{t.label}</span>
              </div>
            ))}
          </Card>
        </section>

        {/* Components */}
        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold">Core primitives and badges</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <Card className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Badge tone="neutral">neutral</Badge>
                <Badge tone="a">Strategy A</Badge>
                <Badge tone="b">Strategy B</Badge>
                <Badge tone="good">contained</Badge>
                <Badge tone="warn">caution</Badge>
                <Badge tone="bad">degraded</Badge>
                <Badge tone="purple">forecast</Badge>
                <Badge tone="real">
                  <IconDot size={9} />
                  REAL DATA
                </Badge>
                <SyntheticMark source="benchmark" variant="pill" />
                <SyntheticMark source="synthetic" variant="pill" />
              </div>
              <Legend
                items={[
                  { label: "Active fire", color: "#f26a2e", shape: "square" },
                  { label: "Suppressed", color: "#4ea1d9", shape: "hatch" },
                  { label: "Forecast", color: "#9b82f3", shape: "circle" },
                  { label: "Crew", color: "#38b8a6", shape: "diamond" },
                  { label: "Isochrone", color: "#e5a93c", shape: "line" },
                ]}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-magnetic="true"
                  className="rounded-[8px] bg-[#f26a2e] px-3.5 py-2 text-[13px] font-semibold text-[#080a0f]"
                >
                  Primary Ember Action
                </button>
                <button
                  type="button"
                  data-magnetic="true"
                  className="rounded-[8px] border border-white/15 bg-white/5 px-3 py-2 text-[13px] font-medium text-slate-100"
                >
                  Secondary Control
                </button>
              </div>
            </Card>

            <Card className="space-y-4">
              <Toggle
                label="Forecast burn probability"
                description="Ensemble overlay from 48-member rollout"
                checked={demoToggle}
                onChange={setDemoToggle}
                swatch="#9b82f3"
              />
              <Slider
                label="Layer opacity"
                value={demoSlider}
                min={0}
                max={1}
                step={0.05}
                onChange={setDemoSlider}
                format={(v) => `${Math.round(v * 100)}%`}
              />
              <SegmentedControl
                ariaLabel="Strategy preview"
                value={seg}
                onChange={setSeg}
                options={[
                  { value: "front", label: "Front", color: "#4ea1d9" },
                  { value: "mpc", label: "MPC", color: "#f26a2e" },
                  { value: "cf", label: "CF", color: "#9b82f3" },
                ]}
              />
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <KpiCard
              label="Sample burned area"
              value="--"
              unit="ha"
              accent="b"
              note="placeholder token view"
              delta={{ text: "format sample", direction: "down", semantic: "good" }}
            />
            <KpiCard
              label="Sample containment"
              value="--"
              unit="steps"
              accent="good"
              delta={{ text: "format sample", direction: "flat", semantic: "neutral" }}
            />
            <KpiCard
              label="Sample forecast CV"
              value="--"
              unit="ratio"
              accent="a"
              delta={{ text: "format sample", direction: "up", semantic: "bad" }}
            />
          </div>
        </section>

        {/* Motion tokens */}
        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold">Motion tokens and spring presets</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <Card className="space-y-1.5">
              <div className="ea-label">Durations</div>
              {Object.entries(DURATIONS).map(([k, v]) => (
                <div key={k} className="flex justify-between text-[12px]">
                  <span className="font-mono text-slate-300">{k}</span>
                  <span className="tnum font-mono text-[var(--ea-text-muted)]">{v} ms</span>
                </div>
              ))}
            </Card>
            <Card className="space-y-1.5">
              <div className="ea-label">Easings</div>
              {Object.entries(EASINGS).map(([k, v]) => (
                <div key={k} className="flex flex-col text-[11px]">
                  <span className="font-mono text-slate-300">{k}</span>
                  <span className="font-mono text-[var(--ea-text-muted)]">{v}</span>
                </div>
              ))}
            </Card>
            <Card className="space-y-1.5">
              <div className="ea-label">Springs</div>
              {Object.entries(SPRINGS).map(([k, v]) => (
                <div key={k} className="flex justify-between text-[12px]">
                  <span className="font-mono text-slate-300">{k}</span>
                  <span className="tnum font-mono text-[var(--ea-text-muted)]">
                    k={v.stiffness} d={v.damping} m={v.mass}
                  </span>
                </div>
              ))}
            </Card>
          </div>
        </section>

        {/* Icon gallery */}
        <section className="space-y-3">
          <h2 className="text-[18px] font-semibold">In-house icon set (20 px grid, 1.5 px stroke)</h2>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-8">
            {ICONS.map(([name, Comp]) => (
              <div key={name} className="fl-card-subtle flex flex-col items-center gap-1.5 p-3 text-slate-200">
                <Comp size={20} />
                <span className="text-[11px] text-[var(--ea-text-muted)]">{name}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
