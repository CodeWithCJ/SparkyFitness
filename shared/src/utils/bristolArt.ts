/**
 * The seven Bristol Stool Scale types as little characters, shared by the web
 * and the app: each is a list of paths painted in order in a 120 x 90 box.
 */
import type { BristolType } from './bowelTracking.ts';

export const BRISTOL_ART_VIEWBOX = '0 0 120 90';
/** Width over height of the box. */
export const BRISTOL_ART_ASPECT = 120 / 90;

const OUTLINE = '#4a2c12';
const BASE = '#8b5a2b';
const SHADE = '#6b421d';
const LIGHT = '#bd8d5f';
const WET = '#b08152';
const EYE = '#ffffff';
const PUPIL = '#1c1008';
const MOUTH = '#4a1f12';
const TONGUE = '#e2725b';
const CHEEK = '#d9775c';
const TEAR = '#7cc4ee';
const TEAR_LINE = '#3b8fc4';
const SPARK = '#eab308';

export interface BristolArtPath {
  d: string;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
}

const round = (value: number) => Math.round(value * 10) / 10;

/** A closed, smooth, slightly irregular oval. `wobble` 0 is a true oval. */
function blob(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  wobble: number,
  points: number,
  turn = 0
): string {
  const at = (index: number): [number, number] => {
    const angle = (index / points) * Math.PI * 2;
    // Two waves of different lengths, so no two sides look alike.
    const radius =
      1 +
      wobble *
        (Math.sin(index * 2.4 + turn) * 0.7 + Math.sin(index * 1.3 + turn * 2));
    return [
      cx + Math.cos(angle) * rx * radius,
      cy + Math.sin(angle) * ry * radius,
    ];
  };
  const middle = (a: [number, number], b: [number, number]) =>
    `${round((a[0] + b[0]) / 2)} ${round((a[1] + b[1]) / 2)}`;
  let d = `M${middle(at(0), at(1))}`;
  for (let index = 1; index <= points; index += 1) {
    const point = at(index % points);
    d += `Q${round(point[0])} ${round(point[1])} ${middle(point, at((index + 1) % points))}`;
  }
  return `${d}Z`;
}

const solid = (d: string, fill = BASE): BristolArtPath => ({
  d,
  fill,
  stroke: OUTLINE,
  strokeWidth: 1.8,
});

/** A lump with its own highlight, so it reads as round. */
const lump = (
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  wobble: number,
  turn: number
): BristolArtPath[] => [
  solid(blob(cx, cy, rx, ry, wobble, 9, turn)),
  {
    d: blob(cx - rx * 0.25, cy - ry * 0.3, rx * 0.4, ry * 0.3, 0.1, 7, turn),
    fill: LIGHT,
  },
];

/** Type 2: lumps run together into one sausage. */
const STACK: [number, number, number, number][] = [
  [58, 17, 19, 15],
  [66, 31, 22, 15],
  [55, 45, 23, 15],
  [62, 60, 21, 14],
];

/** A line with no fill: limbs, mouths, brows and cracks. */
const line = (
  d: string,
  strokeWidth = 2,
  stroke = OUTLINE
): BristolArtPath => ({
  d,
  fill: 'none',
  stroke,
  strokeWidth,
});

const oval = (cx: number, cy: number, rx: number, ry = rx) =>
  `M${round(cx - rx)} ${cy}a${rx} ${ry} 0 1 0 ${round(rx * 2)} 0a${rx} ${ry} 0 1 0 ${round(-rx * 2)} 0Z`;

/** Two open eyes centred on (x, y); `size` is the radius of one white. */
const eyes = (x: number, y: number, size: number): BristolArtPath[] =>
  [-1, 1].flatMap((side) => {
    const cx = round(x + side * size * 1.25);
    return [
      { d: oval(cx, y, size), fill: EYE, stroke: OUTLINE, strokeWidth: 1 },
      { d: oval(cx, round(y + size * 0.15), round(size * 0.55)), fill: PUPIL },
      {
        d: oval(
          round(cx + size * 0.2),
          round(y - size * 0.15),
          round(size * 0.18)
        ),
        fill: EYE,
      },
    ];
  });

/** Brows over `eyes`; a positive `slant` is cross, a negative one worried. */
const brows = (x: number, y: number, size: number, slant: number) =>
  [-1, 1].map((side) => {
    const outer = round(x + side * size * 2.2);
    const inner = round(x + side * size * 0.45);
    const top = y - size * 1.5;
    return line(
      `M${outer} ${round(top - slant)}L${inner} ${round(top + slant)}`,
      1.6
    );
  });

/** Legs from the underside of a body down to two feet. */
const legs = (x: number, top: number, spread: number): BristolArtPath[] =>
  [-1, 1].map((side) =>
    line(`M${x + side * spread} ${top}L${x + side * spread} 84h${side * 7}`, 3)
  );

