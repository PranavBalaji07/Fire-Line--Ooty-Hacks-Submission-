/**
 * Shared hover-intent controller with injectable timers for deterministic unit tests.
 * - Highlight starts after 40 ms.
 * - Detailed pop-up opens after 280 ms of near-stillness (suppressed while moving > 1.5 px/ms).
 * - Moving between adjacent targets while open swaps immediately without close/reopen flicker.
 * - Leave uses a 120 ms grace period cancelled when entering the pop-up itself.
 * - Only one transient hover pop-up is open globally; one pinned pop-up may coexist.
 */

export const HOVER_TIMINGS = {
  highlightMs: 40,
  popupMs: 280,
  leaveGraceMs: 120,
  maxFastPxPerMs: 1.5,
} as const;

export interface HoverTimerAdapter {
  setTimeout: (fn: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  now: () => number;
}

const defaultTimers: HoverTimerAdapter = {
  setTimeout: (fn, ms) => (typeof window !== "undefined" ? window.setTimeout(fn, ms) : (setTimeout(fn, ms) as unknown as number)),
  clearTimeout: (id) => {
    if (typeof window !== "undefined") window.clearTimeout(id);
    else clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  },
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
};

export interface HoverState<T = string> {
  highlightKey: T | null;
  popupKey: T | null;
  pinnedKey: T | null;
}

type HoverListener<T> = (state: HoverState<T>) => void;

const globalClosers = new Set<() => void>();

export class HoverIntentController<T = string> {
  private timers: HoverTimerAdapter;
  private state: HoverState<T> = { highlightKey: null, popupKey: null, pinnedKey: null };
  private listeners = new Set<HoverListener<T>>();
  private highlightTimer: number | null = null;
  private popupTimer: number | null = null;
  private leaveTimer: number | null = null;
  private settleTimer: number | null = null;
  private pendingKey: T | null = null;
  private insidePopup = false;
  private lastX = 0;
  private lastY = 0;
  private lastTs = 0;
  private hasPointer = false;
  private isFast = false;
  private closerFn: () => void;

  constructor(timers: HoverTimerAdapter = defaultTimers) {
    this.timers = timers;
    this.closerFn = () => this.forceCloseHover();
  }

  getState(): HoverState<T> {
    return this.state;
  }

  subscribe(fn: HoverListener<T>): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.listeners.forEach((fn) => fn(this.state));
  }

  private clearTimer(which: "h" | "p" | "l" | "s") {
    if (which === "h" && this.highlightTimer !== null) {
      this.timers.clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    } else if (which === "p" && this.popupTimer !== null) {
      this.timers.clearTimeout(this.popupTimer);
      this.popupTimer = null;
    } else if (which === "l" && this.leaveTimer !== null) {
      this.timers.clearTimeout(this.leaveTimer);
      this.leaveTimer = null;
    } else if (which === "s" && this.settleTimer !== null) {
      this.timers.clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  private claimGlobal() {
    globalClosers.forEach((fn) => {
      if (fn !== this.closerFn) fn();
    });
    globalClosers.add(this.closerFn);
  }

  pointerMove(x: number, y: number, ts = this.timers.now()): boolean {
    if (this.hasPointer) {
      const dt = ts - this.lastTs;
      if (dt > 0) {
        const speed = Math.hypot(x - this.lastX, y - this.lastY) / dt;
        this.isFast = speed > HOVER_TIMINGS.maxFastPxPerMs;
      }
    }
    this.lastX = x;
    this.lastY = y;
    this.lastTs = ts;
    this.hasPointer = true;

    // Reset fast-pointer suppression automatically once pointer stops moving for 90 ms
    this.clearTimer("s");
    if (this.isFast) {
      this.settleTimer = this.timers.setTimeout(() => {
        this.settleTimer = null;
        this.isFast = false;
        if (this.pendingKey !== null && this.state.popupKey !== this.pendingKey && this.popupTimer === null) {
          this.schedulePopup(this.pendingKey);
        }
      }, 90);
    } else if (this.pendingKey !== null && this.state.popupKey !== this.pendingKey && this.popupTimer === null) {
      this.schedulePopup(this.pendingKey);
    }
    return this.isFast;
  }

  private schedulePopup(key: T) {
    this.clearTimer("p");
    this.popupTimer = this.timers.setTimeout(() => {
      this.popupTimer = null;
      if (this.pendingKey !== key) return;
      if (this.isFast) return;
      this.claimGlobal();
      this.state = { ...this.state, highlightKey: key, popupKey: key };
      this.emit();
    }, HOVER_TIMINGS.popupMs);
  }

  enter(key: T, opts?: { adjacent?: boolean; immediate?: boolean }) {
    this.clearTimer("l");
    this.pendingKey = key;

    // Immediate swap when moving across adjacent items while already open, or keyboard focus
    if (opts?.immediate || (this.state.popupKey !== null && opts?.adjacent !== false)) {
      this.clearTimer("h");
      this.clearTimer("p");
      this.claimGlobal();
      this.state = { ...this.state, highlightKey: key, popupKey: key };
      this.emit();
      return;
    }

    this.clearTimer("h");
    this.highlightTimer = this.timers.setTimeout(() => {
      this.highlightTimer = null;
      if (this.pendingKey === key && this.state.highlightKey !== key) {
        this.state = { ...this.state, highlightKey: key };
        this.emit();
      }
    }, HOVER_TIMINGS.highlightMs);

    if (!this.isFast) {
      this.schedulePopup(key);
    } else {
      // Drop any stale popupTimer from a previous key so settleTimer can schedule the current key
      this.clearTimer("p");
    }
  }

  leave() {
    this.clearTimer("h");
    this.clearTimer("p");
    this.pendingKey = null;
    this.clearTimer("l");
    this.leaveTimer = this.timers.setTimeout(() => {
      this.leaveTimer = null;
      if (this.insidePopup) return;
      if (this.state.highlightKey !== null || this.state.popupKey !== null) {
        this.state = { ...this.state, highlightKey: null, popupKey: null };
        globalClosers.delete(this.closerFn);
        this.emit();
      }
    }, HOVER_TIMINGS.leaveGraceMs);
  }

  enterPopup() {
    this.insidePopup = true;
    this.clearTimer("l");
  }

  leavePopup() {
    this.insidePopup = false;
    this.leave();
  }

  pin(key?: T) {
    const target = key ?? this.state.popupKey ?? this.state.highlightKey;
    if (target === null) return;
    this.clearTimer("l");
    this.state = { ...this.state, pinnedKey: target, popupKey: target, highlightKey: target };
    this.emit();
  }

  unpin() {
    if (this.state.pinnedKey === null) return;
    this.state = { ...this.state, pinnedKey: null };
    this.emit();
  }

  forceCloseHover() {
    this.clearTimer("h");
    this.clearTimer("p");
    this.clearTimer("l");
    this.clearTimer("s");
    this.pendingKey = null;
    this.insidePopup = false;
    if (this.state.highlightKey !== null || this.state.popupKey !== null) {
      this.state = { ...this.state, highlightKey: null, popupKey: null };
      globalClosers.delete(this.closerFn);
      this.emit();
    }
  }

  dispose() {
    this.forceCloseHover();
    this.listeners.clear();
    globalClosers.delete(this.closerFn);
  }
}
