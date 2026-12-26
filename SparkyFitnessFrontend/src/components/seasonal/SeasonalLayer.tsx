import { useCallback, useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { SEASONAL_EFFECT_SECONDS, seasonForDay } from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useFeatureChoicesQuery } from '@/hooks/Settings/useFeatureChoices';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { usePrefersReducedMotion } from '@/hooks/usePrefersReducedMotion';
import { useUserToday } from '@/hooks/useUserToday';
import { readSeasonPreview } from '@/utils/seasonPreview';
import { markGreetingShown, wasGreetingShown } from '@/utils/seasonalStorage';
import { SeasonalGreeting } from './SeasonalGreeting';
import { SeasonalFireworks } from './SeasonalFireworks';
import { SeasonalParticles } from './SeasonalParticles';
import { YearInReviewAutoOpen } from './YearInReviewAutoOpen';

/** Pages where nothing should move over what the person is doing. */
const QUIET_PATHS = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/invite',
  '/verify-email',
  '/oauth',
  '/oidc-callback',
  '/error',
  '/workout-playback',
];

/**
 * Around Christmas and New Year: a splash on the first open of the day, then
 * snow or fireworks for a short while. Nothing on other days, signed out, or
 * with the Seasonal effects feature off.
 */
export function SeasonalLayer() {
  const { activeUserId } = useActiveUser();
  const { pathname, search } = useLocation();
  const today = useUserToday();
  const preview = readSeasonPreview(search);
  const season = preview ?? seasonForDay(today);
  const quiet = QUIET_PATHS.some((path) => pathname.startsWith(path));
  if (!season || !activeUserId) return null;
  return (
    <SeasonalDay
      key={`${activeUserId}-${today}-${preview}`}
      preview={preview !== null}
      userId={activeUserId}
      day={today}
      season={season}
      quiet={quiet}
    />
  );
}

function SeasonalDay({
  userId,
  day,
  season,
  preview,
  quiet,
}: {
  /** Hidden here, but still mounted so a finished effect stays finished. */
  quiet: boolean;
  /** Plays the splash and ignores the feature switch. */
  preview: boolean;
  userId: string;
  day: string;
  season: NonNullable<ReturnType<typeof seasonForDay>>;
}) {
  const { isShown } = useWebFeatures();
  // Wait for the choices, so someone who turned this off never sees a flash.
  const { isPending } = useFeatureChoicesQuery();
  const reducedMotion = usePrefersReducedMotion();
  const [greeting, setGreeting] = useState(
    () => preview || !wasGreetingShown(userId, day)
  );
  const done = useCallback(() => {
    if (!preview) markGreetingShown(userId, day);
    setGreeting(false);
  }, [userId, day, preview]);
  // The effect plays for a while once the splash is gone, so it never nags.
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (greeting) return;
    const timer = setTimeout(
      () => setOver(true),
      SEASONAL_EFFECT_SECONDS * 1000
    );
    return () => clearTimeout(timer);
  }, [greeting]);

  if (quiet || (!preview && (isPending || !isShown('seasonal')))) return null;
  return (
    <>
      {greeting && <SeasonalGreeting onDone={done} />}
      {!greeting && season === 'newYear' && (
        <YearInReviewAutoOpen userId={userId} day={day} preview={preview} />
      )}
      {!reducedMotion && !over && (
        <>
          <SeasonalParticles season={season} onDark={greeting} />
          {season === 'newYear' && <SeasonalFireworks />}
        </>
      )}
    </>
  );
}
