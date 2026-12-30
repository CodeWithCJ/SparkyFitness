/** One component per share card: reads its data, then draws the editor. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  averageSessionHeartRate,
  bodyWeightOnDay,
  buildAwardCard,
  buildCardioCard,
  buildDayCard,
  buildMealCard,
  buildPhotosCard,
  buildProgressCard,
  buildRecordCard,
  buildStreakCard,
  buildCycleCard,
  cycleShareValues,
  buildStrengthCard,
  buildWeekCard,
  buildYearCard,
  compareDays,
  isStrengthShareEntry,
  loggingStreakResponseSchema,
  PROGRESS_PERIODS,
  resolveExerciseModality,
  summarizeShareWorkouts,
  type ProgressPeriod,
} from '@workspace/shared';
import { useAuthedImageSource } from '../../hooks/useAuthedImageSource';
import { useWorkoutRoute } from '../../hooks/useCardioSessionDetail';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import { useToday } from '../../hooks/useDeviceClock';
import { getAppLocale } from '../../localization';
import { apiFetch } from '../../services/api/apiClient';
import { fetchMeasurementsRange } from '../../services/api/measurementsApi';
import {
  listEntries,
  listMedications,
} from '../../services/api/medicationsApi';
import { fetchDailyScores } from '../../services/api/reportsApi';
import {
  buildDailySummary,
  loadDailySummaryRawData,
} from '../../services/dailySummaryService';
import type { ShareRequest } from '../../types/share';
import {
  DEFAULT_API_TIMEOUT_MS,
  fetchWithTimeout,
} from '../../utils/concurrency';
import {
  earnedName,
  earnedTier,
  earnedTitle,
  rankName,
} from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import { workoutShareText } from '../../utils/workoutShareText';
import { getOverview } from '../../services/api/cycleApi';
import ShareCardEditor, { Chips } from './ShareCardEditor';
import { useShareUnits } from './useShareWords';

type Request<K extends ShareRequest['kind']> = Extract<
  ShareRequest,
  { kind: K }
>;

// No first-measurement route on the phone: a range this wide covers any history.
const FIRST_DAY = '2000-01-01';

const day = (value: string) => formatDate(value, getAppLocale());
const positive = (value: unknown): number | null =>
  Number(value) > 0 ? Number(value) : null;

/** A day as the Diary reads it: offline copy and waiting logs included. */
const loadDay = async (date: string) =>
  buildDailySummary(date, await loadDailySummaryRawData(date));

type DaySummary = Awaited<ReturnType<typeof loadDay>>;

const macroTotal = (
  summary: DaySummary,
  key: 'calories' | 'protein' | 'carbs' | 'fat'
) =>
  summary.foodEntries.reduce(
    (sum, entry) =>
      sum +
      (Number(entry[key] ?? 0) * Number(entry.quantity)) /
        (Number(entry.serving_size) || 1),
    // Supplements count toward the day, as they do in the Diary.
    Number(summary.supplementTotals?.[key] ?? 0)
  );

const useStreak = () =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'logging-streak'],
    queryFn: async () =>
      loggingStreakResponseSchema.parse(
        await apiFetch<unknown>({
          endpoint: '/api/v2/reports/logging-streak',
          serviceName: 'Reports API',
          operation: 'fetch logging streak',
        })
      ),
  });

/** The body weight a bodyweight exercise's volume counts on a day. */
const useShareWeightOnDay = (date: string, today: string, enabled: boolean) =>
  useQuery({
    gcTime: 0,
    queryKey: ['share', 'weight-on-day', date, today],
    enabled,
    queryFn: async () =>
      bodyWeightOnDay(
        (await fetchMeasurementsRange(FIRST_DAY, today)).map((m) => ({
          date: m.entry_date.slice(0, 10),
          weightKg: Number(m.weight),
        })),
        date
      ),
  });

