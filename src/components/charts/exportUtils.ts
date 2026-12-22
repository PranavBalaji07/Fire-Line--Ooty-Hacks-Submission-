/**
 * Pure client-side CSV and PNG export helpers (no server, no external CDN).
 * Always stamps synthetic-data provenance when `source !== "real"`.
 */

function triggerDownload(url: string, filename: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function safeSlug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "fireline-export";
}

function escapeCsvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportCsv(
  title: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  source: "real" | "benchmark" | "synthetic" | string = "synthetic",
): void {
  const lines: string[] = [];
  if (source === "real") {
    lines.push(`# REAL DATA - Fireline export: ${title}`);
  } else if (source === "benchmark") {
    lines.push(`# ORGANISER BENCHMARK (synthetic) - Fireline export: ${title}`);
  } else {
    lines.push(`# SYNTHETIC DATA - Fireline export: ${title}`);
  }
  lines.push(headers.map(escapeCsvCell).join(","));
  for (const r of rows) {
    lines.push(r.map(escapeCsvCell).join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  triggerDownload(url, `${safeSlug(title)}.csv`);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSvgPng(
  svgEl: SVGSVGElement | null,
  title: string,
  source: "real" | "benchmark" | "synthetic" | string = "synthetic",
  subtitle?: string,
): void {
  if (!svgEl) return;
  const vb = svgEl.viewBox?.baseVal;
  const width = Math.max(480, Math.round(vb?.width || svgEl.clientWidth || 640));
  const height = Math.max(180, Math.round(vb?.height || svgEl.clientHeight || 300));
  const scale = 2;
  const padX = 24;
  const headerH = subtitle ? 56 : 38;
  const footerH = 30;
  const canvasW = width + padX * 2;
  const canvasH = height + headerH + footerH;

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  if (!clone.getAttribute("viewBox")) {
    clone.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }
  const xml = new XMLSerializer().serializeToString(clone);
  const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);

  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvasW * scale;
    canvas.height = canvasH * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      URL.revokeObjectURL(svgUrl);
      return;
    }
    ctx.scale(scale, scale);

    // Dark mission-control background
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.strokeStyle = "#263248";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, canvasW - 1, canvasH - 1);

    // Title & subtitle
    ctx.fillStyle = "#f1f5f9";
    ctx.font = "700 15px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(title, padX, 24);
    if (subtitle) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "400 11px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText(subtitle, padX, 42);
    }

    // Draw chart SVG
    ctx.drawImage(img, padX, headerH, width, height);

    // Watermark badge if non-real
    const isReal = source === "real";
    const isBenchmark = source === "benchmark";
    if (!isReal) {
      ctx.save();
      ctx.fillStyle = isBenchmark ? "rgba(78, 161, 217, 0.16)" : "rgba(245, 158, 11, 0.16)";
      ctx.strokeStyle = isBenchmark ? "rgba(78, 161, 217, 0.70)" : "rgba(251, 191, 36, 0.65)";
      ctx.lineWidth = 1;
      const badgeText = isBenchmark ? "BENCHMARK (synthetic)" : "SYNTHETIC DATA";
      const badgeW = isBenchmark ? 168 : 128;
      ctx.beginPath();
      ctx.roundRect(canvasW - padX - badgeW, 10, badgeW, 20, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isBenchmark ? "#bfe4fc" : "#fde68a";
      ctx.font = "700 10px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(badgeText, canvasW - padX - badgeW / 2, 23.5);
      ctx.restore();
    }

    // Footer caption
    ctx.fillStyle = isReal ? "#5eead4" : isBenchmark ? "#7cc4f0" : "#fbbf24";
    ctx.font = "500 10px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(
      isReal
        ? "FIRELINE · REAL DATA export"
        : isBenchmark
          ? "FIRELINE · ORGANISER BENCHMARK (synthetic) export"
          : "FIRELINE · SYNTHETIC DATA - illustrative dry-run output",
      padX,
      canvasH - 12,
    );

    URL.revokeObjectURL(svgUrl);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const pngUrl = URL.createObjectURL(blob);
      triggerDownload(pngUrl, `${safeSlug(title)}.png`);
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
    }, "image/png");
  };
  img.onerror = () => {
    URL.revokeObjectURL(svgUrl);
  };
  img.src = svgUrl;
}
