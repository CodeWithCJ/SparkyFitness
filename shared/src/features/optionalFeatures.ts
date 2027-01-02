/**
 * Optional features (#3487): whole features a person can turn on or off in
 * Settings -> Features, separately for the website and for the mobile app.
 *
 * This registry is the only list of optional features. Defaults live here and
 * nowhere else: the server stores only the choices a person made explicitly
 * (`user_preferences.feature_choices`, one map per platform), so a missing key
 * means "the default", and a feature can ship off by default without a
 * migration. Add a key here together with its gates on web and mobile: each
 * app's Features screen lists every key, and a switch that hides nothing would
 * mislead.
 *
 * Turning a feature off in one app leaves the other alone. The finer per-place
 * settings (the web tabs, Customize layout, the mobile dashboard and + menu)
 * still apply while a feature is on, and are kept while it is off.
 *
 * The switch hides UI only. No route, importer, sync or MCP tool checks it,
 * with two exceptions: the mobile app's medication and brushing reminders,
 * fasting goal alerts and ongoing symptom episode nudges stop while
 * `medications`, `oralCare`, `fasting` or `symptoms` is off there and come
 * back when it is on. While the app cannot tell, reminders and nudges stay as
 * they were and a goal alert already set still follows its fast, but no new
 * one is set (see the repo-root AGENTS.md); and the AI coaches check-in job on
 * the server runs only for people who have turned `aiCoaches` on in at least
 * one app (`isFeatureEnabledAnywhere`).
 *
 * A feature that has shipped on one platform only lists that platform in
 * `platforms`; each app's Features screen then offers it only where it exists
 * (`isFeatureOffered`), so no switch is listed before there is anything behind
 * it.
 *
 * An entry point outside a feature's own pages (a report pill, a chart layer,
 * a picker, a chat chip) follows `isFeatureEnabled`, which gives the default
 * while the choices load or fail; the website also shows it to someone acting
 * for the owner. Records a person already has (`FEATURE_CUSTOM_CATEGORIES`,
 * cycle hub symptoms, and the symptoms shown in medication views: the
 * calendar dots and the medication report's side effects) hide only while the
 * feature is turned off on purpose (`isFeatureExplicitlyOff`), and never from
 * someone acting for the owner.
 *
 * Labels and descriptions live in each app's locale files, keyed by these ids.
 */
import { z } from 'zod';
import { GLP1_CHECKIN_CATEGORY_NAMES } from '../medications/glp1.ts';

/**
 * Where a choice applies. `web` is the website on any screen, a phone browser
 * included. `mobile` is the native app and what it drives (the watch pages,
 * widgets and reminders). Not the nutrient display `platform` values, where
 * "mobile" means a narrow web screen.
 */
export const FEATURE_PLATFORMS = ['web', 'mobile'] as const;
export type FeaturePlatform = (typeof FEATURE_PLATFORMS)[number];

export const FEATURE_GROUPS = [
  'health',
  'nutrition',
  'training',
  'wellbeing',
] as const;
export type FeatureGroup = (typeof FEATURE_GROUPS)[number];

/**
 * Where a feature's on/off value lives: `choices` is
 * `user_preferences.feature_choices`; `cycleSettings` is
 * `cycle_settings.enabled`, which cycle tracking already had, so the two can
 * never disagree. Cycle is off by default (no row), and the server creates the
 * row turned on, not set up, when someone with no row finishes the onboarding
 * as Female (#3487 step 7).
 */
export type FeatureStorage = 'choices' | 'cycleSettings';

interface FeatureDefinition {
  group: FeatureGroup;
  defaultEnabled: boolean;
  storage: FeatureStorage;
  /** The platforms that have the feature. Missing means all of them. */
  platforms?: readonly FeaturePlatform[];
}

