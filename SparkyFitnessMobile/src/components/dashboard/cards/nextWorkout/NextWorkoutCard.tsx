import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  dayOfWeek,
  type CompletedItem,
  type PlannedItem,
} from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { SportMark } from '../../../trainingCalendar/DayMarks';
import { dailySummaryQueryKey } from '../../../../hooks/queryKeys';
import { useToday } from '../../../../hooks/useDeviceClock';
import { usePreferences } from '../../../../hooks/usePreferences';
import { useStartPlanAssignment } from '../../../../hooks/useStartPlanAssignment';
import { useTrainingCalendar } from '../../../../hooks/useTrainingCalendar';
import { useActiveWorkoutPlans } from '../../../../hooks/useActiveWorkoutPlan';
import { useAppLocale } from '../../../../localization';
import {
  buildDailySummary,
  loadDailySummaryRawData,
} from '../../../../services/dailySummaryService';
import { useRunProgram } from '../../../../services/runProgramService';
import type { RootStackParamList } from '../../../../types/navigation';
import { cardioSessionFromDiaryEntry } from '../../../../utils/cardioSession';
import { formatShortDate } from '../../../../utils/dateUtils';
import {
  plannedItemLabel,
  plannedStatusLabel,
  sportLoadLabel,
} from '../../../../utils/trainingCalendarLabels';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardAction,
  CardStatus,
  number,
  Panel,
  useCardLayout,
} from '../AdditionCard';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

type Session =
  | { planned: PlannedItem; completed?: never }
  | { planned?: never; completed: CompletedItem };