const StrengthShare: React.FC<Request<'strength'>> = ({ session }) => {
  const { t } = useTranslation();
  const units = useShareUnits();
  const exercises = session.exercises;
  const name = session.name ?? '';
  const today = useToday();
  const bodyWeight = useShareWeightOnDay(
    session.entry_date ?? today,
    today,
    exercises.some(
      (e) =>
        resolveExerciseModality(
          e.exercise_snapshot?.modality,
          e.exercise_snapshot?.category
        ) === 'bodyweight_reps'
    )
  );
  return (
    <ShareCardEditor
      kind="strength"
      loading={bodyWeight.isLoading}
      onRetry={bodyWeight.isError ? () => void bodyWeight.refetch() : undefined}
      fileName={name}
      social={{ kind: 'session', id: session.id, label: name }}
      build={
        bodyWeight.isLoading || bodyWeight.isError
          ? null
          : (context) =>
              buildStrengthCard(
                {
                  name,
                  date: session.entry_date ? day(session.entry_date) : '',
                  durationMinutes: exercises.reduce(
                    (sum, e) => sum + Number(e.duration_minutes || 0),
                    0
                  ),
                  calories: exercises.reduce(
                    (sum, e) => sum + Number(e.calories_burned || 0),
                    0
                  ),
                  avgHeartRate: averageSessionHeartRate(exercises),
                  notes: session.notes,
                  bodyWeightKg: bodyWeight.data,
                  exercises: exercises.map((e) => ({
                    name: e.exercise_snapshot?.name ?? '',
                    modality: e.exercise_snapshot?.modality,
                    category: e.exercise_snapshot?.category,
                    loadConvention: e.exercise_snapshot?.load_convention,
                    bodyweightPercentage:
                      e.exercise_snapshot?.bodyweight_percentage,
                    sets: e.sets ?? [],
                  })),
                },
                context
              )
      }
      text={(choices) => {
        // The text carries only what the card shows: notes are private, and
        // the exercises go with their switch.
        const shown = !choices['sets']
          ? []
          : choices['notes']
            ? exercises
            : exercises.map((e) => ({ ...e, notes: null }));
        return workoutShareText(
          t,
          {
            ...session,
            notes: choices['notes'] ? session.notes : null,
            exercises: shown,
          },
          { weightUnit: units.weight, distanceUnit: units.distance }
        );
      }}
    />
  );
};

const ExerciseShare: React.FC<Request<'exercise'>> = ({ entry }) => {
  const gps = useWorkoutRoute(entry.id);
  const snapshot = entry.exercise_snapshot;
  const name = entry.name ?? snapshot?.name ?? '';
  const date = entry.entry_date ? day(entry.entry_date) : '';
  const social = { kind: 'exercise' as const, id: entry.id, label: name };
  const lifting = isStrengthShareEntry({
    modality: snapshot?.modality,
    category: snapshot?.category,
    distance: entry.distance,
    sets: entry.sets,
  });
  const today = useToday();
  const bodyWeight = useShareWeightOnDay(
    entry.entry_date ?? today,
    today,
    lifting &&
      resolveExerciseModality(snapshot?.modality, snapshot?.category) ===
        'bodyweight_reps'
  );
  if (lifting) {
    return (
      <ShareCardEditor
        kind="strength"
        fileName={name}
        social={social}
        loading={bodyWeight.isLoading}
        onRetry={
          bodyWeight.isError ? () => void bodyWeight.refetch() : undefined
        }
        build={
          bodyWeight.isLoading || bodyWeight.isError
            ? null
            : (context) =>
                buildStrengthCard(
                  {
                    bodyWeightKg: bodyWeight.data,
                    name,
                    date,
                    durationMinutes: positive(entry.duration_minutes),
                    calories: positive(entry.calories_burned),
                    avgHeartRate: positive(entry.avg_heart_rate),
                    notes: entry.notes,
                    exercises: [
                      {
                        name,
                        modality: snapshot?.modality,
                        category: snapshot?.category,
                        loadConvention: snapshot?.load_convention,
                        bodyweightPercentage: snapshot?.bodyweight_percentage,
                        sets: entry.sets ?? [],
                      },
                    ],
                  },
                  context
                )
        }
      />
    );
  }
  const points = gps.data?.points ?? [];
  return (
    <ShareCardEditor
      kind="cardio"
      fileName={name}
      social={social}
      loading={gps.isLoading}
      hiddenFields={points.length > 1 ? [] : ['route', 'trimRoute']}
      build={(context) =>
        buildCardioCard(
          {
            name,
            date,
            durationMinutes: positive(entry.duration_minutes),
            distanceKm: positive(entry.distance),
            avgHeartRate: positive(entry.avg_heart_rate),
            calories: positive(entry.calories_burned),
            route: points,
          },
          context
        )
      }
    />
  );
};

