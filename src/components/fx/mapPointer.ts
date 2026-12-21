/**
 * Pure pointer-to-cell mapping utilities supporting DPR scaling, zoom, and pan.
 * Note: getBoundingClientRect() gives CSS pixels regardless of backing-store DPR,
 * so explicit backing-store DPR conversion is provided for canvas-pixel callers too.
 */

export interface MapPointerCoord {
  lx: number;
  ly: number;
  px: number;
  py: number;
  cx: number;
  cy: number;
  cell: number;
  inBounds: boolean;
}

export function clientToCell(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  zoom = 1,
  panX = 0,
  panY = 0,
  gridSize = 64,
): MapPointerCoord {
  const safeW = Math.max(1, rect.width);
  const safeH = Math.max(1, rect.height);
  const safeZ = Math.max(0.1, zoom);
  const lx = clientX - rect.left;
  const ly = clientY - rect.top;
  const worldX = (lx - panX) / safeZ;
  const worldY = (ly - panY) / safeZ;
  const px = (worldX / safeW) * gridSize;
  const py = (worldY / safeH) * gridSize;
  const inBounds = px >= 0 && py >= 0 && px < gridSize && py < gridSize;
  const cx = Math.max(0, Math.min(gridSize - 1, Math.floor(px)));
  const cy = Math.max(0, Math.min(gridSize - 1, Math.floor(py)));
  return { lx, ly, px, py, cx, cy, cell: cy * gridSize + cx, inBounds };
}

/** Convert backing-store canvas pixels (e.g. DPR 1 / 1.5 / 2) to CSS pixels, then cell. */
export function backingPxToCell(
  backingX: number,
  backingY: number,
  dpr: number,
  rect: { left: number; top: number; width: number; height: number },
  zoom = 1,
  panX = 0,
  panY = 0,
  gridSize = 64,
): MapPointerCoord {
  const safeDpr = Math.max(0.5, dpr);
  return clientToCell(
    rect.left + backingX / safeDpr,
    rect.top + backingY / safeDpr,
    rect,
    zoom,
    panX,
    panY,
    gridSize,
  );
}

/** Map a grid cell back to its screen-space bounding rect for portal pop-ups & connectors. */
export function cellToScreenRect(
  cy: number,
  cx: number,
  rect: { left: number; top: number; width: number; height: number },
  zoom = 1,
  panX = 0,
  panY = 0,
  gridSize = 64,
): { left: number; top: number; width: number; height: number } {
  const cellCss = (rect.width / gridSize) * zoom;
  const cellCssH = (rect.height / gridSize) * zoom;
  return {
    left: rect.left + panX + cx * cellCss,
    top: rect.top + panY + cy * cellCssH,
    width: cellCss,
    height: cellCssH,
  };
}

/** Approximate WGS84 latitude/longitude from world metadata bbox [west, south, east, north]. */
export function cellToLatLon(
  cy: number,
  cx: number,
  bbox?: [number, number, number, number] | null,
  gridSize = 64,
): { lat: number; lon: number } | null {
  if (!bbox || bbox.length !== 4) return null;
  const [west, south, east, north] = bbox;
  if (![west, south, east, north].every(Number.isFinite)) return null;
  const lon = west + ((cx + 0.5) / gridSize) * (east - west);
  const lat = north - ((cy + 0.5) / gridSize) * (north - south);
  return { lat, lon };
}