export const BRISTOL_ART: Record<BristolType, BristolArtPath[]> = {
  // Cross little pebbles.
  1: (
    [
      [36, 24, 2],
      [82, 22, 4],
      [28, 60, 5],
      [61, 50, 1],
      [94, 58, 3],
    ] as const
  ).flatMap(([cx, cy, turn]) => [
    line(`M${cx - 5} ${cy + 10}v9h-4M${cx + 5} ${cy + 10}v9h4`, 2.4),
    ...lump(cx, cy, 15, 14, 0.05, turn),
    ...eyes(cx, cy, 3.6),
    ...brows(cx, cy, 3.6, 1),
    line(`M${cx - 4} ${cy + 8}q4 -3 8 0`, 1.6),
  ]),
  // A lumpy sausage, a little grumpy.
  2: [
    ...legs(60, 66, 11),
    line('M38 46l-14 8M82 46l14 8', 3),
    // Outlines first and fills over them, so the lumps join into one shape.
    ...STACK.map(([cx, cy, rx, ry], i) => ({
      d: blob(cx, cy, rx, ry, 0.05, 10, i),
      fill: OUTLINE,
      stroke: OUTLINE,
      strokeWidth: 3.6,
    })),
    ...STACK.map(([cx, cy, rx, ry], i) => ({
      d: blob(cx, cy, rx, ry, 0.05, 10, i),
      fill: BASE,
    })),
    { d: blob(49, 13, 7, 5, 0.1, 7, 1), fill: LIGHT },
    { d: blob(72, 52, 8, 5, 0.1, 7, 4), fill: SHADE },
    { d: blob(48, 63, 7, 4, 0.1, 7, 2), fill: SHADE },
    ...eyes(60, 33, 5.2),
    ...brows(60, 33, 5.2, 1.6),
    line('M52 48q8 -3 16 0', 2.2),
  ],
  // Upright, cracked and content.
  3: [
    ...legs(60, 68, 11),
    line('M36 46l-14 8M84 46l14 8', 3),
    solid(
      'M37 22C37 8 48 4 61 4C74 4 85 10 83 24C81 36 85 46 84 58C82 70 72 74 60 74C47 74 36 69 36 57C36 45 38 34 37 22Z'
    ),
    { d: blob(47, 20, 5, 10, 0.08, 9, 1), fill: LIGHT },
    line('M72 9l-4 8 6 6M83 41l-9 2-2 8M38 52l9 3 1 8M55 66l5 -4 6 5', 1.8),
    ...eyes(60, 32, 5.6),
    line('M50 46q10 9 20 0', 2.4),
  ],
  // The proud one: smooth, beaming, arms up.
  4: [
    ...legs(60, 70, 11),
    line('M36 40C20 42 14 32 18 20M84 40C100 42 106 32 102 20', 3.4),
    solid('M36 30C36 -4 84 -4 84 30L84 52C84 84 36 84 36 52Z'),
    { d: blob(47, 24, 5, 13, 0.03, 10, 1), fill: LIGHT },
    // Closed, happy eyes.
    line('M45 30q6 -8 12 0M63 30q6 -8 12 0', 2.6),
    {
      d: 'M46 42Q60 46 74 42Q71 58 60 58Q49 58 46 42Z',
      fill: MOUTH,
      stroke: OUTLINE,
      strokeWidth: 1.8,
    },
    { d: blob(60, 53, 6, 3.5, 0, 8), fill: TONGUE },
    { d: oval(42, 42, 4, 2.6), fill: CHEEK },
    { d: oval(78, 42, 4, 2.6), fill: CHEEK },
    line('M102 4v10M97 9h10M15 54v8M11 58h8', 2.4, SPARK),
  ],
  // Three soft blobs, a bit surprised.
  5: (
    [
      [35, 27, 23, 19, 2],
      [87, 29, 21, 18, 3],
      [61, 62, 25, 19, 5],
    ] as const
  ).flatMap(([cx, cy, rx, ry, turn]) => [
    ...lump(cx, cy, rx, ry, 0.05, turn),
    ...eyes(cx, cy - 2, 4.4),
    ...brows(cx, cy - 3, 4.4, -1.4),
    { d: oval(cx, cy + 9, 3, 3.8), fill: MOUTH },
  ]),
  // Mushy and worried.
  6: [
    ...legs(60, 68, 14),
    line('M24 46l-11 -10M96 46l11 -10', 3),
    solid(blob(60, 43, 40, 29, 0.14, 24, 2)),
    { d: blob(40, 27, 9, 6, 0.2, 9, 2), fill: LIGHT },
    { d: blob(80, 60, 11, 6, 0.2, 9, 5), fill: SHADE },
    ...eyes(60, 39, 6),
    ...brows(60, 39, 6, -3),
    line('M47 57q4 -5 8 0t9 0t9 0', 2.2),
    {
      d: 'M94 14c4 6 7 9 7 13a7 7 0 1 1 -14 0c0 -4 3 -7 7 -13Z',
      fill: TEAR,
      stroke: TEAR_LINE,
      strokeWidth: 1.2,
    },
    solid(blob(13, 72, 6, 5, 0.2, 7, 3)),
    solid(blob(108, 76, 5, 4, 0.2, 7, 5)),
  ],
  // A queasy puddle.
  7: [
    solid(blob(60, 58, 55, 24, 0.13, 17, 2), WET),
    { d: blob(60, 59, 42, 17, 0.14, 13, 5), fill: BASE },
    { d: blob(36, 49, 9, 3.5, 0.12, 9, 1), fill: LIGHT },
    ...eyes(60, 54, 6.4),
    ...brows(60, 54, 6.4, -3.2),
    line('M48 70q6 -6 12 0t12 0', 2.4),
    {
      d: 'M91 14c4 6 7 9 7 13a7 7 0 1 1 -14 0c0 -4 3 -7 7 -13Z',
      fill: TEAR,
      stroke: TEAR_LINE,
      strokeWidth: 1.2,
    },
    solid(blob(108, 24, 5, 5, 0.1, 7, 1), WET),
    solid(blob(13, 22, 4, 4, 0.1, 7, 2), WET),
  ],
};
