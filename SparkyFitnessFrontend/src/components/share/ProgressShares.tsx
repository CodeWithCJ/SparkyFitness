/** Share dialogs for progress: weight, records, streak, photos and the year. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildPhotosCard,
  buildProgressCard,
  buildRecordCard,
  buildStreakCard,
  buildCycleCard,
  cycleShareValues,
  buildYearCard,
  PROGRESS_PERIODS,
  todayInZone,
  type ProgressPeriod,
  type YearInReviewResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import {
  useShareBodyWeight,
  useShareMedication,
  useSharePhotos,
  useShareStreak,
  useShareWeights,
} from '@/hooks/useShareData';
import { readAsDataUrl } from './shareImage';
import { useCycleOverview } from '@/hooks/useCycle';
import { useToday } from '@/hooks/useToday';
import { ShareDialog } from './ShareDialog';

interface Closable {
  onClose: () => void;
}

export function ProgressShare({ onClose }: Closable) {
  const { t } = useTranslation();
  const { formatDate, timezone } = usePreferences();
  const { isEnabled } = useWebFeatures();
  const today = todayInZone(timezone);
  const [period, setPeriod] = useState<ProgressPeriod>('all');
  const streak = useShareStreak();
  const weights = useShareWeights(today);
  const medication = useShareMedication(isEnabled('medications'));
  const periodLabels: Record<ProgressPeriod, string> = {
    all: t('share.period.all', 'All time'),
    '90': t('share.period.90', '90 days'),
    '30': t('share.period.30', '30 days'),
  };
  const samples = (weights.data ?? []).flatMap((m) =>
    Number(m.weight) > 0
      ? [
          {
            date: new Date(m.entry_date).toISOString().slice(0, 10),
            weightKg: Number(m.weight),
          },
        ]
      : []
  );
  return (
    <ShareDialog
      onClose={onClose}
      kind="progress"
      fileName="progress"
      loading={weights.isLoading}
      onRetry={weights.isError ? () => void weights.refetch() : undefined}
      hiddenFields={medication.data ? [] : ['medication', 'dose']}
      controls={
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {t('share.period.label', 'Period')}
          </p>
          <div className="flex flex-wrap gap-2">
            {PROGRESS_PERIODS.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={value === period ? 'default' : 'outline'}
                aria-pressed={value === period}
                className="rounded-full"
                onClick={() => setPeriod(value)}
              >
                {periodLabels[value]}
              </Button>
            ))}
          </div>
        </div>
      }
      build={
        samples.length
          ? (context) =>
              buildProgressCard(
                {
                  weights: samples,
                  today,
                  period,
                  formatDay: formatDate,
                  medication: medication.data,
                  streakDays: streak.data?.current,
                },
                context
              )
          : null
      }
    />
  );
}

export function RecordShare({
  onClose,
  record,
}: Closable & {
  record: {
    exerciseName: string;
    weightKg: number;
    reps: number;
    estimatedOneRMKg: number;
    achievedAt: string;
  };
}) {
  const { formatDate } = usePreferences();
  const bodyWeight = useShareBodyWeight(record.achievedAt);
  return (
    <ShareDialog
      onClose={onClose}
      kind="pr"
      fileName={record.exerciseName}
      hiddenFields={['previous']}
      loading={bodyWeight.isLoading}
      onRetry={bodyWeight.isError ? () => void bodyWeight.refetch() : undefined}
      build={
        bodyWeight.isLoading || bodyWeight.isError
          ? null
          : (context) =>
              buildRecordCard(
                {
                  exerciseName: record.exerciseName,
                  date: formatDate(record.achievedAt),
                  weightKg: record.weightKg,
                  reps: record.reps,
                  oneRepMaxKg: record.estimatedOneRMKg,
                  bodyWeightKg: bodyWeight.data,
                },
                context
              )
      }
    />
  );
}

export function StreakShare({ onClose }: Closable) {
  const { formatDate, timezone } = usePreferences();
  const streak = useShareStreak();
  return (
    <ShareDialog
      onClose={onClose}
      kind="streak"
      fileName="streak"
      loading={streak.isLoading}
      onRetry={streak.isError ? () => void streak.refetch() : undefined}
      build={
        streak.data && streak.data.current > 0
          ? (context) =>
              buildStreakCard(
                { date: formatDate(todayInZone(timezone)), ...streak.data! },
                context
              )
          : null
      }
    />
  );
}

export function PhotosShare({
  onClose,
  before,
  after,
}: Closable & {
  before: { id: string; date: string; weightKg?: number | null };
  after: { id: string; date: string; weightKg?: number | null };
}) {
  const { formatDate } = usePreferences();
  const pictures = useSharePhotos([before.id, after.id], readAsDataUrl);
  return (
    <ShareDialog
      onClose={onClose}
      kind="photos"
      fileName="before-after"
      loading={pictures.isLoading}
      onRetry={pictures.isError ? () => void pictures.refetch() : undefined}
      build={
        pictures.data
          ? (context) =>
              buildPhotosCard(
                {
                  before: { ...before, href: pictures.data[0]! },
                  after: { ...after, href: pictures.data[1]! },
                  formatDay: formatDate,
                },
                context
              )
          : null
      }
    />
  );
}

export function YearShare({
  onClose,
  data,
}: Closable & { data: YearInReviewResponse }) {
  return (
    <ShareDialog
      onClose={onClose}
      kind="year"
      fileName={`year-${data.year}`}
      build={(context) =>
        buildYearCard(
          {
            year: data.year,
            workouts: data.workouts?.count,
            volumeKg: data.workouts?.totalVolumeKg,
            distanceKm: data.workouts?.totalDistanceKm,
            steps: data.stepsAndSleep?.totalSteps,
            topExercise: data.topExercises?.[0]?.name,
          },
          context
        )
      }
    />
  );
}

export function CycleShare({ onClose }: Closable) {
  const { formatDate, timezone } = usePreferences();
  const overview = useCycleOverview(useToday(timezone));
  const values = overview.data ? cycleShareValues(overview.data) : null;
  return (
    <ShareDialog
      onClose={onClose}
      kind="cycle"
      fileName={values?.discreet ? 'wellness' : 'cycle'}
      noSocial
      hiddenFields={values?.discreet ? ['phase'] : []}
      loading={overview.isLoading}
      onRetry={overview.isError ? () => void overview.refetch() : undefined}
      build={
        values
          ? (context) =>
              buildCycleCard(
                {
                  ...values,
                  nextPeriod: values.nextPeriodStart
                    ? formatDate(values.nextPeriodStart)
                    : null,
                },
                context
              )
          : null
      }
    />
  );
}