const MealShare: React.FC<Request<'meal'>> = ({
  social,
  name,
  subtitle,
  nutrition,
  items,
}) => (
  <ShareCardEditor
    kind="meal"
    fileName={name}
    social={social}
    build={(context) =>
      buildMealCard({ name, subtitle, ...nutrition, items }, context)
    }
  />
);

const DayShare: React.FC<Request<'day'>> = ({ date }) => {
  const summary = useQuery({
    gcTime: 0,
    queryKey: ['share', 'day', date],
    queryFn: () => loadDay(date),
  });
  const measurements = useQuery({
    gcTime: 0,
    queryKey: ['share', 'day-measurements', date],
    queryFn: () => fetchMeasurementsRange(date, date),
  });
  const scores = useQuery({
    gcTime: 0,
    queryKey: ['share', 'day-scores', date],
    queryFn: () => fetchDailyScores(date),
  });
  const data = summary.data;
  return (
    <ShareCardEditor
      kind="day"
      fileName={`day-${date}`}
      loading={summary.isLoading || measurements.isLoading}
      onRetry={
        summary.isError || measurements.isError
          ? () => {
              void summary.refetch();
              void measurements.refetch();
            }
          : undefined
      }
      social={{ kind: 'day', id: date, label: day(date) }}
      build={
        data && measurements.data
          ? (context) =>
              buildDayCard(
                {
                  date: day(date),
                  steps: measurements.data?.[0]?.steps,
                  exerciseMinutes: summarizeShareWorkouts(data.exerciseEntries)
                    .minutes,
                  calories: macroTotal(data, 'calories'),
                  protein: macroTotal(data, 'protein'),
                  carbs: macroTotal(data, 'carbs'),
                  fat: macroTotal(data, 'fat'),
                  recovery: scores.data?.recovery?.score,
                  sleep: scores.data?.sleep?.score,
                  strain: scores.data?.strain?.score,
                },
                context
              )
          : null
      }
    />
  );
};

const WeekShare: React.FC = () => {
  const end = useToday();
  const start = addDays(end, -6);
  const week = useQuery({
    gcTime: 0,
    queryKey: ['share', 'week', start, end],
    queryFn: async () => {
      const [summaries, measurements] = await Promise.all([
        Promise.all(
          Array.from({ length: 7 }, (_, i) => loadDay(addDays(start, i)))
        ),
        fetchMeasurementsRange(start, end),
      ]);
      return { summaries, measurements };
    },
  });
  const data = week.data;
  const weights = (data?.measurements ?? [])
    .filter((m) => Number(m.weight) > 0)
    .map((m) => ({ date: m.entry_date.slice(0, 10), weight: Number(m.weight) }))
    .sort((a, b) => compareDays(a.date, b.date));
  const proteins = (data?.summaries ?? [])
    .map((s) => macroTotal(s, 'protein'))
    .filter((p) => p > 0);
  return (
    <ShareCardEditor
      kind="week"
      fileName={`week-${end}`}
      loading={week.isLoading}
      onRetry={week.isError ? () => void week.refetch() : undefined}
      build={
        data
          ? (context) =>
              buildWeekCard(
                {
                  subtitle: `${day(start)} – ${day(end)}`,
                  dailyExerciseMinutes: data.summaries.map(
                    (s) => summarizeShareWorkouts(s.exerciseEntries).minutes
                  ),
                  workouts: data.summaries.reduce(
                    (sum, s) =>
                      sum + summarizeShareWorkouts(s.exerciseEntries).workouts,
                    0
                  ),
                  steps: data.measurements.reduce(
                    (sum, m) => sum + Number(m.steps ?? 0),
                    0
                  ),
                  avgProtein: proteins.length
                    ? proteins.reduce((a, b) => a + b, 0) / proteins.length
                    : null,
                  weightChangeKg:
                    weights.length > 1
                      ? weights[weights.length - 1]!.weight - weights[0]!.weight
                      : null,
                },
                context
              )
          : null
      }
    />
  );
};