export default function NextWorkoutCard({
  date,
  settings,
  size,
  isConnected,
}: DashboardCardProps<Settings>) {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const client = useQueryClient();
  const { preferences } = usePreferences({ enabled: isConnected });
  const distanceUnit =
    preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const today = useToday();
  const past = date < today;
  const { data, isLoading, isError } = useTrainingCalendar(
    date,
    past ? date : addDays(date, 28)
  );
  const upcoming = useTrainingCalendar(today, addDays(today, 28), past);
  const calendarToday = data?.today ?? upcoming.data?.today ?? today;
  const sport = (item: PlannedItem | CompletedItem) =>
    settings.sport === 'all' || item.sport === settings.sport;
  const planned = [
    ...(data?.planned ?? []),
    ...(past ? (upcoming.data?.planned ?? []) : []),
  ].filter(
    (item) =>
      sport(item) &&
      (item.day === date || item.status === 'upcoming') &&
      (settings.completedSessions || item.status !== 'done')
  );
  const completed = settings.completedSessions
    ? (data?.completed ?? []).filter(
        (item) =>
          sport(item) &&
          !planned.some(
            (slot) => slot.id === item.plannedItemId && slot.day === item.day
          )
      )
    : [];
  const sessions: Session[] = [
    ...planned.map((item) => ({ planned: item })),
    ...completed.map((item) => ({ completed: item })),
  ];
  sessions.sort(
    (a, b) =>
      (a.planned ?? a.completed).day.localeCompare(
        (b.planned ?? b.completed).day
      ) ||
      Number(b.planned?.status === 'upcoming') -
        Number(a.planned?.status === 'upcoming')
  );
  const hasDueWorkoutPlan =
    isConnected &&
    planned.some(
      (item) =>
        item.day === calendarToday &&
        item.status === 'upcoming' &&
        item.source === 'workoutPlan'
    );
  const { plans: workoutPlans } = useActiveWorkoutPlans(calendarToday, {
    enabled: hasDueWorkoutPlan,
  });
  const startAssignment = useStartPlanAssignment(navigation, hasDueWorkoutPlan);
  const runProgram = useRunProgram(
    isConnected &&
      planned.some(
        (item) =>
          item.source === 'runProgram' &&
          item.status === 'upcoming' &&
          item.day === calendarToday
      )
  );
  const openCalendar = (day: string) =>
    navigation.navigate('TrainingCalendar', { date: day });
  const openCompleted = async (item: CompletedItem) => {
    try {
      const raw = await client.fetchQuery({
        queryKey: dailySummaryQueryKey(item.day),
        queryFn: () => loadDailySummaryRawData(item.day),
        staleTime: 60_000,
      });
      const session = buildDailySummary(item.day, raw).exerciseEntries.find(
        (entry) =>
          entry.id === item.id ||
          (entry.type === 'preset' &&
            entry.exercises.some((exercise) => exercise.id === item.id))
      );
      if (session?.type === 'preset')
        navigation.navigate('WorkoutDetail', { session });
      else if (session) {
        const synced = cardioSessionFromDiaryEntry(session, distanceUnit);
        const inApp =
          !synced &&
          ((session.distance ?? 0) > 0 || session.avg_heart_rate != null)
            ? cardioSessionFromDiaryEntry(session, distanceUnit, {
                allowInApp: true,
              })
            : null;
        if (synced || inApp)
          navigation.navigate('CardioSession', {
            session: (synced ?? inApp)!,
            distanceUnit,
            diaryEntry: synced ? undefined : session,
          });
        else navigation.navigate('ActivityDetail', { session });
      } else openCalendar(item.day);
    } catch {
      openCalendar(item.day);
    }
  };
  const actionFor = ({
    planned: slot,
    completed: logged,
  }: Session): SessionAction => {
    const item = slot ?? logged;
    const status = slot ? slot.status : logged.plannedItemId ? 'done' : 'extra';
    const [, planId, , sessionIndex] =
      slot?.source === 'workoutPlan' ? slot.id.split(':') : [];
    const slotSessionIndex = Number(sessionIndex);
    const plan = workoutPlans.find(
      (candidate) => String(candidate.id) === planId
    );
    const sequential = plan?.schedule_type === 'sequential';
    const candidates = sequential
      ? (plan.next_assignments ??
        (plan.next_assignment ? [plan.next_assignment] : []))
      : plan?.assignments;
    const assignments =
      candidates?.filter(
        (assignment) =>
          (sequential || assignment.day_of_week === dayOfWeek(item.day)) &&
          // The calendar can encode an unindexed sequential session as 0 or 1.
          (sequential && assignment.session_index == null
            ? slotSessionIndex === 0 || slotSessionIndex === 1
            : (assignment.session_index ?? 0) === slotSessionIndex)
      ) ?? [];
    const firstAssignment = assignments[0];
    const slotCompletion =
      slot && data?.completed.find((entry) => slot.entryIds.includes(entry.id));
    const historical =
      item.day < calendarToday ||
      status === 'done' ||
      status === 'partial' ||
      status === 'missed' ||
      !!logged;
    const canStart =
      isConnected && item.day === calendarToday && status === 'upcoming';
    const canStartRun =
      canStart &&
      slot?.source === 'runProgram' &&
      runProgram.enabled &&
      runProgram.doneDay !== calendarToday &&
      runProgram.status?.program.id === slot.programId &&
      runProgram.status?.done === (slot.workoutNumber ?? 0) - 1;
    if (historical) {
      const completed = logged ?? slotCompletion;
      return {
        label: t('dashboardAdditions.sessionDetails', {
          defaultValue: 'Session details',
        }),
        press: () =>
          completed ? void openCompleted(completed) : openCalendar(item.day),
      };
    }
    const start =
      plan && firstAssignment && canStart
        ? () => void startAssignment(plan, firstAssignment, assignments)
        : canStartRun
          ? () =>
              navigation.navigate('RecordActivity', { programWorkout: true })
          : undefined;
    if (start) {
      return {
        label: t('dashboardAdditions.startWorkout', {
          defaultValue: 'Start workout',
        }),
        press: start,
      };
    }
    if (
      slot?.source === 'runProgram' &&
      slot.programId != null &&
      slot.workoutNumber != null
    ) {
      const { programId, workoutNumber } = slot;
      return {
        label: t('dashboardAdditions.viewRunProgram', {
          defaultValue: 'View run program',
        }),
        press: () =>
          navigation.navigate('RunProgramWorkout', {
            programId,
            index: workoutNumber - 1,
          }),
      };
    }
    if (plan) {
      return {
        label: t('dashboardAdditions.viewWorkoutPlan', {
          defaultValue: 'View workout plan',
        }),
        press: () =>
          navigation.navigate('WorkoutPlanDetail', { template: plan }),
      };
    }
    return {
      label: t('dashboardAdditions.dayDetails', {
        defaultValue: 'Day details',
      }),
      press: () => openCalendar(item.day),
    };
  };
  return (
    <NextWorkoutView
      {...{ settings, size, isConnected, sessions, actionFor }}
      loading={isLoading || (past && upcoming.isLoading)}
      error={isError || (past && upcoming.isError)}
      onCalendar={() => openCalendar(date)}
    />
  );
}

type SessionAction = { label: string; press?: () => void };

