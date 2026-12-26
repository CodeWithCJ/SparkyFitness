import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

/**
 * Loads the next page shortly before the reader reaches the end of a list.
 * After a failure it waits for a press instead of trying again and again.
 */
export const LoadMore = ({
  query,
}: {
  query: {
    hasNextPage: boolean;
    isFetching: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    fetchNextPage: () => unknown;
  };
}) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } =
    query;
  const ready = hasNextPage && !isFetching && !isFetchNextPageError;
  useEffect(() => {
    if (!ready || !ref.current || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage();
      },
      { rootMargin: '1000px 0px' }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ready, fetchNextPage]);
  if (!hasNextPage) return null;
  return (
    <div ref={ref}>
      <Button
        variant="ghost"
        className="w-full"
        disabled={query.isFetchingNextPage}
        onClick={() => void fetchNextPage()}
      >
        {query.isFetchingNextPage
          ? t('common.loading', 'Loading...')
          : isFetchNextPageError
            ? t('common.retry', 'Retry')
            : t('social.loadMore', 'Show more')}
      </Button>
    </div>
  );
};
