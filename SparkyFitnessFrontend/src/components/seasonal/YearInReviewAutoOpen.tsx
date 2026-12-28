import { useEffect, useState } from 'react';
import { yearInReviewSlides, yearInReviewYear } from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useYearInReview } from '@/hooks/Reports/useYearInReview';
import { YearInReviewDialog } from '@/pages/Reports/YearInReview/YearInReviewDialog';
import {
  markReviewAutoShown,
  wasReviewAutoShown,
} from '@/utils/seasonalStorage';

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
  const { isActingOnBehalf } = useActiveUser();
  const year = yearInReviewYear(day);
  const [seenBefore] = useState(
    () => !preview && wasReviewAutoShown(userId, year)
  );
  if (isActingOnBehalf || seenBefore) return null;
  return <Offer userId={userId} year={year} preview={preview} />;
}

function Offer({
  userId,
  year,
  preview,
}: {
  userId: string;
  year: number;
  preview: boolean;
}) {
  const { data } = useYearInReview(year);
  if (!data || yearInReviewSlides(data).length === 0) return null;
  return <Review userId={userId} year={year} preview={preview} />;
}

function Review({
  userId,
  year,
  preview,
}: {
  userId: string;
  year: number;
  preview: boolean;
}) {
  // Read now, not at first mount: another tab may have shown it since.
  const [open, setOpen] = useState(
    () => preview || !wasReviewAutoShown(userId, year)
  );
  useEffect(() => {
    if (open && !preview) markReviewAutoShown(userId, year);
  }, [open, preview, userId, year]);
  if (!open) return null;
  return <YearInReviewDialog year={year} onClose={() => setOpen(false)} />;
}
