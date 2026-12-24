import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { yearInReviewSlides, yearInReviewYear } from '@workspace/shared';
import { yearInReviewQueryKey } from '../../hooks/queryKeys';
import { fetchYearInReview } from '../../services/api/yearInReviewApi';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { navigationRef } from '../ActiveWorkoutBar';

/**
 * Opens Year in Review by itself, once per person and year, around New Year.
 * A year with nothing logged is never pushed at anyone.
 */
export function YearInReviewAutoOpen({
  userId,
  day,
  preview,
}: {
  userId: string;
  day: string;
  /** Opens every time, and remembers nothing. */
  preview: boolean;
}) {
  const year = yearInReviewYear(day);
  const shownYear = useAppPreferencesStore(
    (s) => s.yearInReviewAutoShown[userId]
  );
  const setShown = useAppPreferencesStore((s) => s.setYearInReviewAutoShown);
  const due = preview || shownYear !== year;
  const { data } = useQuery({
    queryKey: yearInReviewQueryKey(year),
    queryFn: () => fetchYearInReview(year),
    enabled: due,
  });
  const opened = useRef(false);
  const ready = due && !!data && yearInReviewSlides(data).length > 0;

  useEffect(() => {
    if (!ready || opened.current || !navigationRef.isReady()) return;
    opened.current = true;
    if (!preview) setShown(userId, year);
    navigationRef.navigate('YearInReview');
  }, [ready, preview, userId, year, setShown]);

  return null;
}
