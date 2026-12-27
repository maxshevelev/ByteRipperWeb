import { useId } from "react";

/**
 * This edition's own signs: what the notice plate wears, and the buttons whose doing it reports.
 *
 * One drawing for both is what keeps the plate recognisably about the control that was clicked.
 *
 * One hand for the whole set: a grid of 48, a round line 3 wide, the ink inside a margin of 5, and
 * a pale tint over the part the sign is about.
 *
 * @upstream-differs drawn here from plain geometry. Upstream names the system's symbols, which are
 *   licensed for programs on Apple's platforms alone: a sign says the same thing as upstream's
 *   and is never drawn over it or measured from it.
 */
interface Part {
  readonly d: string;
  /** A line, unless the part is a solid shape or the pale tint under the lines. */
  readonly as?: "solid" | "tint";
}

interface Drawing {
  readonly parts: readonly Part[];
  /** The whole drawing turned about the grid's middle, in degrees. */
  readonly turned?: number;
  /** The drawing stood on its head. */
  readonly flipped?: boolean;
}

const GRID = 48;
const LINE = 3;
/** How much of the sign's colour the tint carries. */
const TINT = 0.28;

/** A file, and the way from its end back to its start. */
const ROUND_THE_FILE: readonly Part[] = [
  {
    d: "M9 6.5H20.5A4 4 0 0 1 24.5 10.5V37.5A4 4 0 0 1 20.5 41.5H9A4 4 0 0 1 5 37.5V10.5A4 4 0 0 1 9 6.5z",
    as: "tint",
  },
  {
    d: "M9 6.5H20.5A4 4 0 0 1 24.5 10.5V37.5A4 4 0 0 1 20.5 41.5H9A4 4 0 0 1 5 37.5V10.5A4 4 0 0 1 9 6.5z",
  },
  { d: "M11 14.5H18.5M11 21.5H16" },
  { d: "M31.5 35H37A6 6 0 0 0 43 29V20.5A6 6 0 0 0 37 14.5H31.5" },
  { d: "M36.5 9 31 14.5 36.5 20" },
];

