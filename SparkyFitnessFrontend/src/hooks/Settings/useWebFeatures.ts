import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  hiddenFeatureCustomCategories,
  isFeatureEnabled,
  isFeatureExplicitlyOff,
  isFeatureExplicitlyOn,
  type FeatureKey,
} from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useCycleSettings, useSetCycleEnabledMutation } from '@/hooks/useCycle';
import { useFeatureChoicesQuery } from '@/hooks/Settings/useFeatureChoices';

const NO_HIDDEN_CATEGORIES: ReadonlySet<string> = new Set();

/**
 * Which optional features (#3487) show on this website, from the shared
 * registry. Every entry point to one (tab, + menu item, link) asks this
 * instead of reading where the switch is stored: the website's own
 * `feature_choices` (medications, lab results, immunizations, blood pressure,
 * oral care, symptoms, fasting, mindfulness, AI coaches), or for cycle its
 * account-wide switch in `cycle_settings.enabled`.
 *
 * While a value is loading or could not be read, or the server is older than
 * Features, `isEnabled` gives the feature's default (cycle off, as before
 * Features; AI coaches off; the others on), so a network error or an old
 * server never hides something that was showing. `isExplicitlyOff` is only
 * for a feature the person turned off: data shown outside the feature's own
 * pages (the reproductive Health categories, cycle hub symptoms, the symptoms
 * shown on Medications) hides only then, so nothing disappears for someone
 * who never chose, or while the answer loads.
 *
 * The switches are the owner's own website. `isShown` is for a feature's
 * entry points outside its own tab (a report pill, a chart layer, a picker):
 * they follow `isEnabled` for the owner, and someone acting for the owner
 * sees them as their permissions allow. For the same reason nothing is
 * explicitly off, and nothing is in `hiddenCustomCategories`, while acting on
 * behalf.
 *
 * Nothing is read while nobody is signed in: the chat button, which asks
 * whether coaches are on, is mounted on the sign-in pages too, and there the
 * server refuses both reads (the cycle one would also show its error). The
 * defaults apply, as while loading.
 */
export function useWebFeatures() {
  const { isActingOnBehalf, activeUserId } = useActiveUser();
  const signedIn = activeUserId !== null;
  const { data: cycleSettings } = useCycleSettings({ enabled: signedIn });
  const cycleEnabled = cycleSettings?.enabled;
  const { data: choicesResponse } = useFeatureChoicesQuery({
    enabled: signedIn,
  });
  const choices = choicesResponse?.feature_choices;
  const sources = useMemo(
    () => ({ choices, cycleEnabled }),
    [choices, cycleEnabled]
  );
  const isEnabled = useCallback(
    (key: FeatureKey) => isFeatureEnabled(key, 'web', sources),
    [sources]
  );
  const isShown = useCallback(
    (key: FeatureKey) => isActingOnBehalf || isEnabled(key),
    [isActingOnBehalf, isEnabled]
  );
  const isExplicitlyOff = useCallback(
    (key: FeatureKey) =>
      !isActingOnBehalf && isFeatureExplicitlyOff(key, 'web', sources),
    [isActingOnBehalf, sources]
  );
  // Never while acting on behalf: an empty state is for the owner to set up.
  const isExplicitlyOn = useCallback(
    (key: FeatureKey) =>
      !isActingOnBehalf && isFeatureExplicitlyOn(key, 'web', sources),
    [isActingOnBehalf, sources]
  );
  // Custom categories that belong to a feature turned off on purpose. Lists
  // of measurements leave them out (`withoutHiddenCategories` from shared);
  // Settings > Custom Categories keeps them.
  const hiddenCustomCategories = useMemo(
    () =>
      isActingOnBehalf
        ? NO_HIDDEN_CATEGORIES
        : hiddenFeatureCustomCategories('web', sources),
    [isActingOnBehalf, sources]
  );
  return {
    isEnabled,
    isShown,
    isExplicitlyOff,
    isExplicitlyOn,
    hiddenCustomCategories,
  };
}

/**
 * Whether the cycle switch can be used: only once the settings have loaded
 * (a guess would overwrite them), and never while acting for someone else
 * (cycle is the owner's own and the server keeps it from anyone else). A
 * later refetch that fails keeps what loaded, so it stays usable.
 */
export type CycleSwitchState =
  'ready' | 'loading' | 'loadFailed' | 'actingOnBehalf';

/**
 * The cycle tracking switch of Settings → Features, the only switch for cycle
 * in the website (Settings → Cycle & Pregnancy reads its state and points
 * there). The server also turns cycle on, not set up, when someone with no
 * cycle settings finishes the onboarding as Female (#3487 step 7). Turning it
 * on the first time opens the setup wizard on /cycle; after that, cycle comes
 * back as it was.
 */
export function useCycleSwitch() {
  const { isActingOnBehalf } = useActiveUser();
  const navigate = useNavigate();
  const query = useCycleSettings();
  const { mutate, isPending } = useSetCycleEnabledMutation();
  const settings = query.data;

  // `null` is a loaded answer: cycle was never set up.
  const state: CycleSwitchState = isActingOnBehalf
    ? 'actingOnBehalf'
    : settings !== undefined
      ? 'ready'
      : query.isError
        ? 'loadFailed'
        : 'loading';
  const on = isFeatureEnabled('cycle', 'web', {
    choices: undefined,
    cycleEnabled: settings?.enabled,
  });
  // On, but the setup wizard was never finished (or was reset).
  const needsSetup = state === 'ready' && on && !settings?.onboarded_at;

  const openSetup = useCallback(() => navigate('/cycle'), [navigate]);
  const setOn = useCallback(
    (next: boolean) => {
      if (state !== 'ready') return;
      mutate(next, {
        onSuccess: (saved, _next, started) => {
          if (next && !saved.onboarded_at && started?.isCurrent()) openSetup();
        },
      });
    },
    [state, mutate, openSetup]
  );
  const { refetch } = query;
  const reload = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    on,
    state,
    isPending,
    needsSetup,
    settings,
    setOn,
    openSetup,
    reload,
  };
}