const CycleShare: React.FC = () => {
  const today = useToday();
  const overview = useQuery({
    gcTime: 0,
    queryKey: ['share', 'cycle-overview', today],
    queryFn: () => getOverview(today),
  });
  const values = overview.data ? cycleShareValues(overview.data) : null;
  return (
    <ShareCardEditor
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
                    ? day(values.nextPeriodStart)
                    : null,
                },
                context
              )
          : null
      }
    />
  );
};

const StreakShare: React.FC = () => {
  const today = useToday();
  const streak = useStreak();
  const data = streak.data;
  return (
    <ShareCardEditor
      kind="streak"
      fileName="streak"
      loading={streak.isLoading}
      onRetry={streak.isError ? () => void streak.refetch() : undefined}
      build={
        data && data.current > 0
          ? (context) => buildStreakCard({ date: day(today), ...data }, context)
          : null
      }
    />
  );
};

const AwardShare: React.FC<Request<'award'>> = ({ award, overview }) => {
  const { t } = useTranslation();
  const today = useToday();
  const { level } = overview.level;
  const levelName = t('achievements.level', {
    defaultValue: 'Level {{level}}',
    level,
  });
  const isLevel = award === 'level';
  const label = isLevel ? levelName : earnedTitle(t, award);
  return (
    <ShareCardEditor
      kind="award"
      fileName={label}
      hiddenFields={isLevel ? ['level'] : []}
      social={{
        kind: 'award',
        id: isLevel ? 'level' : `${award.badge}:${award.tier}`,
        label,
      }}
      build={(context) =>
        buildAwardCard(
          {
            date: day(isLevel ? today : award.earned_on),
            name: isLevel ? levelName : earnedName(t, award),
            detail: isLevel
              ? rankName(t, overview.level.rank)
              : (earnedTier(t, award) ?? (award.year ? `${award.year}` : null)),
            level,
            totalXp: overview.total_xp,
            streakWeeks: overview.streak.weeks,
          },
          context
        )
      }
    />
  );
};

const ProgressShare: React.FC = () => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const today = useToday();
  const [period, setPeriod] = useState<ProgressPeriod>('all');
  const streak = useStreak();
  const weights = useQuery({
    gcTime: 0,
    queryKey: ['share', 'weights', today],
    queryFn: () => fetchMeasurementsRange(FIRST_DAY, today),
  });
  const medication = useQuery({
    gcTime: 0,
    queryKey: ['share', 'medication'],
    enabled: isEnabled('medications'),
    queryFn: async () => {
      const list = await listMedications({ activeOnly: true });
      const main = list.find((m) => m.is_glp1);
      if (!main) return null;
      const days = (await listEntries({ medicationId: main.id }))
        .flatMap((e) => (e.entry_date ? [e.entry_date.slice(0, 10)] : []))
        .sort();
      return {
        name: main.display_name || main.name,
        dose: main.dose_amount
          ? `${main.dose_amount} ${main.dose_unit ?? ''}`.trim()
          : null,
        startDate: days[0] ?? null,
      };
    },
  });
  const samples = (weights.data ?? []).flatMap((m) =>
    Number(m.weight) > 0
      ? [{ date: m.entry_date.slice(0, 10), weightKg: Number(m.weight) }]
      : []
  );
  const periodLabels: Record<ProgressPeriod, string> = {
    all: t('share.period.all', { defaultValue: 'All time' }),
    '90': t('share.period.90', { defaultValue: '90 days' }),
    '30': t('share.period.30', { defaultValue: '30 days' }),
  };
  return (
    <ShareCardEditor
      kind="progress"
      fileName="progress"
      loading={weights.isLoading}
      onRetry={weights.isError ? () => void weights.refetch() : undefined}
      hiddenFields={medication.data ? [] : ['medication', 'dose']}
      controls={
        <Chips
          label={t('share.period.label', { defaultValue: 'Period' })}
          value={period}
          onChange={setPeriod}
          options={PROGRESS_PERIODS.map((value) => ({
            value,
            label: periodLabels[value],
          }))}
        />
      }
      build={
        samples.length
          ? (context) =>
              buildProgressCard(
                {
                  weights: samples,
                  today,
                  period,
                  formatDay: day,
                  medication: medication.data,
                  streakDays: streak.data?.current,
                },
                context
              )
          : null
      }
    />
  );
};