export function Sample({
  date,
  settings,
  size,
}: DashboardSampleProps<Settings>) {
  const { t } = useTranslation();
  const sport = settings.sport === 'running' ? 'running' : 'strength';
  const sessionName =
    sport === 'running'
      ? t('dashboardAdditions.sampleTempoRun', { defaultValue: 'Tempo run' })
      : t('dashboardAdditions.sampleStrength', {
          defaultValue: 'Full-body strength',
        });
  const featured: PlannedItem = {
    id: 'sample-next-session',
    day: date,
    sport,
    label: sessionName,
    source: 'workoutPlan',
    programId: null,
    workoutNumber: null,
    plannedMinutes: 45,
    plannedLoad: 45,
    status: 'upcoming',
    completedMinutes: 0,
    completedLoad: 0,
    entryIds: [],
  };
  const sessions: Session[] = [{ planned: featured }];
  if (settings.completedSessions) {
    sessions.push({
      planned: {
        ...featured,
        id: 'sample-previous-session',
        day: addDays(date, -1),
        status: 'done',
        completedMinutes: 45,
        completedLoad: 45,
      },
    });
  }
  const actionFor = ({ planned }: Session) => ({
    label:
      planned?.status === 'done'
        ? t('dashboardAdditions.sessionDetails', {
            defaultValue: 'Session details',
          })
        : t('dashboardAdditions.startWorkout', {
            defaultValue: 'Start workout',
          }),
  });
  return (
    <NextWorkoutView {...{ settings, size, sessions, actionFor }} isConnected />
  );
}

function NextWorkoutView({
  settings,
  size,
  isConnected,
  sessions,
  actionFor,
  loading,
  error,
  onCalendar,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    sessions: Session[];
    actionFor: (session: Session) => SessionAction;
    onCalendar?: () => void;
  }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const { wide, tall } = useCardLayout(size);
  const render = (session: Session, featured: boolean) => {
    const { planned: slot, completed: logged } = session;
    const item = slot ?? logged;
    const label = slot
      ? plannedItemLabel(t, slot)
      : (logged.name ?? sportLoadLabel(t, logged.sport));
    const status = slot ? slot.status : logged.plannedItemId ? 'done' : 'extra';
    const minutes = slot ? slot.plannedMinutes : logged.minutes;
    const action = actionFor(session);
    return (
      <Panel key={item.id}>
        <View className="flex-row items-start gap-2">
          <SportMark
            sport={item.sport}
            status={status}
            size={featured ? 24 : 15}
          />
          <View className="flex-1 gap-0.5">
            <Caption>
              {formatShortDate(item.day, locale)} ·{' '}
              {status === 'extra'
                ? t('trainingCalendar.extra', { defaultValue: 'Extra' })
                : plannedStatusLabel(t, status)}
            </Caption>
            <Text
              className={
                featured
                  ? 'text-base text-text-primary font-bold'
                  : 'text-sm text-text-primary font-semibold'
              }
            >
              {label}
            </Text>
            {featured && (
              <Caption>
                {sportLoadLabel(t, item.sport)}
                {minutes != null && minutes > 0
                  ? ` · ${t('dashboardAdditions.minutesValue', { value: number(minutes), defaultValue: '{{value}} min' })}`
                  : ''}
              </Caption>
            )}
            <CardAction label={action.label} onPress={action.press} />
          </View>
        </View>
      </Panel>
    );
  };
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      tone="sport-strength"
    >
      {sessions[0] ? (
        <View className={wide && tall ? 'flex-row gap-2' : 'gap-1'}>
          <View className={wide && tall ? 'flex-1' : undefined}>
            {render(sessions[0], true)}
          </View>
          {(tall || wide) && sessions.length > 1 && (
            <View className={wide && tall ? 'flex-1 gap-1' : 'gap-1'}>
              <Caption>
                {t('dashboardAdditions.moreSessions', {
                  defaultValue: 'More sessions',
                })}
              </Caption>
              {sessions
                .slice(1, tall ? 4 : 2)
                .map((session) => render(session, false))}
            </View>
          )}
        </View>
      ) : (
        <CardStatus
          label={t('dashboardAdditions.nothingScheduled', {
            defaultValue: 'Nothing scheduled',
          })}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        >
          <CardAction
            label={t('dashboardAdditions.openCalendar', {
              defaultValue: 'Open Training Calendar',
            })}
            onPress={onCalendar}
          />
        </CardStatus>
      )}
    </AdditionCard>
  );
}
