"use client";

export default function Sparkline({
  values,
  color = "#f97316",
  width = 72,
  height = 20,
  fill = false,
  label,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  fill?: boolean;
  label?: string;
}) {
  if (!values.length) return <span className="text-[11px] text-slate-500">–</span>;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const range = Math.max(1e-6, max - min);
  const stepX = values.length > 1 ? (width - 4) / (values.length - 1) : 0;

  const pts = values.map((v, i) => {
    const x = 2 + i * stepX;
    const y = height - 3 - ((v - min) / range) * (height - 6);
    return [x, y] as const;
  });
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const area = fill
    ? `2,${height - 2} ${line} ${last[0].toFixed(1)},${height - 2}`
    : "";

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="inline-block align-middle"
    >
      {fill && <polygon points={area} fill={color} fillOpacity={0.2} />}
      <polyline fill="none" stroke={color} strokeWidth={1.6} points={line} />
      <circle cx={last[0]} cy={last[1]} r={2} fill={color} />
    </svg>
  );
}
