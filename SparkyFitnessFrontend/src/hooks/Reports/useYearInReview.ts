import { useQuery } from '@tanstack/react-query';
import { getYearInReview } from '@/api/Reports/yearInReviewApi';
import { reportKeys } from '@/api/keys/reports';
import { useActiveUser } from '@/contexts/ActiveUserContext';

export function useYearInReview(year: number) {
  const { activeUserId } = useActiveUser();
  return useQuery({
    queryKey: reportKeys.yearInReview(year, activeUserId ?? undefined),
    queryFn: () => getYearInReview(year),
    // Entries change during the year; read it again each time it is opened.
    staleTime: 0,
  });
}
