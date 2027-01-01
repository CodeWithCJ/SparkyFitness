import {
  MANUAL_SYNC_PROVIDER_TYPES,
  sourceDisplayName,
  type FeatureKey,
  type ManualSyncProviderType,
} from '@workspace/shared';
import type { IconName } from '../components/Icon';

/**
 * Everything the + sheet can offer, in the order it shipped with: the four
 * cards, then the rows. Any item can sit in one of the four card slots
 * (`addMenuCards`) or in the rows below them. A saved order is reconciled
 * against this array (`resolveKeyOrder`), so an item added later shows up, at
 * the end, for users who already arranged theirs. Exercise opens its own
 * sub-menu wherever it sits.
 */
/** The sync items (#3621): Sync all, then one per syncable provider type. */
export type AddMenuSyncKey = 'syncAll' | `sync:${ManualSyncProviderType}`;

const SYNC_ITEM_KEYS: readonly AddMenuSyncKey[] = [
  'syncAll',
  ...MANUAL_SYNC_PROVIDER_TYPES.map((type): AddMenuSyncKey => `sync:${type}`),
];

export const ADD_MENU_ITEM_KEYS = [
  'food',
  'exercise',
  'measurements',
  'scanFood',
  'describeMeal',
  'checkIn',
  'progressPhotos',
  'wellness',
  'symptoms',
  'mood',
  'mindfulness',
  'oralCare',
  'bowel',
  'bloodPressure',
  'labResults',
  'copyFromYesterday',
  'askSparky',
  'syncHealth',
  'journal',
  'social',
  ...SYNC_ITEM_KEYS,
] as const;

export type AddMenuItemKey = (typeof ADD_MENU_ITEM_KEYS)[number];

/**
 * Items that start off: they show only after the person turns them on in
 * Quick Actions settings (a provider connected later starts off too).
 */
export const ADD_MENU_OPT_IN_ITEMS: readonly AddMenuItemKey[] = SYNC_ITEM_KEYS;

export function isAddMenuOptInItem(key: AddMenuItemKey): boolean {
  return ADD_MENU_OPT_IN_ITEMS.includes(key);
}

export function isAddMenuSyncKey(key: string): key is AddMenuSyncKey {
  return (SYNC_ITEM_KEYS as readonly string[]).includes(key);
}

/** The provider type a `sync:<type>` item syncs; null for Sync all. */
export function syncTypeOfKey(
  key: AddMenuItemKey
): ManualSyncProviderType | null {
  return key.startsWith('sync:')
    ? (key.slice('sync:'.length) as ManualSyncProviderType)
    : null;
}

/**
 * Items that belong to an optional feature (Settings → Features): the sheet
 * leaves them out while it is off, wherever they are arranged.
 */
export const ADD_MENU_ITEM_FEATURES: Partial<
  Record<AddMenuItemKey, FeatureKey>
> = {
  wellness: 'cycle',
  social: 'social',
  symptoms: 'symptoms',
  oralCare: 'oralCare',
  bowel: 'bowelTracking',
  mindfulness: 'mindfulness',
  bloodPressure: 'bloodPressure',
  labResults: 'labResults',
};

/** How many big cards the sheet has room for: two rows of two. */
export const ADD_MENU_CARD_COUNT = 4;

/** The cards the sheet shipped with. */
export const DEFAULT_ADD_MENU_CARDS: AddMenuItemKey[] = [
  'food',
  'exercise',
  'measurements',
  'scanFood',
];

type Translator = (
  key: string,
  options: { defaultValue: string; provider?: string }
) => string;

/**
 * A row's name as the sheet and its settings screen show it. Resolvers rather
 * than key strings because the i18n audit needs the literal key at the call
 * site; a total record so a row added without a name is a compile error.
 */
const syncLabel =
  (type: ManualSyncProviderType) =>
  (t: Translator): string =>
    t('addSheet.syncProvider', {
      defaultValue: 'Sync {{provider}}',
      provider: sourceDisplayName(type),
    });

/** Every sync item keyed as the menu keys it. */
function syncRecord<V>(
  all: V,
  perType: (type: ManualSyncProviderType) => V
): Record<AddMenuSyncKey, V> {
  return {
    syncAll: all,
    ...Object.fromEntries(
      MANUAL_SYNC_PROVIDER_TYPES.map((type) => [`sync:${type}`, perType(type)])
    ),
  } as Record<AddMenuSyncKey, V>;
}

export const ADD_MENU_ITEM_LABELS: Record<
  AddMenuItemKey,
  (t: Translator) => string
