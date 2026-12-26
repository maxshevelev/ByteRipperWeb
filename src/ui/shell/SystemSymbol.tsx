import { useId } from "react";

/**
 * The system symbols upstream puts on the notice plate, and on the buttons whose doing it reports.
 *
 * One drawing for both is what keeps the plate recognisably about the control that was clicked.
 *
 * @upstream-differs drawn shapes, where upstream names the system's symbols, which a browser does
 *   not have. Each was laid over its symbol at 240 points and follows it to about a pixel there:
 *   its outline, the weight of its line, and the room the system leaves around it.
 */
interface Part {
  readonly d: string;
  /** The line's width; without one the part is a filled shape. */
  readonly line?: number;
  /** The line's ends are round, not cut. */
  readonly round?: boolean;
  /** The part is drawn turned half round about this point. */
  readonly turnedAbout?: readonly [number, number];
}

interface Drawing {
  readonly width: number;
  readonly height: number;
  readonly parts: readonly Part[];
}

/** The point size the drawings are in. */
const DRAWN_AT = 240;

const DRAWINGS = {
  eraser: {
    width: 289,
    height: 275,
    parts: [
      {
        d: "M157.6 34.9A17.5 17.5 0 0 1 182.4 34.9L245.6 98.1A17.5 17.5 0 0 1 245.6 122.9L132.6 235.9A27 27 0 0 1 94.4 235.9L44.6 186.1A27 27 0 0 1 44.6 147.9z",
        line: 19,
      },
      { d: "M63.25 129.25L151.25 217.25", line: 16.2 },
    ],
  },
  "doc.on.doc": {
    width: 300,
    height: 328,
    parts: [
      {
        d: "M39.5 107A23 23 0 0 1 62.5 84H114Q125.5 84 133.7 93.3L193.7 153.3Q203 162 203 173V279A23 23 0 0 1 180 302H62.5A23 23 0 0 1 39.5 279z",
        line: 18.5,
      },
      { d: "M114.5 84V161A14 14 0 0 0 128.5 175H203", line: 17.5 },
      {
        d: "M96.5 75V48.5A23 23 0 0 1 119.5 25.5H171Q183 25.5 191.5 34L251.5 94Q260 102.5 260 114.5V220A23 23 0 0 1 237 243H212",
        line: 18.5,
      },
      { d: "M184 25.5V93A14 14 0 0 0 198 107H260", line: 17.5 },
    ],
  },
  camera: {
    width: 348,
    height: 257,
    parts: [
      {
        d: "M63.5 54H107Q117.5 54 124.5 46L134.5 34.5Q142 26 153 26H194Q205 26 212.5 34.5L222.5 46Q229.5 54 240 54H284A24 24 0 0 1 308 78V207A24 24 0 0 1 284 231H63.5A24 24 0 0 1 39.5 207V78A24 24 0 0 1 63.5 54z",
        line: 18.5,
      },
      { d: "M118.2 140.5a55.3 55.3 0 1 0 110.6 0a55.3 55.3 0 1 0-110.6 0z", line: 17.5 },
      { d: "M247.8 92a14.7 14.7 0 1 0 29.4 0a14.7 14.7 0 1 0-29.4 0z" },
    ],
  },
  "lock.open": {
    width: 302,
    height: 263,
    parts: [
      {
        d: "M56 119H163.5A16.5 16.5 0 0 1 180 135.5V221.5A16.5 16.5 0 0 1 163.5 238H56A16.5 16.5 0 0 1 39.5 221.5V135.5A16.5 16.5 0 0 1 56 119z",
        line: 18.5,
      },
      {
        d: "M161.5 112V79C161.5 46 182 25 211.5 25S261.5 46 261.5 79V107",
        line: 18.5,
        round: true,
      },
    ],
  },
  "star.fill": {
    width: 308,
    height: 284,
    parts: [
      {
        d: "M117 103 141.5 28C146.5 13.5 160 13.5 165 28L189.5 103H268C284.5 103 288.5 117 276.5 125.5L212 172.5 236.5 247C241.5 262 230 271 217 262L153 215.5 89.5 262C76.5 271 65 262 70 247L94.5 172.5 30 125.5C18 117 22 103 38.5 103z",
      },
    ],
  },
  "exclamationmark.triangle": {
    width: 294,
    height: 256,
    parts: [
      {
        d: "M130 35.2A19.5 19.5 0 0 1 164 35.2L257.4 196.3A22.5 22.5 0 0 1 238 230H56A22.5 22.5 0 0 1 36.6 196.3z",
        line: 18.5,
      },
      { d: "M136.3 90A10.7 10.7 0 0 1 157.7 90L156 151A9 9 0 0 1 138 151z" },
      { d: "M134.5 186.5a12.5 12.5 0 1 0 25 0a12.5 12.5 0 1 0-25 0z" },
    ],
  },
  "wand.and.sparkles": {
    width: 297,
    height: 266,
    parts: [
      {
        d: "M84.3 93.7A13 13 0 0 1 102.7 75.3L252.2 226.8A13 13 0 0 1 233.8 245.2zM92.5 89.5A4.3 4.3 0 0 1 98.5 83.5L138 124 132 130z",
      },
      {
        d: "M193.5 20.0C196.5 44.0 205.0 52.5 229.0 55.5A3.5 3.5 0 0 1 229.0 62.5C205.0 65.5 196.5 74.0 193.5 98.0A3.5 3.5 0 0 1 186.5 98.0C183.5 74.0 175.0 65.5 151.0 62.5A3.5 3.5 0 0 1 151.0 55.5C175.0 52.5 183.5 44.0 186.5 20.0A3.5 3.5 0 0 1 193.5 20.0z",
      },
      {
        d: "M63.2 134.7C65.1 153.2 71.8 159.9 90.3 161.8A3.2 3.2 0 0 1 90.3 168.2C71.8 170.1 65.1 176.8 63.2 195.3A3.2 3.2 0 0 1 56.8 195.3C54.9 176.8 48.2 170.1 29.7 168.2A3.2 3.2 0 0 1 29.7 161.8C48.2 159.9 54.9 153.2 56.8 134.7A3.2 3.2 0 0 1 63.2 134.7z",
      },
      {
        d: "M101.8 191.3C102.3 202.4 106.6 206.7 117.7 207.2A2.8 2.8 0 0 1 117.7 212.8C106.6 213.3 102.3 217.6 101.8 228.7A2.8 2.8 0 0 1 96.2 228.7C95.7 217.6 91.4 213.3 80.3 212.8A2.8 2.8 0 0 1 80.3 207.2C91.4 206.7 95.7 202.4 96.2 191.3A2.8 2.8 0 0 1 101.8 191.3z",
      },
    ],
  },
  link: {
    width: 302,
    height: 297,
    parts: [
      {
        d: "M157.5 189.5A59.5 59.5 0 0 1 123 91L164.3 49.7A59.5 59.5 0 0 1 248.3 133.7L223.5 158.5",
        line: 20,
      },
      { d: "M165 181 150 197 150 185zM216.5 151.5 230.5 165.5 220 176z" },
      {
        d: "M157.5 189.5A59.5 59.5 0 0 1 123 91L164.3 49.7A59.5 59.5 0 0 1 248.3 133.7L223.5 158.5",
        line: 20,
        turnedAbout: [151, 148.5],
      },
      {
        d: "M165 181 150 197 150 185zM216.5 151.5 230.5 165.5 220 176z",
        turnedAbout: [151, 148.5],
      },
    ],
  },
  "arrow.trianglehead.topright.capsulepath.clockwise": {
    width: 233,
    height: 286,
    parts: [
      {
        d: "M179 94V88C179 50 153 26 116 26S53.5 50 53.5 88V198C53.5 236 79 260.5 116 260.5S179 236 179 198V174.7",
        line: 18.5,
        round: true,
      },
      {
        d: "M152 90H206C214 90 217 97.5 212.5 103.5L186 139C182 144.5 176 144.5 172 139L145.5 103.5C141 97.5 144 90 152 90z",
      },
    ],
  },
  "arrow.trianglehead.bottomleft.capsulepath.clockwise": {
    width: 233,
    height: 286,
    parts: [
      {
        d: "M179 94V88C179 50 153 26 116 26S53.5 50 53.5 88V198C53.5 236 79 260.5 116 260.5S179 236 179 198V174.7",
        line: 18.5,
        round: true,
        turnedAbout: [116.5, 143],
      },
      {
        d: "M152 90H206C214 90 217 97.5 212.5 103.5L186 139C182 144.5 176 144.5 172 139L145.5 103.5C141 97.5 144 90 152 90z",
        turnedAbout: [116.5, 143],
      },
    ],
  },
} satisfies Record<string, Drawing>;

