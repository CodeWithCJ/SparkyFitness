import fs from 'node:fs';
import path from 'node:path';
import {
  APP_ICON_SHORTCUT_IDS,
  APP_ICON_SHORTCUTS,
  DEFAULT_APP_ICON_SHORTCUTS,
  MAX_APP_ICON_SHORTCUTS,
  resolveAppIconShortcutLabel,
} from '../../src/constants/appIconShortcuts';
import {
  addAppIconShortcut,
  buildAndroidLauncherShortcutPayload,
  isAppIconShortcutId,
  isDefaultAppIconShortcuts,
  removeAppIconShortcut,
  reorderAppIconShortcuts,
  resolveAppIconShortcuts,
} from '../../src/utils/appIconShortcuts';

const t = (_key: string, options: { defaultValue: string }) =>
  options.defaultValue;

describe('appIconShortcuts helpers', () => {
  it('returns the shipped defaults when saved is null or undefined', () => {
    expect(resolveAppIconShortcuts(null)).toEqual([
      ...DEFAULT_APP_ICON_SHORTCUTS,
    ]);
    expect(resolveAppIconShortcuts(undefined)).toEqual([
      ...DEFAULT_APP_ICON_SHORTCUTS,
    ]);
  });

  it('preserves an explicit empty selection', () => {
    expect(resolveAppIconShortcuts([])).toEqual([]);
  });

  it('deduplicates, strips unknown ids, and caps at MAX_APP_ICON_SHORTCUTS', () => {
    expect(
      resolveAppIconShortcuts([
        'brush-timer',
        'unknown-id',
        'brush-timer',
        'journal',
        'ask-sparky',
        'log-mood',
        'fasting',
      ])
    ).toEqual(['brush-timer', 'journal', 'ask-sparky', 'log-mood']);
    expect(MAX_APP_ICON_SHORTCUTS).toBe(4);
  });

  it('recognizes default vs customized selections', () => {
    expect(isDefaultAppIconShortcuts(null)).toBe(true);
    expect(isDefaultAppIconShortcuts([...DEFAULT_APP_ICON_SHORTCUTS])).toBe(
      true
    );
    expect(
      isDefaultAppIconShortcuts([
        'log-water',
        'scan-food',
        'search-food',
        'fasting',
      ])
    ).toBe(false);
    expect(isDefaultAppIconShortcuts([])).toBe(false);
  });

  it('validates shortcut ids', () => {
    expect(isAppIconShortcutId('brush-timer')).toBe(true);
    expect(isAppIconShortcutId('not-real')).toBe(false);
  });

  it('adds, removes, and reorders shortcuts cleanly', () => {
    const start = ['scan-food', 'search-food'] as const;
    expect(addAppIconShortcut(start, 'brush-timer')).toEqual([
      'scan-food',
      'search-food',
      'brush-timer',
    ]);
    // Ignores duplicates.
    expect(addAppIconShortcut(start, 'scan-food')).toEqual([
      'scan-food',
      'search-food',
    ]);
    // Refuses adding past the 4-shortcut limit.
    const full = ['scan-food', 'search-food', 'log-water', 'fasting'] as const;
    expect(addAppIconShortcut(full, 'ask-sparky')).toEqual([...full]);

    expect(removeAppIconShortcut(full, 'log-water')).toEqual([
      'scan-food',
      'search-food',
      'fasting',
    ]);

    expect(
      reorderAppIconShortcuts(full, [
        'fasting',
        'scan-food',
        'log-water',
        'search-food',
      ])
    ).toEqual(['fasting', 'scan-food', 'log-water', 'search-food']);
  });

  it('respects discreet mode and cycle mode for the wellness shortcut label', () => {
    expect(resolveAppIconShortcutLabel('wellness', t)).toBe('Wellness');
    expect(
      resolveAppIconShortcutLabel('wellness', t, {
        cycleDiscreet: true,
        cycleMode: 'pregnant',
      })
    ).toBe('Wellness');
    expect(
      resolveAppIconShortcutLabel('wellness', t, {
        cycleDiscreet: false,
        cycleMode: 'standard',
      })
    ).toBe('Log cycle');
    expect(
      resolveAppIconShortcutLabel('wellness', t, {
        cycleDiscreet: false,
        cycleMode: 'pregnant',
      })
    ).toBe('Log pregnancy');
  });

  it('builds the native Android payload with background flag only for log-water', () => {
    expect(buildAndroidLauncherShortcutPayload('log-water', t)).toEqual({
      id: 'log-water',
      title: 'Log water',
      longLabel: 'Log water without opening the app',
      icon: 'ic_shortcut_log_water',
      nativeBackgroundWater: true,
    });
    expect(buildAndroidLauncherShortcutPayload('brush-timer', t)).toEqual({
      id: 'brush-timer',
      title: 'Brush timer',
      icon: 'ic_shortcut_brush_timer',
    });
  });

  it('ships adaptive-icon Android drawables for every shortcut in the catalog', () => {
    const drawableDir = path.resolve(
      __dirname,
      '../../targets/android-background-water/res/drawable'
    );
    for (const id of APP_ICON_SHORTCUT_IDS) {
      const iconName = APP_ICON_SHORTCUTS[id].androidIcon;
      expect(fs.existsSync(path.join(drawableDir, `${iconName}.xml`))).toBe(
        true
      );
      expect(
        fs.existsSync(path.join(drawableDir, `${iconName}_foreground.xml`))
      ).toBe(true);
    }
  });
});
