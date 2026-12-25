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
};

const settingsDir = path.join(__dirname, '../../../pages/Settings');
const sources = fs
  .readdirSync(settingsDir)
  .filter((file) => file.endsWith('.tsx'))
  .map((file) => fs.readFileSync(path.join(settingsDir, file), 'utf8'))
  .join('\n');
const page = fs.readFileSync(
  path.join(settingsDir, 'SettingsPage.tsx'),
  'utf8'
);

describe('web settings search index', () => {
  const index = buildSettingsSearchIndex(t, everything);

  it('only scrolls to elements the settings sections draw', () => {
    const missing = index
      .map((entry) => entry.anchor)
      .filter((anchor) => anchor !== undefined)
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
    expect(rankSettings(index, 'kg')[0]?.anchor).toBe('weight_unit');
  });

  it('points a field that is not drawn at the control that shows it', () => {
    const entries = buildSettingsSearchIndex(t, {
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
});
