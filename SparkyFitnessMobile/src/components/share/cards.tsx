/** One component per share card: reads its data, then draws the editor. */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  buildCardioCard,
  buildDayCard,
  buildMealCard,
  buildPhotosCard,
  buildProgressCard,
  buildRecordCard,
  buildStreakCard,
  buildStrengthCard,
  buildWeekCard,
  buildYearCard,
  compareDays,
  loggingStreakResponseSchema,
  PROGRESS_PERIODS,
  type ProgressPeriod,
} from '@workspace/shared';
import { useAuthedImageSource } from '../../hooks/useAuthedImageSource';
import { useWorkoutRoute } from '../../hooks/useCardioSessionDetail';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import { getAppLocale } from '../../localization';
import { apiFetch } from '../../services/api/apiClient';
import { fetchDailySummary } from '../../services/api/dailySummaryApi';
import { fetchMeasurementsRange } from '../../services/api/measurementsApi';
import {
  listEntries,
  listMedications,
} from '../../services/api/medicationsApi';
import { fetchDailyScores } from '../../services/api/reportsApi';
import type { ShareRequest } from '../../types/share';
import { formatDate, getTodayDate } from '../../utils/dateUtils';
import { workoutShareText } from '../../utils/workoutShareText';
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

type DaySummary = Awaited<ReturnType<typeof fetchDailySummary>>;

const macroTotal = (
  summary: DaySummary,
  key: 'calories' | 'protein' | 'carbs' | 'fat'
) =>
  summary.foodEntries.reduce(
    (sum, entry) =>
      sum +
      (Number(entry[key] ?? 0) * Number(entry.quantity)) /
        (Number(entry.serving_size) || 1),
    0
  );

/** The day's logged workouts, without the device's "Active Calories" row. */
const workoutsOf = (summary: DaySummary) =>
  summary.exerciseSessions.filter(
    (s) =>
      s.type === 'preset' || s.exercise_snapshot?.name !== 'Active Calories'
  );
const minutesOf = (summary: DaySummary) =>
  workoutsOf(summary).reduce(
    (sum, s) =>
      sum +
      (s.type === 'preset'
        ? s.exercises.reduce(
            (total, e) => total + Number(e.duration_minutes || 0),
            0
          )
        : Number(s.duration_minutes || 0)),
    0
  );

const useStreak = () =>
  useQuery({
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

const StrengthShare: React.FC<Request<'strength'>> = ({ session }) => {
  const { t } = useTranslation();
  const units = useShareUnits();
  const exercises = session.exercises;
  const withHeartRate = exercises.filter((e) => Number(e.avg_heart_rate) > 0);
  const name = session.name ?? '';
  return (
    <ShareCardEditor
      kind="strength"
      fileName={name}
      social={{ kind: 'session', id: session.id, label: name }}
      build={(context) =>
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
            avgHeartRate: withHeartRate.length
              ? withHeartRate.reduce(
                  (sum, e) => sum + Number(e.avg_heart_rate),
                  0
                ) / withHeartRate.length
              : null,
            notes: session.notes,
            exercises: exercises.map((e) => ({
              name: e.exercise_snapshot?.name ?? '',
              modality: e.exercise_snapshot?.modality,
              category: e.exercise_snapshot?.category,
              loadConvention: e.exercise_snapshot?.load_convention,
              sets: e.sets ?? [],
            })),
          },
          context
        )
      }
      text={(choices) =>
        workoutShareText(
          t,
          // Notes are private: the text carries them only when the card does.
          choices['notes']
            ? session
            : {
                ...session,
                notes: null,
                exercises: exercises.map((e) => ({ ...e, notes: null })),
              },
          { weightUnit: units.weight, distanceUnit: units.distance }
        )
      }
    />
  );
};

