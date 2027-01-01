import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  addDays,
  BREAK_CHECK_DAYS,
  MAX_BREAK_BACKDATE_DAYS,
  timeOffRaceCost,
  type TrainingBreakActivity,
  type TrainingBreakReason,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import RecordingSwitchRow from '../components/recording/RecordingSwitchRow';
import Button from '../components/ui/Button';
import { useGarminProgramSentThrough } from '../hooks/useGarminProgramSent';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useTrainingBreakMutation,
  useTrainingBreaks,
} from '../hooks/useTrainingBreaks';
import { useRunProgram } from '../services/runProgramService';
import type { RootStackScreenProps } from '../types/navigation';
import { toLocalDateString } from '../utils/dateUtils';
import { formatDayLabel } from '../utils/dayLabel';
import { reasonLabel } from '../utils/timeOffText';

type Props = RootStackScreenProps<'TimeOff'>;

const REASONS: readonly TrainingBreakReason[] = ['sick', 'away', 'break'];
const ACTIVITIES: readonly TrainingBreakActivity[] = ['none', 'easy'];

const Chip: React.FC<{
  label: string;
  selected: boolean;
  onPress: () => void;
  testID: string;
}> = ({ label, selected, onPress, testID }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    className={`px-3 py-2 rounded-lg mr-2 mb-2 ${
      selected ? 'bg-accent-primary' : 'bg-surface'
    }`}
    testID={testID}
  >
    <Text
      className={selected ? 'text-white font-semibold' : 'text-text-primary'}
    >
      {label}
    </Text>
  </Pressable>
);

const Heading: React.FC<{ children: string }> = ({ children }) => (
  <Text className="text-text-primary text-sm font-semibold mt-4 mb-2">
    {children}
  </Text>
);