export type SystemSymbolName = keyof typeof DRAWINGS;

/**
 * The symbol `name` in the text's colour, as large as the system draws it at `pointSize`. The parts
 * are a mask over one coat of colour: the plate's grey is translucent, and parts painted one over
 * another would be darker where they meet.
 */
export function SystemSymbol({
  name,
  pointSize,
  className,
}: {
  readonly name: SystemSymbolName;
  readonly pointSize: number;
  readonly className?: string;
}) {
  const { width, height, parts }: Drawing = DRAWINGS[name];
  const mask = useId();
  return (
    <svg
      className={className}
      data-symbol={name}
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: (width * pointSize) / DRAWN_AT, height: (height * pointSize) / DRAWN_AT }}
      aria-hidden="true"
    >
      <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
        {parts.map(({ d, line, round, turnedAbout }) => (
          <path
            key={d}
            d={d}
            transform={turnedAbout && `rotate(180 ${turnedAbout[0]} ${turnedAbout[1]})`}
            fill={line === undefined ? "#fff" : "none"}
            fillRule="evenodd"
            stroke={line === undefined ? "none" : "#fff"}
            strokeWidth={line}
            strokeLinecap={round ? "round" : "butt"}
            strokeLinejoin="round"
          />
        ))}
      </mask>
      <rect width={width} height={height} fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  );
}