const RecordShare: React.FC<Request<'pr'>> = ({ record }) => {
  // The body weight as of the day the record was set, never a later one.
  const bodyWeight = useQuery({
    gcTime: 0,
    queryKey: ['share', 'body-weight', record.achievedAt],
    queryFn: async () => {
      const rows = await fetchMeasurementsRange(FIRST_DAY, record.achievedAt);
      const latest = rows
        .filter((m) => Number(m.weight) > 0)
        .sort((a, b) => compareDays(b.entry_date, a.entry_date))[0];
      return Number(latest?.weight) || null;
    },
  });
  return (
    <ShareCardEditor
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
                  date: day(record.achievedAt),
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
};

const readAsDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const PhotosShare: React.FC<Request<'photos'>> = ({ before, after }) => {
  const { getPhotoSource, isReady } = useAuthedImageSource(
    '/api/measurements/check-in-photos/file/'
  );
  const pictures = useQuery({
    gcTime: 0,
    queryKey: ['share', 'photos', before.id, after.id],
    enabled: isReady,
    queryFn: ({ signal }) =>
      Promise.all(
        [before, after].map(async (photo) => {
          const source = getPhotoSource(photo.id);
          if (!source) throw new Error('Photo is not available');
          const response = await fetchWithTimeout(
            source.uri,
            { headers: source.headers, signal },
            DEFAULT_API_TIMEOUT_MS
          );
          if (!response.ok) throw new Error('Could not read the photo');
          return readAsDataUrl(await response.blob());
        })
      ),
  });
  return (
    <ShareCardEditor
      kind="photos"
      fileName="before-after"
      pictures={pictures.data}
      loading={pictures.isLoading}
      onRetry={pictures.isError ? () => void pictures.refetch() : undefined}
      build={
        pictures.data
          ? (context) =>
              buildPhotosCard(
                {
                  before: { ...before, href: pictures.data[0]! },
                  after: { ...after, href: pictures.data[1]! },
                  formatDay: day,
                },
                context
              )
          : null
      }
    />
  );
};

const YearShare: React.FC<Request<'year'>> = ({ data }) => (
  <ShareCardEditor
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

export const ShareCardFor: React.FC<{ request: ShareRequest }> = ({
  request,
}) => {
  switch (request.kind) {
    case 'strength':
      return <StrengthShare {...request} />;
    case 'exercise':
      return <ExerciseShare {...request} />;
    case 'meal':
      return <MealShare {...request} />;
    case 'day':
      return <DayShare {...request} />;
    case 'week':
      return <WeekShare />;
    case 'streak':
      return <StreakShare />;
    case 'cycle':
      return <CycleShare />;
    case 'progress':
      return <ProgressShare />;
    case 'pr':
      return <RecordShare {...request} />;
    case 'photos':
      return <PhotosShare {...request} />;
    case 'award':
      return <AwardShare {...request} />;
    case 'year':
      return <YearShare {...request} />;
  }
};