const DRAWINGS = {
  /** A block of rubber in its sleeve, at the end of the line it has wiped. */
  eraser: {
    parts: [
      {
        d: "M20.2 12.5L26.6 6.1A4.5 4.5 0 0 1 32.9 6.1L39.3 12.5A4.5 4.5 0 0 1 39.3 18.8L32.9 25.2z",
        as: "tint",
      },
      {
        d: "M26.6 6.1A4.5 4.5 0 0 1 32.9 6.1L39.3 12.5A4.5 4.5 0 0 1 39.3 18.8L23 35.1A4.5 4.5 0 0 1 16.7 35.1L10.3 28.7A4.5 4.5 0 0 1 10.3 22.4z",
      },
      { d: "M20.2 12.5L32.9 25.2" },
      { d: "M7 42.5H41" },
    ],
  },
  /** A written sheet in front of the one it was made from. */
  copy: {
    parts: [
      {
        d: "M18 16H38A4 4 0 0 1 42 20V38A4 4 0 0 1 38 42H18A4 4 0 0 1 14 38V20A4 4 0 0 1 18 16z",
        as: "tint",
      },
      { d: "M18 16H38A4 4 0 0 1 42 20V38A4 4 0 0 1 38 42H18A4 4 0 0 1 14 38V20A4 4 0 0 1 18 16z" },
      { d: "M31 6H10A4 4 0 0 0 6 10V31" },
      { d: "M21 25H35M21 33H30" },
    ],
  },
  /** A camera seen from the front, its finder to one side. */
  camera: {
    parts: [
      { d: "M16 27A8 8 0 1 0 32 27A8 8 0 1 0 16 27z", as: "tint" },
      {
        d: "M10 14H14.5L17 9.5A3 3 0 0 1 19.6 8H28.4A3 3 0 0 1 31 9.5L33.5 14H38A4.5 4.5 0 0 1 42.5 18.5V35.5A4.5 4.5 0 0 1 38 40H10A4.5 4.5 0 0 1 5.5 35.5V18.5A4.5 4.5 0 0 1 10 14z",
      },
      { d: "M16 27A8 8 0 1 0 32 27A8 8 0 1 0 16 27z" },
    ],
  },
  /** A padlock with its keyhole, the shackle lifted out on one side. */
  unlocked: {
    parts: [
      {
        d: "M13 22H35A4.5 4.5 0 0 1 39.5 26.5V37.5A4.5 4.5 0 0 1 35 42H13A4.5 4.5 0 0 1 8.5 37.5V26.5A4.5 4.5 0 0 1 13 22z",
        as: "tint",
      },
      {
        d: "M13 22H35A4.5 4.5 0 0 1 39.5 26.5V37.5A4.5 4.5 0 0 1 35 42H13A4.5 4.5 0 0 1 8.5 37.5V26.5A4.5 4.5 0 0 1 13 22z",
      },
      { d: "M15.5 22V14.5A8.5 8.5 0 0 1 31.8 11" },
      { d: "M24 30V34" },
    ],
  },
  star: {
    parts: [
      {
        d: "M22.4 9.3Q24 6.1 25.6 9.3L29 16.2Q29.8 17.7 31.3 17.9L39 19Q42.5 19.6 40 22.1L34.5 27.5Q33.3 28.6 33.6 30.2L34.9 37.8Q35.5 41.4 32.3 39.7L25.4 36.1Q24 35.4 22.6 36.1L15.7 39.7Q12.5 41.4 13.1 37.8L14.4 30.2Q14.7 28.6 13.5 27.5L8 22.1Q5.5 19.6 9 19L16.7 17.9Q18.2 17.7 19 16.2z",
        as: "tint",
      },
      {
        d: "M22.4 9.3Q24 6.1 25.6 9.3L29 16.2Q29.8 17.7 31.3 17.9L39 19Q42.5 19.6 40 22.1L34.5 27.5Q33.3 28.6 33.6 30.2L34.9 37.8Q35.5 41.4 32.3 39.7L25.4 36.1Q24 35.4 22.6 36.1L15.7 39.7Q12.5 41.4 13.1 37.8L14.4 30.2Q14.7 28.6 13.5 27.5L8 22.1Q5.5 19.6 9 19L16.7 17.9Q18.2 17.7 19 16.2z",
      },
    ],
  },
  warning: {
    parts: [
      {
        d: "M20.5 8.5A4 4 0 0 1 27.5 8.5L42 34.5A4 4 0 0 1 38.5 40.5H9.5A4 4 0 0 1 6 34.5z",
        as: "tint",
      },
      { d: "M20.5 8.5A4 4 0 0 1 27.5 8.5L42 34.5A4 4 0 0 1 38.5 40.5H9.5A4 4 0 0 1 6 34.5z" },
      { d: "M24 18V27" },
      { d: "M21.9 33.5a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0-4.2 0z", as: "solid" },
    ],
  },
  /** A search that thinks: a spark in the glass. */
  smartSearch: {
    parts: [
      { d: "M6.5 21A14.5 14.5 0 1 0 35.5 21A14.5 14.5 0 1 0 6.5 21z", as: "tint" },
      { d: "M6.5 21A14.5 14.5 0 1 0 35.5 21A14.5 14.5 0 1 0 6.5 21z" },
      { d: "M31.5 31.5 41.5 41.5" },
      {
        d: "M21 12.5Q22.3 19.7 29.5 21Q22.3 22.3 21 29.5Q19.7 22.3 12.5 21Q19.7 19.7 21 12.5z",
        as: "solid",
      },
    ],
  },
  /** Two links and the bar that joins them. */
  link: {
    turned: -45,
    parts: [
      { d: "M20 15.5H12.5A8.5 8.5 0 0 0 12.5 32.5H20" },
      { d: "M28 15.5H35.5A8.5 8.5 0 0 1 35.5 32.5H28" },
      { d: "M17 24H31" },
    ],
  },
  /** The search passed the end and goes on from the start; the other way round, on its head. */
  wrapForward: { parts: ROUND_THE_FILE },
  wrapBackward: { parts: ROUND_THE_FILE, flipped: true },
} satisfies Record<string, Drawing>;

export type DrawnSymbolName = keyof typeof DRAWINGS;

/**
 * The sign `name` in the text's colour, `size` pixels square. The parts are a mask over one coat of
 * colour: the plate's grey is translucent, and parts painted one over another would be darker where
 * they meet.
 */
export function DrawnSymbol({
  name,
  size,
  className,
}: {
  readonly name: DrawnSymbolName;
  readonly size: number;
  readonly className?: string;
}) {
  const { parts, turned, flipped }: Drawing = DRAWINGS[name];
  const mask = useId();
  const turn = flipped
    ? `matrix(1 0 0 -1 0 ${GRID})`
    : turned && `rotate(${turned} ${GRID / 2} ${GRID / 2})`;
  return (
    <svg
      className={className}
      data-symbol={name}
      viewBox={`0 0 ${GRID} ${GRID}`}
      width={size}
      height={size}
      aria-hidden="true"
    >
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={GRID} height={GRID}>
        <g transform={turn || undefined} strokeLinecap="round" strokeLinejoin="round">
          {parts.map(({ d, as }) => (
            <path
              key={`${as} ${d}`}
              d={d}
              fill={as === undefined ? "none" : "#fff"}
              fillOpacity={as === "tint" ? TINT : undefined}
              stroke={as === undefined ? "#fff" : "none"}
              strokeWidth={LINE}
            />
          ))}
        </g>
      </mask>
      <rect width={GRID} height={GRID} fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  );
}
