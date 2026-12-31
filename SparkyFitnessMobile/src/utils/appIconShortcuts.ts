import {
  APP_ICON_SHORTCUT_IDS,
  APP_ICON_SHORTCUTS,
  DEFAULT_APP_ICON_SHORTCUTS,
  MAX_APP_ICON_SHORTCUTS,
  resolveAppIconShortcutLabel,
  type AppIconShortcutId,
  type AppIconShortcutLabelContext,
} from '../constants/appIconShortcuts';
import type { AndroidLauncherShortcutPayload } from '../services/backgroundWater';

const KNOWN_IDS = new Set<string>(APP_ICON_SHORTCUT_IDS);

export function isAppIconShortcutId(value: string): value is AppIconShortcutId {
  return KNOWN_IDS.has(value);
}

/**
 * Resolves the saved launcher shortcut list: `null` / `undefined` means the
 * user has never customized it and gets the shipped defaults; an explicit array
 * (including `[]`) is deduplicated, stripped of unknown ids, and capped at 4.
 */
export function resolveAppIconShortcuts(
  saved: readonly string[] | null | undefined
): AppIconShortcutId[] {
  if (saved == null) return [...DEFAULT_APP_ICON_SHORTCUTS];
  const seen = new Set<AppIconShortcutId>();
  const resolved: AppIconShortcutId[] = [];
  for (const id of saved) {
    if (!isAppIconShortcutId(id) || seen.has(id)) continue;
    seen.add(id);
    resolved.push(id);
    if (resolved.length >= MAX_APP_ICON_SHORTCUTS) break;
  }
  return resolved;
}

/** True when the effective shortcut list equals the shipped defaults in order. */
export function isDefaultAppIconShortcuts(
  saved: readonly string[] | null | undefined
): boolean {
  const current = resolveAppIconShortcuts(saved);
  return (
    current.length === DEFAULT_APP_ICON_SHORTCUTS.length &&
    current.every((id, index) => id === DEFAULT_APP_ICON_SHORTCUTS[index])
  );
}

/** Adds `id` to the end of the active list if room remains and it is absent. */
export function addAppIconShortcut(
  current: readonly AppIconShortcutId[],
  id: AppIconShortcutId
): AppIconShortcutId[] {
  if (current.includes(id) || current.length >= MAX_APP_ICON_SHORTCUTS) {
    return [...current];
  }
  return [...current, id];
}

/** Removes `id` from the active list while keeping the remaining order. */
export function removeAppIconShortcut(
  current: readonly AppIconShortcutId[],
  id: AppIconShortcutId
): AppIconShortcutId[] {
  return current.filter((item) => item !== id);
}

/**
 * Applies a reordered subset (or full list) back onto `current`, preserving any
 * entries not included in `nextOrder` in their original slots.
 */
export function reorderAppIconShortcuts(
  current: readonly AppIconShortcutId[],
  nextOrder: readonly AppIconShortcutId[]
): AppIconShortcutId[] {
  const nextSet = new Set(nextOrder);
  let cursor = 0;
  return current.map((id) =>
    nextSet.has(id) && cursor < nextOrder.length ? nextOrder[cursor++]! : id
  );
}

type ShortcutTranslator = (
  key: string,
  options: { defaultValue: string }
) => string;

/** Builds the native Android payload shared by dynamic registration and home-screen pinning. */
export function buildAndroidLauncherShortcutPayload(
  id: AppIconShortcutId,
  t: ShortcutTranslator,
  context?: AppIconShortcutLabelContext
): AndroidLauncherShortcutPayload {
  const def = APP_ICON_SHORTCUTS[id];
  return {
    id: def.id,
    title: resolveAppIconShortcutLabel(id, t, context),
    ...(def.longLabel ? { longLabel: def.longLabel(t) } : {}),
    icon: def.androidIcon,
    ...(def.runsInBackgroundOnAndroid ? { nativeBackgroundWater: true } : {}),
  };
}
