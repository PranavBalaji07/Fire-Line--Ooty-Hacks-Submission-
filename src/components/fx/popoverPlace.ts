/**
 * Collision-aware popover placement near all four viewport edges.
 * Pure arithmetic (zero DOM measurements or allocations), testable in Node.
 */

export type PopoverSide = "right" | "left" | "top" | "bottom";

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PopoverPlacement {
  x: number;
  y: number;
  side: PopoverSide;
  flipped: boolean;
  arrowOffset: number; // offset from left (top/bottom) or top (left/right) inside popover
}

export function computePopoverPlacement(
  anchor: RectLike,
  popSize: { width: number; height: number },
  viewport: { width: number; height: number },
  opts?: { preferred?: PopoverSide; offset?: number; margin?: number },
): PopoverPlacement {
  const offset = opts?.offset ?? 14;
  const margin = opts?.margin ?? 12;
  const preferred: PopoverSide = opts?.preferred ?? "right";

  const order: Record<PopoverSide, PopoverSide[]> = {
    right: ["right", "left", "bottom", "top"],
    left: ["left", "right", "bottom", "top"],
    top: ["top", "bottom", "right", "left"],
    bottom: ["bottom", "top", "right", "left"],
  };

  const aRight = anchor.left + anchor.width;
  const aBottom = anchor.top + anchor.height;
  const aMidX = anchor.left + anchor.width * 0.5;
  const aMidY = anchor.top + anchor.height * 0.5;

  const fits = (side: PopoverSide): boolean => {
    if (side === "right") return aRight + offset + popSize.width <= viewport.width - margin;
    if (side === "left") return anchor.left - offset - popSize.width >= margin;
    if (side === "bottom") return aBottom + offset + popSize.height <= viewport.height - margin;
    return anchor.top - offset - popSize.height >= margin;
  };

  const candidates = order[preferred];
  const chosen = candidates.find(fits) ?? preferred;
  const flipped = chosen !== preferred;

  let x = 0;
  let y = 0;
  let arrowOffset = 0;

  if (chosen === "right") {
    x = aRight + offset;
    y = aMidY - popSize.height * 0.5;
    y = Math.max(margin, Math.min(viewport.height - margin - popSize.height, y));
    x = Math.max(margin, Math.min(viewport.width - margin - popSize.width, x));
    arrowOffset = Math.max(12, Math.min(popSize.height - 12, aMidY - y));
  } else if (chosen === "left") {
    x = anchor.left - offset - popSize.width;
    y = aMidY - popSize.height * 0.5;
    y = Math.max(margin, Math.min(viewport.height - margin - popSize.height, y));
    x = Math.max(margin, Math.min(viewport.width - margin - popSize.width, x));
    arrowOffset = Math.max(12, Math.min(popSize.height - 12, aMidY - y));
  } else if (chosen === "bottom") {
    x = aMidX - popSize.width * 0.5;
    y = aBottom + offset;
    x = Math.max(margin, Math.min(viewport.width - margin - popSize.width, x));
    y = Math.max(margin, Math.min(viewport.height - margin - popSize.height, y));
    arrowOffset = Math.max(12, Math.min(popSize.width - 12, aMidX - x));
  } else {
    x = aMidX - popSize.width * 0.5;
    y = anchor.top - offset - popSize.height;
    x = Math.max(margin, Math.min(viewport.width - margin - popSize.width, x));
    y = Math.max(margin, Math.min(viewport.height - margin - popSize.height, y));
    arrowOffset = Math.max(12, Math.min(popSize.width - 12, aMidX - x));
  }

  return {
    x: Math.round(x),
    y: Math.round(y),
    side: chosen,
    flipped,
    arrowOffset: Math.round(arrowOffset),
  };
}
