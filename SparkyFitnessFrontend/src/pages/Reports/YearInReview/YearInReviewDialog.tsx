import { ShareButton } from '@/components/share/ShareButton';
import { YearShare } from '@/components/share/ProgressShares';
import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  YEAR_IN_REVIEW_COLORS,
  YEAR_IN_REVIEW_PAST_YEARS,
  yearInReviewSlides,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useYearInReview } from '@/hooks/Reports/useYearInReview';
import { useUserToday } from '@/hooks/useUserToday';
import { YearInReviewSlideContent } from './YearInReviewSlideContent';

/** A year told as tap-through slides, in the manner of a status story. */
export function YearInReviewDialog({
  year: openedYear,
  onClose,
}: {
  year: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const today = useUserToday();
  const [year, setYear] = useState(openedYear);
  const query = useYearInReview(year);
  const [index, setIndex] = useState(0);
  const currentYear = Number(today.slice(0, 4));
  const showYear = (next: number) => {
    setYear(next);
    setIndex(0);
  };
  const data = query.data;
  const slides = data ? yearInReviewSlides(data) : [];
  const slide = slides[Math.min(index, slides.length - 1)];

  const back = () => setIndex((i) => Math.max(i - 1, 0));
  const next = () =>
    setIndex((i) => Math.max(Math.min(i + 1, slides.length - 1), 0));
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft') back();
    if (event.key === 'ArrowRight') next();
  };

  const title =
    year === currentYear
      ? t('yearInReview.titleSoFar', {
          year,
          defaultValue: 'Your {{year}} so far',
        })
      : t('yearInReview.title', { year, defaultValue: 'Your {{year}}' });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        onKeyDown={onKeyDown}
        className="flex h-[90vh] max-h-[860px] w-[95vw] max-w-2xl flex-col overflow-hidden sm:p-10"
        style={
          slide
            ? {
                backgroundImage: `radial-gradient(circle at 20% 0%, ${YEAR_IN_REVIEW_COLORS[slide]}33, transparent 70%)`,
              }
            : undefined
        }
      >
        {slides.length > 1 && (
          <div className="mr-6 flex gap-1" aria-hidden="true">
            {slides.map((id, i) => (
              <div
                key={id}
                className={`h-1 flex-1 rounded-full ${
                  i <= index ? 'bg-foreground' : 'bg-foreground/20'
                }`}
              />
            ))}
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => showYear(year - 1)}
            disabled={year <= currentYear - YEAR_IN_REVIEW_PAST_YEARS}
            aria-label={t('yearInReview.previousYear', 'Previous year')}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <DialogTitle className="text-base font-medium text-muted-foreground">
            {title}
          </DialogTitle>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => showYear(year + 1)}
            disabled={year >= currentYear}
            aria-label={t('yearInReview.nextYear', 'Next year')}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <DialogDescription className="sr-only">
          {t(
            'yearInReview.description',
            'Your workouts, streaks, food, steps and sleep for the year'
          )}
        </DialogDescription>

        <div className="relative flex min-h-0 flex-1 flex-col justify-center gap-6 sm:gap-8">
          {query.isPending && (
            <p className="text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </p>
          )}
          {query.isError && (
            <div className="space-y-3">
              <p className="text-destructive">
                {t('yearInReview.loadError', 'Could not load your year.')}
              </p>
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t('common.retry', 'Retry')}
              </Button>
            </div>
          )}
          {data && !slide && (
            <p className="text-lg text-muted-foreground">
              {t('yearInReview.empty', 'Not enough logged yet for this year.')}
            </p>
          )}
          {data && slide && (
            <>
              <YearInReviewSlideContent slide={slide} data={data} />
              {/* Not while Retry shows: they would cover it. */}
              {!query.isError && (
                <>
                  <button
                    type="button"
                    className="absolute inset-y-0 left-0 w-1/3"
                    onClick={back}
                    aria-label={t('yearInReview.previous', 'Previous slide')}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 w-2/3"
                    onClick={next}
                    aria-label={t('yearInReview.next', 'Next slide')}
                  />
                </>
              )}
            </>
          )}
        </div>
        {data && slide && (
          <div className="flex justify-center">
            <ShareButton withLabel>
              {(close) => <YearShare data={data} onClose={close} />}
            </ShareButton>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
