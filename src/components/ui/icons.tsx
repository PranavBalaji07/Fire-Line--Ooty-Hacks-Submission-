/**
 * In-house Ember Atlas line-icon set.
 * Single 20x20 grid, 1.5px stroke, round caps/joins. Zero external dependencies, zero emojis.
 */
import React from "react";

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number;
}

function Svg({ size = 16, className = "", children, ...rest }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconFlame = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.4 2.8c1.7 2.2 4.6 4.4 4.6 8.1a5 5 0 1 1-10 0c0-1.9 1-3.4 2-4.6-.1 1.2.5 2 1.2 2.4.2-2.2.9-4.1 2.2-5.9Z" />
    <path d="M10 11.2c.8 1 1.7 2 1.7 3.1a1.7 1.7 0 0 1-3.4 0c0-1 .9-2 1.7-3.1Z" />
  </Svg>
);

export const IconEngine = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={6.5} />
    <circle cx={10} cy={10} r={2.2} />
  </Svg>
);

export const IconCrew = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3.2 16.8 10 10 16.8 3.2 10Z" />
    <circle cx={10} cy={10} r={1.8} />
  </Svg>
);

export const IconIdle = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={5.5} />
  </Svg>
);

export const IconMoving = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 10h9" />
    <path d="M10.5 6 15 10l-4.5 4" />
  </Svg>
);

export const IconSuppress = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3.5 14.5 9.8a4.5 4.5 0 1 1-9 0L10 3.5Z" />
  </Svg>
);

export const IconCooldown = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={6.5} />
    <path d="M10 6.5V10l2.8 1.6" />
  </Svg>
);

export const IconPlay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 4.5 15.5 10l-9 5.5Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconPause = (p: IconProps) => (
  <Svg {...p}>
    <rect x={5.5} y={4.5} width={3} height={11} rx={0.8} fill="currentColor" stroke="none" />
    <rect x={11.5} y={4.5} width={3} height={11} rx={0.8} fill="currentColor" stroke="none" />
  </Svg>
);

export const IconStepBack = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 5v10" />
    <path d="M14.5 5.5 7.5 10l7 4.5Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconStepForward = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 5v10" />
    <path d="M5.5 5.5 12.5 10l-7 4.5Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconPrev = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12.5 5 7.5 10l5 5" />
  </Svg>
);

export const IconNext = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7.5 5 12.5 10l-5 5" />
  </Svg>
);

export const IconReset = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1" />
    <path d="M4.5 4v3.2h3.2" />
  </Svg>
);

export const IconLayers = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3.5 17 7.5l-7 4-7-4 7-4Z" />
    <path d="M3 10.5l7 4 7-4" />
    <path d="M3 13.5l7 4 7-4" />
  </Svg>
);

export const IconWind = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3 7.5h9.5a2 2 0 1 0-1.9-2.6" />
    <path d="M3 10.5h12.5a1.8 1.8 0 1 1-1.7 2.4" />
    <path d="M3 13.5h6.5" />
  </Svg>
);

export const IconCompass = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={7} />
    <path d="M12.8 7.2 11 11l-3.8 1.8L9 9l3.8-1.8Z" />
  </Svg>
);

export const IconCrosshair = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={5} />
    <path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3" />
  </Svg>
);

export const IconMeasure = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 13.5 13.5 3.5l3 3-10 10-3-3Z" />
    <path d="M7.5 9.5l1.5 1.5M10 7l1.5 1.5M12.5 4.5l1.5 1.5" />
  </Svg>
);

export const IconZoomIn = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={9} cy={9} r={5.5} />
    <path d="M13 13l4 4M9 6.5v5M6.5 9h5" />
  </Svg>
);

export const IconZoomOut = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={9} cy={9} r={5.5} />
    <path d="M13 13l4 4M6.5 9h5" />
  </Svg>
);

export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={9} cy={9} r={5.5} />
    <path d="M13.2 13.2 17 17" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 10.5 8.2 14.2 15.8 6" />
  </Svg>
);

export const IconX = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" />
  </Svg>
);

export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3.2 17 16H3L10 3.2Z" />
    <path d="M10 8v4M10 14h.01" />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={7} />
    <path d="M10 9.2v4.3M10 6.8h.01" />
  </Svg>
);

export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3.5v9M6.5 9.2 10 12.7l3.5-3.5M4 16h12" />
  </Svg>
);

export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect x={7} y={7} width={9} height={9} rx={1.5} />
    <path d="M5 13H4.5A1.5 1.5 0 0 1 3 11.5v-7A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5V5" />
  </Svg>
);

