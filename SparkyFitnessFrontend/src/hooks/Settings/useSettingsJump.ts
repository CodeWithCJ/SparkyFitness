import { useEffect } from 'react';
import { settingsSectionElementId } from './useOpenSettingsSections';

export interface SettingsJumpState {
  settingsJump?: { anchor: string | null; fallback?: string };
}

const FIRST_LOOK_MS = 250;
const RETRY_MS = 150;
const MAX_TRIES = 20;
const HIGHLIGHT_MS = 2000;
const HIGHLIGHT_CLASSES = ['ring-2', 'ring-primary', 'rounded-md'];

/** The element that shows the setting: its label's row, or the element itself. */
const findSetting = (anchor: string) =>
  document.querySelector(`label[for="${anchor}"]`)?.parentElement ??
  document.getElementById(anchor);

/**
 * Scrolls to the setting a search result named and highlights it for a moment.
 * The section opens first and may still be loading, so it looks a few times and
 * settles for the section when the setting is not there.
 */
export function useSettingsJump(
  section: string | null,
  state: SettingsJumpState | null,
  navigationKey: string
) {
  useEffect(() => {
    const jump = state?.settingsJump;
    if (!jump || !section) return;
    const { anchor, fallback } = jump;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    let highlighted: Element | null = null;

    const look = () => {
      tries += 1;
      // The fallback is the control that reveals a setting that is not drawn.
      const target = anchor
        ? (findSetting(anchor) ?? (fallback ? findSetting(fallback) : null))
        : null;
      if (target) {
        target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        target.classList.add(...HIGHLIGHT_CLASSES);
        highlighted = target;
        timer = setTimeout(
          () => target.classList.remove(...HIGHLIGHT_CLASSES),
          HIGHLIGHT_MS
        );
        return;
      }
      if (anchor && tries < MAX_TRIES) {
        timer = setTimeout(look, RETRY_MS);
        return;
      }
      document
        .getElementById(settingsSectionElementId(section))
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    };

    timer = setTimeout(look, FIRST_LOOK_MS);
    return () => {
      clearTimeout(timer);
      highlighted?.classList.remove(...HIGHLIGHT_CLASSES);
    };
  }, [section, state, navigationKey]);
}