export const OPTIONAL_FEATURES = {
  cycle: { group: 'health', defaultEnabled: false, storage: 'cycleSettings' },
  medications: { group: 'health', defaultEnabled: true, storage: 'choices' },
  labResults: { group: 'health', defaultEnabled: true, storage: 'choices' },
  immunizations: {
    group: 'health',
    defaultEnabled: true,
    storage: 'choices',
    platforms: ['web', 'mobile'],
  },
  bloodPressure: {
    group: 'health',
    defaultEnabled: true,
    storage: 'choices',
  },
  oralCare: { group: 'health', defaultEnabled: true, storage: 'choices' },
  bowelTracking: {
    group: 'health',
    defaultEnabled: true,
    storage: 'choices',
  },
  routines: { group: 'health', defaultEnabled: true, storage: 'choices' },
  symptoms: { group: 'health', defaultEnabled: true, storage: 'choices' },
  // Injuries and pain ratings. Hides UI only; it deletes nothing.
  injuries: { group: 'health', defaultEnabled: true, storage: 'choices' },
  fasting: { group: 'nutrition', defaultEnabled: true, storage: 'choices' },
  mindfulness: { group: 'wellbeing', defaultEnabled: true, storage: 'choices' },
  aiCoaches: {
    group: 'wellbeing',
    defaultEnabled: false,
    storage: 'choices',
    platforms: ['web', 'mobile'],
  },
  recipeBook: { group: 'nutrition', defaultEnabled: true, storage: 'choices' },
  // The app's Library tab becomes the recipe library (the rest of Library is
  // one tap away from it). Off by default; the app only for now.
  recipesTab: {
    group: 'nutrition',
    defaultEnabled: false,
    storage: 'choices',
    platforms: ['mobile'],
  },
  // Snow around Christmas, fireworks around New Year, a greeting, and the Year in
  // Review card on the home screen around them.
  seasonal: { group: 'wellbeing', defaultEnabled: true, storage: 'choices' },
  // Posts, follows and check-ins. The switch hides Social; it deletes nothing
  // (leaving Social, from the profile, does that).
  social: {
    group: 'wellbeing',
    defaultEnabled: true,
    storage: 'choices',
    platforms: ['web', 'mobile'],
  },
  // XP, levels, badges and the leaderboard. The switch hides them; scoring goes
  // on, so nothing is lost while it is off. Off on every platform also hides the
  // person from the leaderboard (the feature choices route does that).
  achievements: {
    group: 'wellbeing',
    defaultEnabled: true,
    storage: 'choices',
    platforms: ['web', 'mobile'],
  },
  // Rep counting by watch, camera and video (#2758). Beta, so off by default.
  repCounting: { group: 'training', defaultEnabled: false, storage: 'choices' },
  // Regional label, rejected or restricted in several countries: off by default.
  nutriScore: { group: 'nutrition', defaultEnabled: false, storage: 'choices' },
} as const satisfies Record<string, FeatureDefinition>;

export type FeatureKey = keyof typeof OPTIONAL_FEATURES;

/** The features switched through `feature_choices`, one choice per platform
 * (`PATCH /api/user-preferences/features` takes only these). */
export type ChoiceFeatureKey = {
  [K in FeatureKey]: (typeof OPTIONAL_FEATURES)[K]['storage'] extends 'choices'
    ? K
    : never;
}[FeatureKey];

export const FEATURE_KEYS = Object.keys(OPTIONAL_FEATURES) as FeatureKey[];

export function isFeatureKey(value: string): value is FeatureKey {
  return Object.hasOwn(OPTIONAL_FEATURES, value);
}

/** The registry entry with its fields widened, so code reading it does not
 * depend on which literal values the current entries happen to have. */
function featureDefinition(key: FeatureKey): FeatureDefinition {
  return OPTIONAL_FEATURES[key];
}

export function featureStorage(key: FeatureKey): FeatureStorage {
  return featureDefinition(key).storage;
}

/** Whether this platform has the feature at all (see `platforms`). Its
 * Features screen lists a switch only for these. */
export function isFeatureOffered(
  key: FeatureKey,
  platform: FeaturePlatform
): boolean {
  return featureDefinition(key).platforms?.includes(platform) ?? true;
}

/** Most keys one platform's choices may hold, per patch and stored. */
export const MAX_FEATURE_CHOICES = 64;

// Well-formed keys this build does not know are kept, so a newer app can store
// its choices on a server that predates them.
const featureChoiceKeySchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/);

// Registry features switched somewhere else (cycle: `cycle_settings.enabled`).
// The column's CHECK keeps them out, so the stored schema refuses them too.
const featuresStoredElsewhere = FEATURE_KEYS.filter(
  (key) => featureStorage(key) !== 'choices'
);

/** One platform's explicit choices: a missing key means the registry default. */
export const platformFeatureChoicesSchema = z
  .record(featureChoiceKeySchema, z.boolean())
  .refine(
    (choices) =>
      Object.keys(choices).length <= MAX_FEATURE_CHOICES &&
      !featuresStoredElsewhere.some((key) => Object.hasOwn(choices, key))
  );
export type PlatformFeatureChoices = z.infer<
  typeof platformFeatureChoicesSchema
>;

/** The stored choices, per platform. A missing platform has no choices yet. */
export const featureChoicesSchema = z.object({
  web: platformFeatureChoicesSchema.optional(),
  mobile: platformFeatureChoicesSchema.optional(),
});
export type FeatureChoices = z.infer<typeof featureChoicesSchema>;

/** A change to one platform: true or false sets a key, null resets it to its
 * default. Only the keys sent change. */
const platformFeatureChoicesPatchSchema = z
  .record(featureChoiceKeySchema, z.boolean().nullable())
  .refine((patch) => {
    const count = Object.keys(patch).length;
    return count >= 1 && count <= MAX_FEATURE_CHOICES;
  });

