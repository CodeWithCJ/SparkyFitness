/** Share dialogs for diary things: workouts, runs, meals and a day. */
import { useTranslation } from 'react-i18next';
import {
  addDays,
  buildCardioCard,
  buildDayCard,
  buildMealCard,
  buildStrengthCard,
  buildWeekCard,
  compareDays,
  formatWorkoutAsText,
  todayInZone,
  type PresetSessionResponse,
  type StrengthShareInput,
  workoutWeightUnit,
} from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useShareDay, useShareReport } from '@/hooks/useShareData';
import { useWorkoutGpsPoints } from '@/hooks/useGenericHealth';
import type { ExerciseEntry } from '@/types/exercises';
import { formatSecondsClock } from '@/utils/timeFormatters';
import { ShareDialog } from './ShareDialog';

interface Closable {
  onClose: () => void;
}

const positive = (value: unknown): number | null =>
  Number(value) > 0 ? Number(value) : null;

export function SessionShare({
  session,
  onClose,
}: Closable & { session: PresetSessionResponse }) {
  const { t, i18n } = useTranslation();
  const { formatDate, weightUnit, distanceUnit } = usePreferences();
  const exercises = session.exercises;
  const withHeartRate = exercises.filter((e) => Number(e.avg_heart_rate) > 0);
  const input: StrengthShareInput = {
    name: session.name ?? '',
    date: session.entry_date ? formatDate(session.entry_date) : '',
    durationMinutes: exercises.reduce(
      (sum, e) => sum + Number(e.duration_minutes || 0),
      0
    ),
    calories: exercises.reduce(
      (sum, e) => sum + Number(e.calories_burned || 0),
      0
    ),
    avgHeartRate: withHeartRate.length
      ? withHeartRate.reduce((sum, e) => sum + Number(e.avg_heart_rate), 0) /
        withHeartRate.length
      : null,
    notes: session.notes,
    exercises: exercises.map((e) => ({
      name: e.exercise_snapshot?.name ?? '',
      modality: e.exercise_snapshot?.modality,
      category: e.exercise_snapshot?.category,
      loadConvention: e.exercise_snapshot?.load_convention,
      sets: e.sets ?? [],
    })),
  };
  const text = (choices: Record<string, boolean>) => {
    const unit = workoutWeightUnit(weightUnit);
    return formatWorkoutAsText(
      // Notes are private: the text carries them only when the card does.
      choices['notes']
        ? session
        : {
            ...session,
            notes: null,
            exercises: exercises.map((e) => ({ ...e, notes: null })),
          },
      {
        subtitle: input.date || undefined,
        weightUnit: unit,
        distanceUnit: distanceUnit === 'miles' ? 'miles' : 'km',
        locale: i18n.language,
        labels: {
          set: (number) =>
            t('exerciseCard.workoutText.set', 'Set {{number}}', { number }),
          warmup: t('exerciseCard.workoutText.warmup', 'Warm-up'),
          reps: (count) =>
            t('exerciseCard.workoutText.reps', '{{count}} reps', { count }),
          weightUnit: unit,
          distanceUnit: distanceUnit === 'miles' ? 'mi' : 'km',
        },
        formatDurationSeconds: formatSecondsClock,
      }
    );
  };
  return (
    <ShareDialog
      onClose={onClose}
      kind="strength"
      fileName={input.name}
      build={(context) => buildStrengthCard(input, context)}
      text={text}
      social={{ kind: 'session', id: session.id, label: input.name }}
    />
  );
}

/** One exercise entry: a lifting card when it has sets, else a cardio card. */
export function ExerciseShare({
  entry,
  onClose,
}: Closable & { entry: ExerciseEntry }) {
  const { formatDate } = usePreferences();
  const gps = useWorkoutGpsPoints(entry.id);
  const snapshot = entry.exercise_snapshot;
  const name = snapshot?.name ?? '';
  const date = entry.entry_date ? formatDate(entry.entry_date) : '';
  const lifting =
    !positive(entry.distance) && (entry.sets?.some((s) => s.reps) ?? false);
  const social = { kind: 'workout' as const, id: entry.id, label: name };
  if (lifting) {
    return (
      <ShareDialog
        onClose={onClose}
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
    <ShareDialog
      onClose={onClose}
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
            elevationGainM: positive(entry.elevation_gain_meters),
            avgHeartRate: positive(entry.avg_heart_rate),
            calories: positive(entry.calories_burned),
            route: points,
          },
          context
        )
      }
    />
  );
}

