import fs from 'fs';
import path from 'path';
import type { TFunction } from 'i18next';
import { rankSettings } from '@workspace/shared';
import {
  buildSettingsSearchIndex,
  type SettingsSearchAvailability,
} from '@/pages/Settings/settingsSearchIndex';

const t = ((_key: string, fallback: string) =>
  fallback) as unknown as TFunction;

const everything: SettingsSearchAvailability = {
  isActingOnBehalf: false,
  oauthClients: true,
  cycle: true,
  fasting: true,
  guidedMode: true,
  customFasting: true,
  cycleReady: true,
  aiServices: true,
  coaches: true,
};

const settingsDir = path.join(__dirname, '../../../pages/Settings');
const srcDir = path.join(__dirname, '../../..');

/** The settings page and every component it draws, by following imports. */
function settingsFiles(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  const imports = fs
    .readFileSync(file, 'utf8')
    .matchAll(/from\s+'((?:@\/|\.)[^']+)'/g);
  for (const [, spec] of imports) {
    if (!spec || spec.includes('components/ui/')) continue;
    const base = spec.startsWith('@/')
      ? path.join(srcDir, spec.slice(2))
      : path.join(path.dirname(file), spec);
    const found = [`${base}.tsx`, path.join(base, 'index.tsx')].find((f) =>
      fs.existsSync(f)
    );
    if (found) settingsFiles(found, seen);
  }
  return seen;
}

const files = [...settingsFiles(path.join(settingsDir, 'SettingsPage.tsx'))];
const sources = files.map((file) => fs.readFileSync(file, 'utf8')).join('\n');

/** Files whose fields are filled in to add or import something, not settings. */
const FORMS =
  /(ServiceForm|AddExternalProviderForm|ProviderSpecificFields|EditProviderForm|GarminConnectSettings|DexcomRegionField|SyncRangeDialog|PasskeyReauthDialog|BulkImportDialog|DeleteMealTypeDialog|FamilyAccessManager|CustomNutrientsSettings|CustomCategoryManager|MealTypeManager|WaterContainerManager|WebhooksSettings|ApiSettings|CoachEditorDialog|ImportCSV|ImportFromCSV|ImportFit|CycleHistoryImport|HealthDataImportCSV|GoogleTakeoutImportDialog|UnitSelector|FoodSearch|CookedWeightSection)/;

/** Single fields search does not list, and why. */
const NOT_LISTED: Record<string, string> = {
  email_current_password: 'part of changing the email',
  current_password: 'part of Change Password',
  new_password: 'part of Change Password',
  confirm_password: 'part of Change Password',
  'totp-code': 'part of setting up MFA',
  'passkey-name': 'part of adding a passkey',
  'recovery-email': 'listed as Recovery codes',
  'recovery-wait': 'listed as Recovery codes',
  'child-fasting': 'part of adding a child, under Family Access',
  'child-coaches': 'part of adding a child, under Family Access',
  'request-parent': 'part of asking a parent, under Family Access',
  'confirm-password': 'part of the password prompt',
  'exercise-calorie-percentage': 'listed as Daily Calorie Goal Adjustment',
  'exercise-split-custom': 'listed as the macro split',
  'calorie-safety-floor-value': 'listed as Calorie safety floor',
  'target-eating-hours': 'listed as Target Fasting Hours',
  'include-bmr': 'listed',
  weight_trend_ema_alpha: 'listed as Weight trend smoothing',
  'breastfeeding-birth-date': 'listed as Breastfeeding calories',
  'breastfeeding-exclusive': 'listed as Breastfeeding calories',
  'breastfeeding-partial': 'listed as Breastfeeding calories',
  'breastfeeding-override': 'listed as Breastfeeding calories',
  'coach-pause-until': 'listed as Pause coaches',
  'coach-pause-reason': 'listed as Pause coaches',
};
const page = fs.readFileSync(
  path.join(settingsDir, 'SettingsPage.tsx'),
  'utf8'
);