/** Starts time off, or changes it: why, from when until when, and meanwhile. */
const TimeOffScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [now] = useState(() => new Date());
  const { data } = useTrainingBreaks();
  const { program } = useRunProgram();
  const garminSent = useGarminProgramSentThrough() !== null;
  const save = useTrainingBreakMutation();
  const today = data?.today ?? toLocalDateString(now);
  const breakId = route.params?.breakId;
  const current = data?.breaks.find((item) => item.id === breakId);
  const fromSheet = useRef<CalendarSheetRef>(null);
  const untilSheet = useRef<CalendarSheetRef>(null);
  const [reason, setReason] = useState<TrainingBreakReason>(
    current?.reason ?? 'break'
  );
  const [from, setFrom] = useState(
    current?.start_date ?? route.params?.startDay ?? today
  );
  const [until, setUntil] = useState(
    current?.end_date ?? (current ? today : addDays(today, 6))
  );
  const [notSure, setNotSure] = useState(
    current ? current.end_date === null : false
  );
  const [activity, setActivity] = useState<TrainingBreakActivity>(
    current?.activity ?? 'none'
  );
  const header = useScreenHeader({
    title: t('screens.timeOff', { defaultValue: 'Time off' }),
    left: { kind: 'back' },
  });

  const earliest = addDays(today, -MAX_BREAK_BACKDATE_DAYS);
  const minStart =
    current && current.start_date < earliest ? current.start_date : earliest;
  const end = notSure ? null : until;
  const tooEarly = from < minStart;
  const wrongOrder = end !== null && end < from;
  const valid = !tooEarly && !wrongOrder;

  // What the time off does to the program, before it is saved.
  const running =
    program !== null &&
    program.enabled &&
    program.next_index < program.workouts.length;
  const cost =
    valid && running
      ? timeOffRaceCost({
          total: program.workouts.length,
          next: program.next_index,
          schedule: {
            runDays: program.run_days,
            startDay: program.start_date,
            endDay: program.end_date,
            pauses: (program.pauses ?? []).filter(
              (pause) => pause.start !== current?.start_date
            ),
          },
          today,
          doneToday: program.last_done_date === today,
          pause: { start: from, end },
        })
      : null;
  const long = (day: string) => formatDayLabel(day, 'long');

  const submit = () => {
    const body = {
      reason,
      start_date: from,
      end_date: end,
      activity: reason === 'sick' ? ('none' as const) : activity,
    };
    save.mutate(
      current
        ? { type: 'update', id: current.id, body }
        : { type: 'start', body },
      { onSuccess: () => navigation.goBack() }
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <Text className="text-text-secondary text-sm">
          {t('timeOff.dialog.intro', {
            defaultValue:
              'Training waits for you and your streak is kept. Food, water and medication carry on as usual.',
          })}
        </Text>

        <Heading>{t('timeOff.dialog.why', { defaultValue: 'Why' })}</Heading>
        <View className="flex-row flex-wrap">
          {REASONS.map((value) => (
            <Chip
              key={value}
              label={reasonLabel(t, value)}
              selected={reason === value}
              onPress={() => setReason(value)}
              testID={`time-off-reason-${value}`}
            />
          ))}
        </View>
        <Text className="text-text-muted text-xs">
          {t('timeOff.dialog.private', {
            defaultValue:
              'Only you see the reason. People you share with see the days off.',
          })}
        </Text>

        <Heading>
          {t('timeOff.dialog.from', { defaultValue: 'First day off' })}
        </Heading>
        <Button
          variant="secondary"
          onPress={() => fromSheet.current?.present()}
          testID="time-off-from"
        >
          {long(from)}
        </Button>
        {notSure ? null : (
          <>
            <Heading>
              {t('timeOff.dialog.until', { defaultValue: 'Last day off' })}
            </Heading>
            <Button
              variant="secondary"
              onPress={() => untilSheet.current?.present()}
              testID="time-off-until"
            >
              {long(until)}
            </Button>
          </>
        )}
        <RecordingSwitchRow
          testID="time-off-not-sure"
          title={t('timeOff.dialog.notSureTitle', {
            defaultValue: 'Not sure yet',
          })}
          description={t('timeOff.dialog.notSureHint', {
            count: BREAK_CHECK_DAYS,
            defaultValue: 'Asks you again every {{count}} days.',
            defaultValue_one: 'Asks you again every {{count}} day.',
            defaultValue_other: 'Asks you again every {{count}} days.',
          })}
          value={notSure}
          onValueChange={setNotSure}
        />
        {valid ? null : (
          <Text className="text-text-danger-subtle text-sm mt-2">
            {tooEarly
              ? t('timeOff.dialog.tooEarly', {
                  count: MAX_BREAK_BACKDATE_DAYS,
                  defaultValue:
                    'Time off can start at most {{count}} days ago.',
                  defaultValue_one:
                    'Time off can start at most {{count}} day ago.',
                  defaultValue_other:
                    'Time off can start at most {{count}} days ago.',
                })
              : t('timeOff.dialog.wrongOrder', {
                  defaultValue: 'The last day off is before the first one.',
                })}
          </Text>
        )}

        {reason === 'sick' ? (
          <Text className="text-text-secondary text-sm mt-4">
            {t('timeOff.dialog.sickRest', {
              defaultValue:
                'Rest while you are sick. No training is offered until you say you feel better.',
            })}
          </Text>
        ) : (
          <>
            <Heading>
              {t('timeOff.dialog.during', { defaultValue: 'During it' })}
            </Heading>
            <View className="flex-row flex-wrap">
              {ACTIVITIES.map((value) => (
                <Chip
                  key={value}
                  label={
                    value === 'none'
                      ? t('timeOff.dialog.nothing', { defaultValue: 'Nothing' })
                      : t('timeOff.dialog.easy', { defaultValue: 'Easy only' })
                  }
                  selected={activity === value}
                  onPress={() => setActivity(value)}
                  testID={`time-off-activity-${value}`}
                />
              ))}
            </View>
          </>
        )}

        {cost ? (
          <View
            className="bg-surface rounded-xl p-4 mt-4 gap-1"
            testID="time-off-cost"
          >
            <Text className="text-text-secondary text-sm">
              {cost.finishAfter && cost.finishBefore
                ? t('timeOff.dialog.finishMoves', {
                    after: long(cost.finishAfter),
                    before: long(cost.finishBefore),
                    defaultValue:
                      'Your program stays where it is. It would finish on {{after}} instead of {{before}}.',
                  })
                : t('timeOff.dialog.placeKept', {
                    defaultValue:
                      'Your program stays where it is until you are back.',
                  })}
            </Text>
            {cost.raceInside ? (
              <Text className="text-text-secondary text-sm">
                {t('timeOff.dialog.raceInside', {
                  defaultValue:
                    'Your goal date falls inside this time off, and it does not move.',
                })}
              </Text>
            ) : cost.pushedPastRace ? (
              <Text className="text-text-secondary text-sm">
                {t('timeOff.dialog.pastRace', {
                  defaultValue:
                    'Your goal date does not move, so the last workouts no longer fit before it. The program page shows your options.',
                })}
              </Text>
            ) : null}
          </View>
        ) : null}
        {running && garminSent ? (
          <Text className="text-text-muted text-xs mt-2">
            {t('timeOff.dialog.garmin', {
              defaultValue:
                'Workouts already sent to Garmin stay on its calendar.',
            })}
          </Text>
        ) : null}

        <View className="mt-6">
          <Button
            variant="primary"
            disabled={!valid || save.isPending}
            onPress={submit}
            testID="time-off-save"
          >
            {current
              ? t('timeOff.dialog.save', { defaultValue: 'Save' })
              : t('timeOff.dialog.start', { defaultValue: 'Take time off' })}
          </Button>
        </View>
      </ScrollView>
      <CalendarSheet
        ref={fromSheet}
        selectedDate={from}
        onSelectDate={setFrom}
      />
      <CalendarSheet
        ref={untilSheet}
        selectedDate={until}
        onSelectDate={setUntil}
      />
    </View>
  );
};

export default TimeOffScreen;