export const IconPrint = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 7V3.5h8V7M6 13.5H4.5A1.5 1.5 0 0 1 3 12V8.5A1.5 1.5 0 0 1 4.5 7h11A1.5 1.5 0 0 1 17 8.5V12a1.5 1.5 0 0 1-1.5 1.5H14" />
    <rect x={6} y={11.5} width={8} height={5} rx={0.8} />
  </Svg>
);

export const IconCommand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.5 8A2 2 0 1 1 8.5 6v8a2 2 0 1 1-2-2h7a2 2 0 1 1-2 2V6a2 2 0 1 1 2 2h-7Z" />
  </Svg>
);

export const IconContrast = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={7} />
    <path d="M10 3a7 7 0 0 1 0 14V3Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconSpark = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 3v3M10 14v3M3 10h3M14 10h3M5.2 5.2l2 2M12.8 12.8l2 2M14.8 5.2l-2 2M7.2 12.8l-2 2" />
  </Svg>
);

export const IconChart = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 16.5h13M5.5 13.5V9M10 13.5V5M14.5 13.5v-3" />
  </Svg>
);

export const IconSliders = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 6h12M4 10h12M4 14h12" />
    <circle cx={7.5} cy={6} r={1.4} fill="currentColor" />
    <circle cx={12.5} cy={10} r={1.4} fill="currentColor" />
    <circle cx={9} cy={14} r={1.4} fill="currentColor" />
  </Svg>
);

export const IconLayout = (p: IconProps) => (
  <Svg {...p}>
    <rect x={3} y={3.5} width={14} height={13} rx={1.5} />
    <path d="M3 8.5h14M9.5 8.5v8" />
  </Svg>
);

export const IconPresenter = (p: IconProps) => (
  <Svg {...p}>
    <rect x={2.5} y={3.5} width={15} height={10} rx={1.5} />
    <path d="M10 13.5v3M7 16.5h6" />
  </Svg>
);

export const IconPin = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 17s5-4.4 5-8.5a5 5 0 1 0-10 0C5 12.6 10 17 10 17Z" />
    <circle cx={10} cy={8.5} r={1.6} />
  </Svg>
);

export const IconDot = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={3.5} fill="currentColor" stroke="none" />
  </Svg>
);

export const IconTriangle = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 4 16 15H4L10 4Z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconArrowRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 10h12M11.5 6 16 10l-4.5 4" />
  </Svg>
);

export const IconArrowUp = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 15.5V4.5M6 8.5 10 4.5l4 4" />
  </Svg>
);

export const IconArrowDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 4.5v11M6 11.5l4 4 4-4" />
  </Svg>
);

export const IconFlag = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 17V3.5M5 4h10l-2 3.2 2 3.3H5" />
  </Svg>
);

export const IconDatabase = (p: IconProps) => (
  <Svg {...p}>
    <ellipse cx={10} cy={5.5} rx={6} ry={2.2} />
    <path d="M4 5.5v9c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2v-9" />
    <path d="M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2" />
  </Svg>
);

export const IconCpu = (p: IconProps) => (
  <Svg {...p}>
    <rect x={6} y={6} width={8} height={8} rx={1.2} />
    <path d="M8.5 3v3M11.5 3v3M8.5 14v3M11.5 14v3M3 8.5h3M3 11.5h3M14 8.5h3M14 11.5h3" />
  </Svg>
);

export const IconGrip = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={7.5} cy={5.5} r={0.9} fill="currentColor" stroke="none" />
    <circle cx={12.5} cy={5.5} r={0.9} fill="currentColor" stroke="none" />
    <circle cx={7.5} cy={10} r={0.9} fill="currentColor" stroke="none" />
    <circle cx={12.5} cy={10} r={0.9} fill="currentColor" stroke="none" />
    <circle cx={7.5} cy={14.5} r={0.9} fill="currentColor" stroke="none" />
    <circle cx={12.5} cy={14.5} r={0.9} fill="currentColor" stroke="none" />
  </Svg>
);

export const IconActivity = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 10h3.2l2.1-5.2L11.5 15l2.3-5h3.7" />
  </Svg>
);

export const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 2.8 16 5.2v4.6c0 3.7-2.6 6.2-6 7.4-3.4-1.2-6-3.7-6-7.4V5.2l6-2.4Z" />
  </Svg>
);

export const IconClock = (p: IconProps) => (
  <Svg {...p}>
    <circle cx={10} cy={10} r={6.8} />
    <path d="M10 6v4.2l3 1.8" />
  </Svg>
);