describe('web settings search index', () => {
  const index = buildSettingsSearchIndex(t, everything);

  it('only scrolls to elements the settings sections draw', () => {
    const missing = index
      .flatMap((entry) => [entry.anchor, entry.fallback])
      .filter((anchor) => anchor !== undefined)
      // FeatureSettings builds these ids from the feature's key.
      .filter((anchor) => !anchor.startsWith('feature-'))
      .filter(
        (anchor) =>
          !sources.includes(`htmlFor="${anchor}"`) &&
          !sources.includes(`id="${anchor}"`)
      );
    expect(missing).toEqual([]);
  });

  it('only opens sections that have a tab', () => {
    const tabMap = page.slice(
      page.indexOf('SECTION_TO_TAB_MAP'),
      page.indexOf('SECTION_ALIASES')
    );
    const missing = [...new Set(index.map((entry) => entry.section))].filter(
      (section) =>
        !tabMap.includes(`'${section}':`) && !tabMap.includes(`${section}:`)
    );
    expect(missing).toEqual([]);
  });

  it('leaves out what is turned off or not available', () => {
    const ids = buildSettingsSearchIndex(t, {
      ...everything,
      isActingOnBehalf: true,
      oauthClients: false,
      cycle: false,
      fasting: false,
      guidedMode: false,
      customFasting: false,
    }).map((entry) => entry.id);
    expect(ids).not.toContain('coaches');
    expect(ids).not.toContain('oauth-clients');
    expect(ids).not.toContain('cycle-settings.cycle-mode');
    expect(ids).not.toContain('fasting-settings.default-protocol');
    // The section stays: it says the feature is turned off.
    expect(ids).toContain('fasting-settings');
  });

  it('finds a setting by another word for it', () => {
    expect(rankSettings(index, 'pounds')[0]?.anchor).toBe('weight_unit');
  });

  it('points a field that is not drawn at the control that shows it', () => {
    const entries = buildSettingsSearchIndex(t, {
      ...everything,
      isActingOnBehalf: false,
      oauthClients: false,
      cycle: true,
      fasting: true,
      guidedMode: false,
      customFasting: false,
    });
    const anchors = entries.map((entry) => entry.anchor);
    expect(anchors).not.toContain('guided-workout-voice');
    expect(anchors).not.toContain('target-fasting-hours');
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
  });

  it('leaves out cycle fields while acting for someone else', () => {
    const ids = buildSettingsSearchIndex(t, {
      ...everything,
      isActingOnBehalf: true,
      oauthClients: false,
      cycle: true,
      fasting: true,
      guidedMode: true,
      customFasting: true,
    }).map((entry) => entry.id);
    expect(ids).toContain('cycle-settings');
    expect(ids).not.toContain('cycle-settings.cycle-mode');
  });

  const anchorOf = (
    id: string,
    override: Partial<SettingsSearchAvailability> = {}
  ) =>
    buildSettingsSearchIndex(t, { ...everything, ...override }).find(
      (entry) => entry.id === id
    )?.anchor;

  it('always opens the calorie adjustment block for the adjustment', () => {
    const titles = buildSettingsSearchIndex(t, everything)
      .filter((entry) => entry.anchor === 'calorie-goal-adjustment')
      .map((entry) => entry.title);
    expect(titles).toEqual(['Daily Calorie Goal Adjustment']);
  });

  it('names the control that shows a field which may not be drawn', () => {
    const fallbackOf = (anchor: string) =>
      index.find((entry) => entry.anchor === anchor)?.fallback;
    expect(fallbackOf('activity-level')).toBe('calorie-goal-adjustment');
    expect(fallbackOf('tdee-allow-negative')).toBe('calorie-goal-adjustment');
    expect(fallbackOf('meal-duration-minutes')).toBe('auto-calculate-fasting');
  });

  it('leaves out cycle details until setup is finished', () => {
    const entries = buildSettingsSearchIndex(t, {
      ...everything,
      cycleReady: false,
    }).filter((entry) => entry.section === 'cycle-settings');
    expect(entries.map((entry) => entry.id)).toEqual(['cycle-settings']);
  });

  it('offers the AI selectors only when a service is turned on', () => {
    const id = 'ai-service.active-ai-provider-select';
    expect(anchorOf(id)).toBe('active-ai-provider-select');
    expect(anchorOf(id, { aiServices: false })).toBeUndefined();
  });

  it('lists the settings added for these controls', () => {
    const anchors = index.map((entry) => entry.anchor);
    for (const anchor of [
      'use-external-bmr',
      'auto-update-macros-with-weigh-in',
      'tdee-allow-negative',
      'variation-suggestions-enabled',
      'show-fertile-window',
      'settings-luteal',
      'calorie-threshold',
      'pre-end-alert-minutes',
      'meal-duration-minutes',
      'active-ai-provider-select',
      'active-vision-ai-provider-select',
    ]) {
      expect(anchors).toContain(anchor);
    }
  });

  it('lists every labelled setting on the page, or says why not', () => {
    const listed = new Set(
      index.flatMap((entry) => [entry.anchor, entry.fallback])
    );
    const unlisted = files
      .filter((file) => !FORMS.test(file))
      .flatMap((file) =>
        [...fs.readFileSync(file, 'utf8').matchAll(/htmlFor="([^"]+)"/g)].map(
          (match) => match[1] ?? ''
        )
      )
      .filter((id) => !listed.has(id) && !(id in NOT_LISTED));
    expect(unlisted).toEqual([]);
  });

  it('finds the coach settings, only while coaches are on', () => {
    expect(rankSettings(index, 'when coaches check in')[0]?.anchor).toBe(
      'coach-checkin-times'
    );
    const off = buildSettingsSearchIndex(t, {
      ...everything,
      coaches: false,
    }).filter((entry) => entry.section === 'coaches');
    expect(off.map((entry) => entry.id)).toEqual(['coaches']);
  });
});