> = {
  ...syncRecord<(t: Translator) => string>(
    (t) => t('addSheet.syncAll', { defaultValue: 'Sync all' }),
    syncLabel
  ),
  food: (t) => t('addSheet.food', { defaultValue: 'Food' }),
  exercise: (t) => t('addSheet.exercise', { defaultValue: 'Exercise' }),
  measurements: (t) =>
    t('addSheet.measurements', { defaultValue: 'Measurements' }),
  scanFood: (t) => t('addSheet.scanFood', { defaultValue: 'Scan Food' }),
  describeMeal: (t) =>
    t('addSheet.describeMeal', { defaultValue: 'Describe Meal' }),
  checkIn: (t) => t('addSheet.checkIn', { defaultValue: 'Daily Check-In' }),
  progressPhotos: (t) =>
    t('addSheet.progressPhotos', { defaultValue: 'Progress Photos' }),
  journal: (t) => t('addSheet.journal', { defaultValue: 'Journal' }),
  social: (t) => t('addSheet.social', { defaultValue: 'Social' }),
  wellness: (t) => t('addSheet.wellness', { defaultValue: 'Wellness' }),
  symptoms: (t) =>
    t('addSheet.symptomsHealth', { defaultValue: 'Symptoms & Health' }),
  mood: (t) => t('addSheet.mood', { defaultValue: 'Mood' }),
  mindfulness: (t) =>
    t('addSheet.mindfulness', { defaultValue: 'Mindfulness' }),
  oralCare: (t) => t('addSheet.oralCare', { defaultValue: 'Oral care' }),
  bowel: (t) => t('addSheet.bowel', { defaultValue: 'Bowel movement' }),
  bloodPressure: (t) =>
    t('addSheet.bloodPressure', { defaultValue: 'Blood Pressure' }),
  labResults: (t) => t('addSheet.labResults', { defaultValue: 'Lab Results' }),
  copyFromYesterday: (t) =>
    t('addSheet.copyFromYesterday', { defaultValue: 'Copy from yesterday' }),
  askSparky: (t) => t('addSheet.askSparky', { defaultValue: 'Ask Sparky' }),
  syncHealth: (t) =>
    t('addSheet.syncHealthShort', { defaultValue: 'Sync Health' }),
};

/** A shorter name for the narrow card, where the row's name is long. */
export const ADD_MENU_CARD_LABELS: Partial<
  Record<AddMenuItemKey, (t: Translator) => string>
> = {
  ...Object.fromEntries(
    MANUAL_SYNC_PROVIDER_TYPES.map((type) => [
      `sync:${type}`,
      () => sourceDisplayName(type),
    ])
  ),
  measurements: (t) => t('addSheet.measureShort', { defaultValue: 'Measure' }),
  scanFood: (t) => t('addSheet.scanShort', { defaultValue: 'Scan' }),
  describeMeal: (t) =>
    t('addSheet.describeShort', { defaultValue: 'Describe' }),
};

/** Each item's icon, on a card and in a row. */
export const ADD_MENU_ITEM_ICONS: Record<AddMenuItemKey, IconName> = {
  ...syncRecord<IconName>('sync', () => 'sync'),
  food: 'food',
  exercise: 'exercise-weights',
  measurements: 'measurements',
  scanFood: 'scan',
  describeMeal: 'microphone',
  checkIn: 'check-in',
  progressPhotos: 'camera',
  journal: 'journal',
  social: 'people',
  wellness: 'wellness-filled',
  symptoms: 'symptoms',
  mood: 'mood',
  mindfulness: 'exercise-yoga',
  oralCare: 'oral-care',
  bowel: 'bowel',
  bloodPressure: 'blood-pressure',
  labResults: 'lab-results',
  copyFromYesterday: 'copy',
  askSparky: 'sparkles',
  syncHealth: 'sync',
};

type AddMenuItemTint =
  'accent' | 'green' | 'violet' | 'red' | 'amber' | 'sky' | 'pink';

/** The colour of the tile behind each item's icon. */
export const ADD_MENU_ITEM_TINTS: Record<AddMenuItemKey, AddMenuItemTint> = {
  ...syncRecord<AddMenuItemTint>('accent', () => 'accent'),
  food: 'accent',
  exercise: 'accent',
  measurements: 'accent',
  scanFood: 'accent',
  describeMeal: 'accent',
  checkIn: 'green',
  progressPhotos: 'violet',
  journal: 'amber',
  social: 'violet',
  wellness: 'pink',
  symptoms: 'red',
  mood: 'amber',
  mindfulness: 'sky',
  oralCare: 'sky',
  bowel: 'amber',
  bloodPressure: 'red',
  labResults: 'violet',
  copyFromYesterday: 'sky',
  askSparky: 'accent',
  syncHealth: 'accent',
};

/** How many pairs or buttons share a line. */
export const ADD_MENU_LINE_SIZE = 2;

export type AddMenuRowStyle = 'list' | 'compact' | 'action';

/** The order the sheet lays the styles out in, and settings lists them. */
export const ADD_MENU_ROW_STYLES: readonly AddMenuRowStyle[] = [
  'list',
  'compact',
  'action',
];

/**
 * How an item looks below the cards: `list` is a full-width row with a chevron,
 * `compact` shares a line with another compact item, and `action` is a button
 * at the foot of the sheet. Rows keep their arranged order within each style.
 */
export const ADD_MENU_ITEM_ROW_STYLES: Record<AddMenuItemKey, AddMenuRowStyle> =
  {
    ...syncRecord<AddMenuRowStyle>('action', () => 'action'),
    food: 'list',
    exercise: 'list',
    measurements: 'list',
    scanFood: 'list',
    describeMeal: 'list',
    checkIn: 'list',
    progressPhotos: 'list',
    journal: 'list',
    social: 'list',
    wellness: 'list',
    symptoms: 'list',
    mood: 'compact',
    mindfulness: 'compact',
    oralCare: 'list',
    bowel: 'list',
    bloodPressure: 'list',
    labResults: 'list',
    copyFromYesterday: 'list',
    askSparky: 'action',
    syncHealth: 'action',
  };
