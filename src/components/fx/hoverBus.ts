/**
 * Tiny external pub/sub bus linking map highlights, legend hovers, decision cards,
 * table rows, and chart marks without triggering full React page re-renders.
 */

export type LegendHighlightKind =
  | null
  | "burning"
  | "burnt"
  | "suppressed"
  | "firebreak"
  | "settlement"
  | "base"
  | "forecast"
  | "risk";

export interface DecisionTargetHighlight {
  y: number;
  x: number;
  role: "chosen" | "alt";
}

export interface CrossHighlightState {
  legend: LegendHighlightKind;
  decisionTargets: DecisionTargetHighlight[];
  linkedId: string | null;
}

let state: CrossHighlightState = {
  legend: null,
  decisionTargets: [],
  linkedId: null,
};

const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

export const crossHighlightBus = {
  getState(): CrossHighlightState {
    return state;
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  setLegend(legend: LegendHighlightKind) {
    if (state.legend === legend) return;
    state = { ...state, legend };
    emit();
  },
  setDecisionTargets(decisionTargets: DecisionTargetHighlight[]) {
    state = { ...state, decisionTargets };
    emit();
  },
  clearDecisionTargets() {
    if (!state.decisionTargets.length) return;
    state = { ...state, decisionTargets: [] };
    emit();
  },
  setLinkedId(linkedId: string | null) {
    if (state.linkedId === linkedId) return;
    state = { ...state, linkedId };
    emit();
  },
};
