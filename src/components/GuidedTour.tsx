"use client";
import { useEffect } from "react";
import { Badge, IconX } from "./ui";

export interface TourStep {
  id: string;
  title: string;
  body: string;
  detail: string;
  badge: string;
}

export const TOUR_STEPS: ReadonlyArray<TourStep> = [
  {
    id: "dq",
    title: "1. Data quality & provenance",
    badge: "Method & data",
    body: "Start with honesty: verify the active data-source badge (SYNTHETIC DATA, ORGANISER BENCHMARK (synthetic), or REAL DATA), input SHA-256 hashes, before/after cleaning counts, and automated world-contract sanity checks.",
    detail: "Every metric on screen comes from the API or reports/. Synthetic dry-runs are stamped everywhere.",
  },
  {
    id: "risk",
    title: "2. Risk map & SHAP explanation",
    badge: "Method & data",
    body: "Inspect the calibrated LightGBM ignition-risk model (ROC-AUC, PR-AUC, Brier with 95% CIs), reliability curve, feature gain importance, and global SHAP summary plot.",
    detail: "On synthetic logistic labels, logistic regression legitimately beats LightGBM — flagged candidly here.",
  },
  {
    id: "spread",
    title: "3. Fire spreading downwind & uphill",
    badge: "Simulation",
    body: "Running the default scenario on a 64×64 grid (100 m cells, 10-min steps). Wind arrows and hillshade show directional spread; click any cell to inspect its exact multiplicative physics CA factors.",
    detail: "Use Space to play/pause, ←/→ to step, or hover the map for live elevation, slope, burn probability, and arrival contours.",
  },
  {
    id: "compare",
    title: "4. Baseline vs optimised & dispatch reasons",
    badge: "Simulation",
    body: "Strategies A (baseline) and B (optimised MPC) share identical seeds, ignitions, weather, and per-cell CRN dice. Check the live difference ribbon, swipe mode, and Decision intelligence cards below.",
    detail: "Switch B to Counterfactual (CRN) to inspect exact D0 → Da bars, travel cost, MB, and why the runner-up lost.",
  },
  {
    id: "results",
    title: "5. Wind shift adaptability & paired statistics",
    badge: "Results",
    body: "In Simulation you can shift wind mid-episode; here in Results inspect the forest plot, Holm-Bonferroni adjusted p-values, multi-terrain heatmap, and candid null-result callouts for ensemble and firebreaks.",
    detail: "Every chart exports to PNG and CSV client-side with a visible synthetic-data caption while data is synthetic.",
  },
];

interface Props {
  open: boolean;
  step: number;
  onStepChange: (next: number) => void;
  onClose: () => void;
}

export default function GuidedTour({ open, step, onStepChange, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
      if (typing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        if (step < TOUR_STEPS.length - 1) onStepChange(step + 1);
        else onClose();
      } else if (e.key === "ArrowLeft" && step > 0) {
        e.preventDefault();
        onStepChange(step - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step, onStepChange, onClose]);

  if (!open) return null;
  const cur = TOUR_STEPS[Math.max(0, Math.min(TOUR_STEPS.length - 1, step))];

  return (
    <div
      role="dialog"
      aria-label={`Guided tour step ${step + 1} of ${TOUR_STEPS.length}: ${cur.title}`}
      className="no-print fixed bottom-4 left-1/2 z-[55] w-[min(94vw,560px)] -translate-x-1/2 rounded-[14px] border border-orange-500/70 bg-slate-950/96 p-4 shadow-2xl backdrop-blur-md"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="b" className="font-bold">
            Tour {step + 1}/{TOUR_STEPS.length}
          </Badge>
          <Badge tone="neutral">{cur.badge}</Badge>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close guided tour"
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[12px] text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          Skip <IconX size={12} />
        </button>
      </div>

      {/* Progress dots */}
      <div className="mb-3 flex gap-1" aria-hidden="true">
        {TOUR_STEPS.map((s, i) => (
          <div
            key={s.id}
            className={`h-1 flex-1 rounded-full transition ${
              i <= step ? "bg-orange-500" : "bg-slate-700"
            }`}
          />
        ))}
      </div>

      <h3 className="text-[16px] font-bold text-slate-100">{cur.title}</h3>
      <p className="mt-1 text-[13px] leading-snug text-slate-200">{cur.body}</p>
      <p className="mt-1.5 text-[12px] text-slate-400">{cur.detail}</p>

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className="text-[11px] text-slate-400">Keys: Left / Right navigate · Esc exit</span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => onStepChange(step - 1)}
            className="rounded-[7px] border border-slate-600 bg-slate-800 px-3 py-1 text-[13px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={() => {
              if (step < TOUR_STEPS.length - 1) onStepChange(step + 1);
              else onClose();
            }}
            className="rounded-[7px] bg-orange-500 px-3.5 py-1 text-[13px] font-semibold text-slate-950 hover:bg-orange-400"
          >
            {step < TOUR_STEPS.length - 1 ? "Next →" : "Finish"}
          </button>
        </div>
      </div>
    </div>
  );
}