const ExerciseShare: React.FC<Request<'exercise'>> = ({ entry }) => {
  const gps = useWorkoutRoute(entry.id);
  const snapshot = entry.exercise_snapshot;
  const name = entry.name ?? snapshot?.name ?? '';
  const date = entry.entry_date ? day(entry.entry_date) : '';
  const social = { kind: 'exercise' as const, id: entry.id, label: name };
  const lifting =
    !positive(entry.distance) && (entry.sets?.some((s) => s.reps) ?? false);
  if (lifting) {
    return (
      <ShareCardEditor
        kind="strength"
        fileName={name}
        social={social}
        build={(context) =>
          buildStrengthCard(
            {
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
    queryKey: ['share', 'day', date],
    queryFn: () => fetchDailySummary(date),
  });
  const measurements = useQuery({
    queryKey: ['share', 'day-measurements', date],
    queryFn: () => fetchMeasurementsRange(date, date),
  });
  const scores = useQuery({
    queryKey: ['share', 'day-scores', date],
    queryFn: () => fetchDailyScores(date),
  });
  const data = summary.data;
  return (
    <ShareCardEditor
      kind="day"
      fileName={`day-${date}`}
      loading={summary.isLoading}
      social={{ kind: 'day', id: date, label: day(date) }}
      build={
        data
          ? (context) =>
              buildDayCard(
                {
                  date: day(date),
                  steps: measurements.data?.[0]?.steps,
                  exerciseMinutes: minutesOf(data),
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
  const end = getTodayDate();
  const start = addDays(end, -6);
  const week = useQuery({
    queryKey: ['share', 'week', start, end],
    queryFn: async () => {
      const [summaries, measurements] = await Promise.all([
        Promise.all(
          Array.from({ length: 7 }, (_, i) =>
            fetchDailySummary(addDays(start, i))
          )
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
      build={
        data
          ? (context) =>
              buildWeekCard(
                {
                  subtitle: `${day(start)} – ${day(end)}`,
                  dailyExerciseMinutes: data.summaries.map(minutesOf),
                  workouts: data.summaries.reduce(
                    (sum, s) => sum + workoutsOf(s).length,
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

const StreakShare: React.FC = () => {
  const streak = useStreak();
  const data = streak.data;
  return (
    <ShareCardEditor
      kind="streak"
      fileName="streak"
      loading={streak.isLoading}
      build={
        data && data.current > 0
          ? (context) =>
              buildStreakCard({ date: day(getTodayDate()), ...data }, context)
          : null
      }
    />
  );
};

const ProgressShare: React.FC = () => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const today = getTodayDate();
  const [period, setPeriod] = useState<ProgressPeriod>('all');
  const streak = useStreak();
  const weights = useQuery({
    queryKey: ['share', 'weights', today],
    queryFn: () => fetchMeasurementsRange(FIRST_DAY, today),
  });
  const medication = useQuery({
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
  const today = getTodayDate();
  const bodyWeight = useQuery({
    queryKey: ['share', 'body-weight', record.achievedAt],
    queryFn: async () => {
      const rows = await fetchMeasurementsRange(record.achievedAt, today);
      return Number(rows.find((m) => Number(m.weight) > 0)?.weight) || null;
    },
  });
  return (
    <ShareCardEditor
      kind="pr"
      fileName={record.exerciseName}
      hiddenFields={['previous']}
      build={(context) =>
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
    queryKey: ['share', 'photos', before.id, after.id],
    enabled: isReady,
    queryFn: () =>
      Promise.all(
        [before, after].map(async (photo) => {
          const source = getPhotoSource(photo.id);
          if (!source) throw new Error('Photo is not available');
          const response = await fetch(source.uri, {
            headers: source.headers,
          });
          if (!response.ok) throw new Error('Could not read the photo');
          return readAsDataUrl(await response.blob());
        })
      ),
  });
  return (
    <ShareCardEditor
      kind="photos"
      fileName="before-after"
      loading={pictures.isLoading}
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
    case 'progress':
      return <ProgressShare />;
    case 'pr':
      return <RecordShare {...request} />;
    case 'photos':
      return <PhotosShare {...request} />;
    case 'year':
      return <YearShare {...request} />;
  }
};