/** A change to one platform or both, e.g. `{ mobile: { medications: false } }`.
 * Any other key is refused, so a body without platforms (the first draft's
 * shape) is never read as one. */
export const featureChoicesPatchSchema = z
  .strictObject({
    web: platformFeatureChoicesPatchSchema.optional(),
    mobile: platformFeatureChoicesPatchSchema.optional(),
  })
  .refine((patch) => patch.web !== undefined || patch.mobile !== undefined);
export type FeatureChoicesPatch = z.infer<typeof featureChoicesPatchSchema>;

/** What the on/off values are read from. */
export interface FeatureSources {
  choices: FeatureChoices | null | undefined;
  /** `cycle_settings.enabled`; null or undefined when there is no row or it
   * cannot be read (cycle settings are owner-only, so always for someone acting
   * on the owner's behalf). */
  cycleEnabled: boolean | null | undefined;
}

/** Whether the feature shows in this app. */
export function isFeatureEnabled(
  key: FeatureKey,
  platform: FeaturePlatform,
  sources: FeatureSources
): boolean {
  const feature = featureDefinition(key);
  if (feature.storage === 'cycleSettings') {
    return sources.cycleEnabled === true;
  }
  return sources.choices?.[platform]?.[key] ?? feature.defaultEnabled;
}

/**
 * On in at least one app. For answers that are not about one app's screens,
 * such as server-side behaviour. Someone acting for the person is never
 * gated by the person's choices, so it is not for them either.
 */
export function isFeatureEnabledAnywhere(
  key: FeatureKey,
  sources: FeatureSources
): boolean {
  return FEATURE_PLATFORMS.some((platform) =>
    isFeatureEnabled(key, platform, sources)
  );
}

/**
 * Turned off by the person, not merely off by default. For cycle that is a
 * `cycle_settings` row with `enabled = false`; no row means cycle was never set
 * up. Things that existed before the switch (a reproductive category synced
 * from Health, a footnote) react to this, so nothing disappears for someone
 * who never chose anything.
 */
export function isFeatureExplicitlyOff(
  key: FeatureKey,
  platform: FeaturePlatform,
  sources: FeatureSources
): boolean {
  if (featureDefinition(key).storage === 'cycleSettings') {
    return sources.cycleEnabled === false;
  }
  return sources.choices?.[platform]?.[key] === false;
}

/**
 * Turned on by the person, not merely on by default. For an empty state that
 * helps set a feature up without showing it to people who never asked.
 */
export function isFeatureExplicitlyOn(
  key: FeatureKey,
  platform: FeaturePlatform,
  sources: FeatureSources
): boolean {
  if (featureDefinition(key).storage === 'cycleSettings') {
    return sources.cycleEnabled === true;
  }
  return sources.choices?.[platform]?.[key] === true;
}

/** Whether something of this feature shows: always when it has none. */
export function isShownByFeature(
  feature: FeatureKey | undefined,
  isEnabled: (key: FeatureKey) => boolean
): boolean {
  return feature === undefined || isEnabled(feature);
}

/** Keeps the items with no feature, and those whose feature is on. */
export function filterByFeature<T extends { feature?: FeatureKey }>(
  items: readonly T[],
  isEnabled: (key: FeatureKey) => boolean
): T[] {
  return items.filter((item) => isShownByFeature(item.feature, isEnabled));
}

/**
 * Custom measurement categories that belong to a feature. Cycle: the
 * reproductive data HealthKit and Health Connect sync stores as custom
 * measurements. Medications: the GLP-1 daily check-in answers. Consumers hide
 * them only when the feature is explicitly off.
 */
export const FEATURE_CUSTOM_CATEGORIES: Partial<
  Record<FeatureKey, readonly string[]>
> = {
  cycle: [
    'menstruation_flow',
    'menstruation_period',
    'ovulation_test',
    'cervical_mucus',
    'intermenstrual_bleeding',
  ],
  medications: Object.values(GLP1_CHECKIN_CATEGORY_NAMES),
};

/**
 * The custom category names to leave out of this app's measurement lists: those
 * of features the person turned off on purpose. Settings > Custom Categories
 * keeps listing them, and health sync keeps storing them.
 */
export function hiddenFeatureCustomCategories(
  platform: FeaturePlatform,
  sources: FeatureSources
): ReadonlySet<string> {
  return new Set(
    FEATURE_KEYS.filter((key) =>
      isFeatureExplicitlyOff(key, platform, sources)
    ).flatMap((key) => FEATURE_CUSTOM_CATEGORIES[key] ?? [])
  );
}

/** The categories to list, less the hidden ones. */
export function withoutHiddenCategories<T extends { name: string }>(
  categories: readonly T[],
  hidden: ReadonlySet<string>
): T[] {
  return hidden.size === 0
    ? [...categories]
    : categories.filter((category) => !hidden.has(category.name));
}
