import { useCallback, useEffect, useState } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  SEASONAL_EFFECT_SECONDS,
  seasonForDay,
  type Season,
} from '@workspace/shared';
import { useToday } from '../../hooks/useDeviceClock';
import { useFeatureChoicesQuery } from '../../hooks/useFeatureChoices';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import { useProfile } from '../../hooks/useProfile';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { useSeasonalPreviewStore } from '../../stores/seasonalPreviewStore';
import { navigationRef } from '../ActiveWorkoutBar';
import { SeasonalGreeting } from './SeasonalGreeting';
import { SeasonalParticles } from './SeasonalParticles';
import { SeasonalFireworks } from './SeasonalFireworks';
import { YearInReviewAutoOpen } from './YearInReviewAutoOpen';

/** The tabs: Year in Review only opens itself from one of these. */
const HOME_ROUTES: ReadonlySet<string> = new Set([
  'Tabs',
  'Dashboard',
  'Diary',
  'Library',
  'Settings',
]);

/** Screens where nothing should move over what the person is doing. */
const QUIET_ROUTES: ReadonlySet<string> = new Set([
  'Onboarding',
  'CycleOnboarding',
  'ActiveWorkout',
  'RecordActivity',
  'CookMode',
  'ActionTagScan',
  'FoodScan',
  'FoodPhotoIntro',
  'FoodPhotoFlow',
  'ProgressPhotoCompare',
  'ProgressPhotoTimelapse',
]);

const currentRoute = () =>
  navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name : undefined;

function useCurrentRouteName(): string | undefined {
  const [name, setName] = useState(currentRoute);
  useEffect(() => {
    const read = () => setName(currentRoute());
    // The container may not be ready on the first render.
    const timer = setTimeout(read, 0);
    const unsubscribe = navigationRef.addListener('state', read);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
  return name;
}

function useIsAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setActive(state === 'active')
    );
    return () => subscription.remove();
  }, []);
  return active;
}

/**
 * Around Christmas and New Year: a splash on the first open of the day, then
 * snow or fireworks for a short while. Nothing on other days, signed out, or
 * with the Seasonal effects feature off.
 */
export default function SeasonalLayer() {
  const today = useToday();
  const preview = useSeasonalPreviewStore((s) => s.season);
  const run = useSeasonalPreviewStore((s) => s.run);
  const season = preview ?? seasonForDay(today);
  // Nothing is read on any other day.
  return season ? (
    <SeasonalDay
      key={preview ? run : today}
      day={today}
      season={season}
      preview={preview !== null}
    />
  ) : null;
}

function SeasonalDay({
  day,
  season,
  preview,
}: {
  day: string;
  season: Season;
  /** Plays the splash and ignores the feature switch. */
  preview: boolean;
}) {
  const { profile } = useProfile();
  const { isEnabled } = useMobileFeatures();
  // Wait for the choices, so someone who turned this off never sees a flash.
  const { isLoading } = useFeatureChoicesQuery();
  const route = useCurrentRouteName();
  const active = useIsAppActive();
  const reducedMotion = useReducedMotion();
  const isDark = useColorScheme() === 'dark';
  const userId = profile?.id;
  const shownDay = useAppPreferencesStore((s) =>
    userId ? s.seasonalGreetingShown[userId] : undefined
  );
  const setShown = useAppPreferencesStore((s) => s.setSeasonalGreetingShown);
  const [previewSeen, setPreviewSeen] = useState(false);
  const done = useCallback(() => {
    if (preview) setPreviewSeen(true);
    else if (userId) setShown(userId, day);
  }, [preview, userId, day, setShown]);
  const greeting = preview ? !previewSeen : shownDay !== day;
  // Lives here so that going back from it does not open it again.
  // By account, so switching accounts offers the other one theirs.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const onReviewOpened = useCallback(
    () => setOpenedFor(userId ?? null),
    [userId]
  );
  // The effect plays for a while once the splash is gone, so it never nags.
  const [over, setOver] = useState(false);
  const waiting = !userId || greeting;
  useEffect(() => {
    if (waiting) return;
    const timer = setTimeout(
      () => setOver(true),
      SEASONAL_EFFECT_SECONDS * 1000
    );
    return () => clearTimeout(timer);
  }, [waiting]);

  if (
    !userId ||
    (!preview && (isLoading || !isEnabled('seasonal'))) ||
    !route ||
    QUIET_ROUTES.has(route)
  ) {
    return null;
  }
  // The splash is navy in both themes.
  const onDark = isDark || greeting;
  const color =
    season === 'christmas'
      ? onDark
        ? '#ffffff'
        : '#3b9fe0'
      : onDark
        ? '#fcd34d'
        : '#e8a317';
  return (
    <>
      {greeting && <SeasonalGreeting onDone={done} />}
      {!greeting &&
        openedFor !== userId &&
        season === 'newYear' &&
        HOME_ROUTES.has(route) && (
          <YearInReviewAutoOpen
            userId={userId}
            day={day}
            preview={preview}
            onOpened={onReviewOpened}
          />
        )}
      {!reducedMotion && active && !over && (
        <>
          <SeasonalParticles season={season} color={color} />
          {season === 'newYear' && <SeasonalFireworks />}
        </>
      )}
    </>
  );
}