export function MealShare({
  onClose,
  social,
  name,
  subtitle,
  nutrition,
  items,
}: Closable & {
  social: { kind: 'meal' | 'food'; id: string; label: string };
  name: string;
  subtitle: string;
  nutrition: {
    calories?: number;
    protein?: number;
    carbs?: number;
    fat?: number;
  };
  items: { name: string; amount: string }[];
}) {
  return (
    <ShareDialog
      onClose={onClose}
      kind="meal"
      fileName={name}
      social={social}
      build={(context) =>
        buildMealCard({ name, subtitle, ...nutrition, items }, context)
      }
    />
  );
}

export function DayShare({ date, onClose }: Closable & { date: string }) {
  const { formatDate } = usePreferences();
  const { activeUserId } = useActiveUser();
  const { summary, report, scores } = useShareDay(
    date,
    activeUserId ?? undefined
  );
  const data = summary.data;
  const total = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
    (data?.foodEntries ?? []).reduce(
      (sum, entry) =>
        sum +
        (Number(entry[key] ?? 0) * Number(entry.quantity)) /
          (Number(entry.serving_size) || 1),
      0
    );
  const minutes = report.data?.exerciseEntries
    ?.filter((e) => e.exercises?.name !== 'Active Calories')
    .reduce((sum, e) => sum + Number(e.duration_minutes || 0), 0);
  const measurement = report.data?.measurementData?.[0];
  return (
    <ShareDialog
      onClose={onClose}
      kind="day"
      fileName={`day-${date}`}
      loading={summary.isLoading || report.isLoading}
      social={{ kind: 'day', id: date, label: formatDate(date) }}
      build={
        data
          ? (context) =>
              buildDayCard(
                {
                  date: formatDate(date),
                  steps: measurement?.steps,
                  exerciseMinutes: minutes,
                  calories: total('calories'),
                  protein: total('protein'),
                  carbs: total('carbs'),
                  fat: total('fat'),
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
}

export function WeekShare({ onClose }: Closable) {
  const { formatDate, timezone } = usePreferences();
  const end = todayInZone(timezone);
  const start = addDays(end, -6);
  const report = useShareReport(start, end);
  const data = report.data;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const day = (value: string | Date) => String(value).slice(0, 10);
  const entries = (data?.exerciseEntries ?? []).filter(
    (e) => e.exercises?.name !== 'Active Calories'
  );
  const weights = (data?.measurementData ?? [])
    .filter((m) => Number(m.weight) > 0)
    .map((m) => ({ date: day(m.entry_date), weight: Number(m.weight) }))
    .sort((a, b) => compareDays(a.date, b.date));
  const eaten = (data?.nutritionData ?? []).filter((n) => n.protein > 0);
  return (
    <ShareDialog
      onClose={onClose}
      kind="week"
      fileName={`week-${end}`}
      loading={report.isLoading}
      build={
        data
          ? (context) =>
              buildWeekCard(
                {
                  subtitle: `${formatDate(start)} – ${formatDate(end)}`,
                  dailyExerciseMinutes: days.map((d) =>
                    entries
                      .filter((e) => day(e.entry_date) === d)
                      .reduce(
                        (sum, e) => sum + Number(e.duration_minutes || 0),
                        0
                      )
                  ),
                  workouts: entries.length,
                  steps: (data.measurementData ?? []).reduce(
                    (sum, m) => sum + Number(m.steps ?? 0),
                    0
                  ),
                  avgProtein: eaten.length
                    ? eaten.reduce((sum, n) => sum + Number(n.protein), 0) /
                      eaten.length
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
}
