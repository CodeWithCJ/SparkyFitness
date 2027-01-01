import fs from 'fs';
import path from 'path';
import { FEATURE_KEYS } from '@workspace/shared';
import type { TFunction } from 'i18next';
import {
  buildSettingsSearchIndex,
  type SettingsAvailability,
} from '../../src/settings/settingsSearchIndex';

const t = ((key: string) => key) as unknown as TFunction;

const everything: SettingsAvailability = {
  connected: true,
  hasServer: true,
  sessionAuth: true,
  isOn: () => true,
  coaches: true,
  nfc: true,
  watch: true,
  headphoneHeartRate: true,
  liquidGlass: true,
  canRotate: true,
  isIOS: true,
  alerts: true,
  medicationReminders: true,
  discreet: false,
  cycleReady: true,
  onDeviceScan: true,
  sessionAdjustments: true,
};

const screensDir = path.join(__dirname, '../../src/screens');
/** Sections a screen draws from `components/`, which hold targets too. */
const SECTIONS: Record<string, string[]> = {
  AiSettings: ['AiServicesSection'],
  CalorieSettings: ['WorkoutRefuelFields'],
  WorkoutSettings: ['GuidedWorkoutSettingsSection'],
  NotificationSettings: ['BedtimeReminderSettings'],
};
const screenSource = (route: string) =>
  [
    path.join(screensDir, `${route}Screen.tsx`),
    ...(SECTIONS[route] ?? []).map((name) =>
      path.join(screensDir, `../components/${name}.tsx`)
    ),
  ]
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');

/** The `<SettingsTarget id="…">` ids a screen draws. */
const targetIds = (source: string) =>
  [...source.matchAll(/<SettingsTarget\b[^>]*?\bid="([^"]+)"/g)].map(
    (match) => match[1]
  );

describe('settings search index', () => {
  const index = buildSettingsSearchIndex(t, everything);

  it('has a target on its screen for every entry that scrolls to one', () => {
    const missing = index
      .filter((e) => e.settingId && !e.settingId.startsWith('feature.'))
      .filter(
        (e) => !targetIds(screenSource(e.route)).includes(e.settingId ?? '')
      )
      .map((e) => `${e.route}: ${e.settingId}`);
    expect(missing).toEqual([]);
    expect(screenSource('FeatureSettings')).toContain('id={`feature.${key}`}');
  });

  it('has an entry for every target a screen draws', () => {
    const known = new Set(index.map((e) => `${e.route}: ${e.settingId}`));
    const unknown = fs
      .readdirSync(screensDir)
      .filter((file) => file.endsWith('SettingsScreen.tsx'))
      .flatMap((file) => {
        const route = file.replace('Screen.tsx', '');
        return targetIds(screenSource(route)).map((id) => `${route}: ${id}`);
      })
      .filter((target) => !known.has(target));
    expect(unknown).toEqual([]);
  });

  it('lists every feature switch', () => {
    const ids = index.map((e) => e.settingId);
    FEATURE_KEYS.forEach((key) => expect(ids).toContain(`feature.${key}`));
  });

  it('leaves out what is turned off or unavailable', () => {
    const ids = buildSettingsSearchIndex(t, {
      ...everything,
      connected: false,
      watch: false,
      nfc: false,
      isOn: () => false,
    }).map((e) => e.id);
    expect(ids).toContain('theme');
    for (const hidden of [
      'goals',
      'nfc',
      'watch',
      'fastingGoals',
      'glucoseUnit',
    ]) {
      expect(ids).not.toContain(hidden);
    }
  });

  it('leads to the switch that hides a reminder setting', () => {
    const off = buildSettingsSearchIndex(t, { ...everything, alerts: false });
    expect(off.find((e) => e.id === 'waterReminders')?.settingId).toBe(
      'allowNotifications'
    );
  });
});
