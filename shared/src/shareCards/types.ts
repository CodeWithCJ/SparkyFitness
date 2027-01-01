/**
 * Share cards (#1728): the picture and text a person makes from their own data.
 * Shared holds what both apps draw; words come from the caller.
 */
export const SHARE_CARD_SIZES = {
  story: { width: 1080, height: 1920 },
  post: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  wide: { width: 1200, height: 675 },
} as const;
export type ShareCardSize = keyof typeof SHARE_CARD_SIZES;

export const SHARE_CARD_BACKGROUNDS = [
  'dark',
  'light',
  'color',
  'gradient',
  'photo',
  'transparent',
] as const;
export type ShareCardBackground = (typeof SHARE_CARD_BACKGROUNDS)[number];

export type ShareCardKind =
  | 'progress'
  | 'strength'
  | 'cardio'
  | 'pr'
  | 'meal'
  | 'day'
  | 'week'
  | 'streak'
  | 'cycle'
  | 'photos'
  | 'year'
  | 'award';

export interface ShareStat {
  value: string;
  label: string;
}

/** What a card shows, already in the person's units and language. */
export interface ShareCardModel {
  title: string;
  subtitle?: string;
  hero?: { value: string; label?: string };
  stats?: ShareStat[];
  rows?: { label: string; value: string }[];
  /** A trend, oldest first; drawn without axes or numbers. */
  line?: number[];
  /** One bar per day, oldest first. */
  bars?: number[];
  /** Where a day sits in a cycle: a circle with the period days marked. */
  ring?: {
    length: number;
    /** Absent when the cycle day is not shared: no marker, no number. */
    today?: {
      day: number;
      /** The day written in the person's locale. */
      text: string;
      label: string;
    };
    periodDays?: number | null;
  };
  /** A dot for each day of a streak (capped when drawn). */
  dots?: number;
  route?: { lat: number; lon: number }[];
  /** Pictures side by side, as data URIs. */
  images?: { href: string; caption?: string }[];
  note?: string;
}

/**
 * A detail a person may show or hide. `private` details start off every time
 * and are never remembered.
 */
export interface ShareField<Id extends string = string> {
  id: Id;
  defaultOn: boolean;
  private?: boolean;
}

export const SHARE_CARD_FIELDS = {
  progress: [
    { id: 'percent', defaultOn: false },
    { id: 'trend', defaultOn: true },
    { id: 'streak', defaultOn: true },
    { id: 'weight', defaultOn: false, private: true },
    { id: 'medication', defaultOn: false, private: true },
    { id: 'dose', defaultOn: false, private: true },
  ],
  strength: [
    { id: 'sets', defaultOn: true },
    { id: 'volume', defaultOn: true },
    { id: 'records', defaultOn: true },
    { id: 'calories', defaultOn: false, private: true },
    { id: 'heartRate', defaultOn: false, private: true },
    { id: 'notes', defaultOn: false, private: true },
  ],
  cardio: [
    { id: 'route', defaultOn: true },
    { id: 'trimRoute', defaultOn: true },
    { id: 'pace', defaultOn: true },
    { id: 'elevation', defaultOn: true },
    { id: 'heartRate', defaultOn: false, private: true },
    { id: 'calories', defaultOn: false, private: true },
  ],
  pr: [
    { id: 'previous', defaultOn: true },
    { id: 'oneRepMax', defaultOn: true },
    { id: 'bodyWeightRatio', defaultOn: false, private: true },
  ],
  meal: [
    { id: 'calories', defaultOn: true },
    { id: 'macros', defaultOn: true },
    { id: 'items', defaultOn: true },
  ],
  day: [
    { id: 'macros', defaultOn: true },
    { id: 'steps', defaultOn: true },
    { id: 'exercise', defaultOn: true },
    { id: 'calories', defaultOn: false, private: true },
    { id: 'scores', defaultOn: false, private: true },
  ],
  week: [
    { id: 'chart', defaultOn: true },
    { id: 'workouts', defaultOn: true },
    { id: 'steps', defaultOn: true },
    { id: 'protein', defaultOn: true },
    { id: 'weightChange', defaultOn: false, private: true },
  ],
  streak: [
    { id: 'calendar', defaultOn: true },
    { id: 'best', defaultOn: true },
  ],
  // Reproductive health: everything starts off, every time.
  cycle: [
    { id: 'ring', defaultOn: false, private: true },
    { id: 'phase', defaultOn: false, private: true },
    { id: 'cycleLength', defaultOn: false, private: true },
    { id: 'periodLength', defaultOn: false, private: true },
    { id: 'cycleDay', defaultOn: false, private: true },
    { id: 'nextPeriod', defaultOn: false, private: true },
  ],
  photos: [
    { id: 'dates', defaultOn: true },
    { id: 'weightChange', defaultOn: false, private: true },
    { id: 'weights', defaultOn: false, private: true },
  ],
  year: [
    { id: 'volume', defaultOn: true },
    { id: 'distance', defaultOn: true },
    { id: 'topExercise', defaultOn: true },
    { id: 'steps', defaultOn: true },
  ],
  award: [
    { id: 'date', defaultOn: true },
    { id: 'level', defaultOn: true },
    { id: 'activeWeeks', defaultOn: true },
    { id: 'xp', defaultOn: false },
  ],
} as const satisfies Record<ShareCardKind, readonly ShareField[]>;

export type ShareFieldId<K extends ShareCardKind> =
  (typeof SHARE_CARD_FIELDS)[K][number]['id'];

/** Every switch of every card. */
export type AnyShareFieldId = {
  [K in ShareCardKind]: ShareFieldId<K>;
}[ShareCardKind];

export type ShareFieldChoices = Partial<Record<string, boolean>>;

/** The choices to start with: defaults, then what was remembered. */
export function initialShareChoices(
  kind: ShareCardKind,
  remembered: ShareFieldChoices = {}
): Record<string, boolean> {
  return Object.fromEntries(
    (SHARE_CARD_FIELDS[kind] as readonly ShareField[]).map((field) => [
      field.id,
      field.private
        ? field.defaultOn
        : (remembered[field.id] ?? field.defaultOn),
    ])
  );
}

/** The part of the choices that may be remembered on the device. */
export function rememberableShareChoices(
  kind: ShareCardKind,
  choices: ShareFieldChoices
): ShareFieldChoices {
  return Object.fromEntries(
    (SHARE_CARD_FIELDS[kind] as readonly ShareField[])
      .filter((field) => !field.private && choices[field.id] !== undefined)
      .map((field) => [field.id, choices[field.id]])
  );
}
