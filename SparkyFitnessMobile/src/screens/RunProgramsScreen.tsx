import React, { useCallback, useRef, useState } from 'react';
import { Alert, Platform, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  customProgramId,
  PICKER_PROGRAMS,
  type CustomRunProgramResponse,
} from '@workspace/shared';
import RunProgramCard, {
  programName,
} from '../components/recording/RunProgramCard';
import RunProgramPickerCard from '../components/recording/RunProgramPickerCard';
import RunGoalsCard from '../components/recording/RunGoalsCard';
import PaceReferenceCard from '../components/recording/PaceReferenceCard';
import FitnessTestPanel from '../components/recording/FitnessTestPanel';
import TimeOffCard from '../components/timeOff/TimeOffCard';
import RunProgramCalendar from '../components/recording/RunProgramCalendar';
import RunProgramToolsCard from '../components/recording/RunProgramToolsCard';
import RunProgramRealignCard, {
  realignIsOffered,
  realignOutcomeFor,
} from '../components/recording/RunProgramRealignCard';
import RunProgramGuide from '../components/recording/RunProgramGuide';
import SeasonPlanEntryCard from '../components/recording/SeasonPlanEntryCard';
import RunnerStrengthHint from '../components/recording/RunnerStrengthHint';
import Button from '../components/ui/Button';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { useRunGoals } from '../hooks/useRunGoals';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import {
  applyProgramRealign,
  restartProgram,
  setProgramEnabled,
  setProgramSchedule,
  setProgramPosition,
  skipProgramWorkout,
  startProgram,
  useCustomRunPrograms,
  useRunProgram,
} from '../services/runProgramService';
import { useFitnessTests } from '../services/fitnessTestService';
import { addLog } from '../services/LogService';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { formatLocalizedNumber } from '../localization';
import type { RootStackScreenProps } from '../types/navigation';
import { useAccountToday } from '../hooks/useAccountToday';
import { usePreferences } from '../hooks/usePreferences';
import { addDays, toLocalDateString } from '../utils/dateUtils';

type Props = RootStackScreenProps<'RunPrograms'>;

/**
 * Training programs: browse the programs, start one, and follow it. Today's
 * workout is done from Record Activity (or the Diary's card on run days).
 */
const RunProgramsScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const {
    program,
    status,
    enabled,
    lastAdjustment,
    schedule,
    doneDay,
    loaded,
  } = useRunProgram();
  const goals = useRunGoals();
  const [now] = useState(() => Date.now());
  const today = toLocalDateString(new Date(now));
  // The race day is compared in the account timezone, like the goals service.
  const { preferences } = usePreferences();
  const accountToday = useAccountToday();
  const [chosenId, setChosenId] = useState('beginner5k');
  const storedId = status?.program.id;
  const startCalendarRef = useRef<CalendarSheetRef>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  // Which version (3 or 4 runs a week) is picked on a card that has both.
  const [versionOf, setVersionOf] = useState<Record<string, string>>({});
  const { programs: customPrograms } = useCustomRunPrograms();
  const distanceUnit =
    (preferences?.default_distance_unit as 'km' | 'miles') ?? 'km';
  const { latest: latestTest, refetch: refetchTests } = useFitnessTests();
  // A test may have been added since this screen was last open.
  useRefetchOnFocus(refetchTests, true);
  const paceReferenceRace = useAppPreferencesStore((s) => s.paceReferenceRace);
  const setPaceReferenceRace = useAppPreferencesStore(
    (s) => s.setPaceReferenceRace
  );
  const paceReferenceOnWatch = useAppPreferencesStore(
    (s) => s.paceReferenceOnWatch
  );
  const setPaceReferenceOnWatch = useAppPreferencesStore(
    (s) => s.setPaceReferenceOnWatch
  );

  const header = useScreenHeader({
    title: t('screens.runPrograms', { defaultValue: 'Training programs' }),
    left: { kind: 'back' },
  });

  // A program change goes to the server, so it can fail (offline).
  const change = useCallback(
    (action: () => Promise<void>) => {
      void action().catch((error: unknown) => {
        addLog(
          `[Run Program] Could not update the program: ${error}`,
          'WARNING'
        );
        Toast.show({
          type: 'error',
          text1: t('recordActivity.program.errors.update', {
            defaultValue: 'Could not update your program',
          }),
          text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
        });
      });
    },
    [t]
  );

  // Accepting a realignment rewrites the rest of the plan; a failure is shown
  // here and the card is worked out again from the server's copy.
  const realign = useCallback(
    async (token: string, force: boolean) => {
      try {
        await applyProgramRealign({ token, force, today });
        Toast.show({
          type: 'success',
          text1: t('runPrograms.realign.done', {
            defaultValue: 'Your plan was realigned',
          }),
        });
      } catch (error) {
        addLog(`[Run Program] Could not realign the plan: ${error}`, 'WARNING');
        Toast.show({
          type: 'error',
          text1: t('runPrograms.realign.error', {
            defaultValue: 'Could not realign your plan',
          }),
          text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
        });
      }
    },
    [t, today]
  );

  // Starting asks when the first workout is: today, or a date from the calendar.
  const nameOf = (id: string): string =>
    customPrograms.find((p) => customProgramId(p.id) === id)?.name ??
    programName(t, id);

  const askStart = (id: string) => {
    Alert.alert(
      t('runPrograms.startWhenTitle', {
        name: nameOf(id),
        defaultValue: 'Start {{name}}',
      }),
      t('runPrograms.startWhenMessage', {
        defaultValue: 'When is your first workout?',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('runPrograms.startPickDate', {
            defaultValue: 'Pick a date',
          }),
          onPress: () => {
            setStartingId(id);
            startCalendarRef.current?.present();
          },
        },
        {
          text: t('runPrograms.startToday', { defaultValue: 'Start today' }),
          onPress: () => change(() => startProgram(id, null)),
        },
      ]
    );
  };

  const chooseProgram = (id: string) => {
    if (id === storedId) {
      setChosenId(id);
      return;
    }
    // Switching a stored program, running or paused, starts the new one from
    // week 1 (and switches it on), so it is always confirmed.
    Alert.alert(
      t('recordActivity.program.switchTitle', {
        name: nameOf(id),
        defaultValue: 'Switch to {{name}}?',
      }),
      t('recordActivity.program.switchMessage', {
        defaultValue:
          'You will start the new program at week 1. Your place in the current one is not kept.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('recordActivity.program.switchConfirm', {
            defaultValue: 'Switch',
          }),
          onPress: () =>
            change(async () => {
              await startProgram(id);
              setChosenId(id);
            }),
        },
      ]
    );
  };

  const yourPlans = (
    <View className="mt-6" testID="your-plans">
      <View className="flex-row items-baseline justify-between">
        <Text className="text-text-primary text-base font-bold">
          {t('runPrograms.custom.title', { defaultValue: 'Your plans' })}
        </Text>
        <Text className="text-text-muted text-xs">
          {t('runPrograms.custom.selfCoached', {
            defaultValue: 'Self-coached',
          })}
        </Text>
      </View>
      <Text className="text-text-secondary text-xs mt-1">
        {t('runPrograms.custom.intro', {
          defaultValue:
            'Write your own plan as a list of workouts, each made of timed steps, and follow it like any program.',
        })}
      </Text>
      {customPrograms.map((plan: CustomRunProgramResponse) => (
        <View
          key={plan.id}
          className="bg-surface rounded-xl p-4 mt-3"
          testID={`custom-plan-${plan.id}`}
        >
          <Text className="text-text-primary text-base font-semibold">
            {plan.name}
          </Text>
          <Text className="text-text-muted text-xs mt-0.5">
            {t('runPrograms.custom.workoutCount', {
              count: plan.workouts.length,
              formattedCount: formatLocalizedNumber(plan.workouts.length),
              defaultValue: '{{formattedCount}} workouts',
              defaultValue_one: '{{formattedCount}} workout',
              defaultValue_other: '{{formattedCount}} workouts',
            })}
          </Text>
          <View className="flex-row mt-3">
            <View className="flex-1 mr-2">
              <Button
                variant="outline"
                onPress={() => askStart(customProgramId(plan.id))}
                testID={`custom-plan-start-${plan.id}`}
              >
                {storedId === customProgramId(plan.id)
                  ? t('runPrograms.custom.restart', {
                      defaultValue: 'Start again',
                    })
                  : t('runPrograms.start', { defaultValue: 'Start program' })}
              </Button>
            </View>
            <View className="flex-1">
              <Button
                variant="outline"
                onPress={() =>
                  navigation.navigate('RunProgramEdit', { id: plan.id })
                }
                testID={`custom-plan-edit-${plan.id}`}
              >
                {t('runPrograms.custom.edit', { defaultValue: 'Edit' })}
              </Button>
            </View>
          </View>
        </View>
      ))}
      <View className="flex-row mt-3">
        <View className="flex-1 mr-2">
          <Button
            variant="secondary"
            onPress={() => navigation.navigate('RunProgramRace')}
            testID="plan-a-race"
          >
            {t('runPrograms.race.open', { defaultValue: 'Plan a race' })}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            variant="secondary"
            onPress={() => navigation.navigate('RunProgramEdit')}
            testID="custom-plan-new"
          >
            {t('runPrograms.custom.create', {
              defaultValue: 'Create a plan',
            })}
          </Button>
        </View>
      </View>
    </View>
  );

  // Fitness tests, running goals and race paces are about running.
  const riding = status?.program.activity === 'ride';
  const fitnessPanel = riding ? null : (
    <FitnessTestPanel
      compact={Boolean(status)}
      today={today}
      unit={distanceUnit}
      onOpenTests={() => navigation.navigate('FitnessTest')}
      onPlanRace={() => navigation.navigate('RunProgramRace')}
      onStartProgram={(id) => (status ? chooseProgram(id) : askStart(id))}
    />
  );
  // The realign card sits under the program card; while it is offering a fix
  // the Schedule's own "skip workouts" shortcut would be a second, competing one.
  // With no day back yet there is nothing to fit the plan to.
  const openTimeOff = (program?.pauses ?? []).some(
    (pause) => pause.end === null && pause.start <= today
  );
  const realignOffered =
    program !== null &&
    program !== undefined &&
    enabled &&
    !openTimeOff &&
    realignIsOffered(realignOutcomeFor(program, today));

  const goalsCard =
    goals.data && !riding ? (
      <RunGoalsCard
        data={goals.data}
        distanceUnit={goals.distanceUnit}
        today={accountToday}
        saving={goals.isSaving}
        onSave={goals.save}
        onOpenRaces={() => navigation.navigate('Races')}
      />
    ) : null;

  const goalTiles =
    goals.data && !riding ? (
      <RunGoalsCard
        data={goals.data}
        distanceUnit={goals.distanceUnit}
        today={accountToday}
        saving={goals.isSaving}
        onSave={goals.save}
        onOpenRaces={() => navigation.navigate('Races')}
        layout="tiles"
      />
    ) : null;

  const seasonEntry = (
    <SeasonPlanEntryCard
      program={program ?? null}
      today={accountToday}
      onOpen={() => navigation.navigate('SeasonPlan')}
    />
  );

  let body: React.ReactNode = null;
  if (loaded && status) {
    const active = enabled;
    body = (
      <>
        {active ? null : fitnessPanel}
        <RunProgramCard
          programId={storedId ?? chosenId}
          onChooseProgram={chooseProgram}
          lastAdjustment={lastAdjustment}
          now={now}
          schedule={schedule}
          onSchedule={(next) => change(() => setProgramSchedule(next))}
          raceDay={goals.data?.goals?.race_date ?? null}
          accountToday={accountToday}
          status={status}
          loaded={loaded}
          selected={false}
          doneDay={doneDay}
          enabled={enabled}
          onToggle={(on) =>
            change(() => setProgramEnabled(on, storedId ?? chosenId))
          }
          onSelect={() =>
            navigation.navigate('RecordActivity', { programWorkout: true })
          }
          prominent
          startLabel={t('runPrograms.startWorkout', {
            defaultValue: "Start today's workout",
          })}
          onRestart={() => change(restartProgram)}
          onMobility={() => navigation.navigate('RunnerRoutines')}
        />
        <View className="mt-4">
          <TimeOffCard variant="page" />
        </View>
        {program && enabled && !openTimeOff ? (
          <RunProgramRealignCard
            program={program}
            today={today}
            onAccept={realign}
            onMoveGoal={(day) =>
              change(() => setProgramSchedule({ endDay: day }))
            }
            onPlanShorter={(distance) =>
              navigation.navigate('RunProgramRace', {
                distance,
                raceDay: schedule.endDay ?? undefined,
              })
            }
          />
        ) : null}
        {seasonEntry}
        {active && status.program.activity === 'run' ? (
          <RunnerStrengthHint
            onOpen={() =>
              navigation.navigate('WorkoutSplits', { goal: 'running' })
            }
          />
        ) : null}
        {active ? goalTiles : null}
        <RunProgramCalendar
          status={status}
          schedule={schedule}
          doneDay={doneDay}
          today={today}
          enabled={enabled}
          onCatchUp={
            realignOffered
              ? undefined
              : (next) => change(() => setProgramPosition(next))
          }
        />
        {active || storedId ? (
          <RunProgramToolsCard
            status={status}
            programId={storedId ?? chosenId}
            onOpenCalendar={() => navigation.navigate('TrainingCalendar')}
            onBrowse={() => navigation.navigate('RunProgramBrowse')}
            onCustomize={
              status.program.custom || status.program.activity === 'ride'
                ? undefined
                : () =>
                    navigation.navigate('RunProgramEdit', {
                      fromProgramId: status.program.id,
                    })
            }
            onOpenPaces={
              riding ? undefined : () => navigation.navigate('FitnessTest')
            }
            onChooseProgram={chooseProgram}
            onPickWorkout={(index) => change(() => setProgramPosition(index))}
            onSkip={() => change(skipProgramWorkout)}
            onRestart={() => change(restartProgram)}
            navigationOnly={!active}
          />
        ) : null}
        {active && latestTest !== null ? (
          <View className="mt-4">{fitnessPanel}</View>
        ) : null}
        <RunProgramGuide
          programId={status.program.custom ? undefined : storedId}
        />
        {riding ? null : (
          <PaceReferenceCard
            collapsible
            race={paceReferenceRace}
            overriddenByTest={latestTest !== null}
            onSave={setPaceReferenceRace}
            watch={
              Platform.OS === 'ios' || Platform.OS === 'android'
                ? {
                    value: paceReferenceOnWatch,
                    onChange: setPaceReferenceOnWatch,
                  }
                : undefined
            }
          />
        )}
        {yourPlans}
      </>
    );
  } else if (loaded) {
    body = (
      <>
        {fitnessPanel}
        {seasonEntry}
        <Text className="text-text-secondary text-sm">
          {t('runPrograms.intro', {
            defaultValue:
              'Follow a plan that builds up week by week. Pick a program to see what it involves, then start it when you are ready.',
          })}
        </Text>
        <RunProgramGuide defaultOpen />
        {PICKER_PROGRAMS.map((basic) => (
          <RunProgramPickerCard
            key={basic.id}
            basic={basic}
            versionId={versionOf[basic.id]}
            onVersion={(id) =>
              setVersionOf((prev) => ({ ...prev, [basic.id]: id }))
            }
            renderActions={(program) => (
              <>
                <View className="mt-3">
                  <Button
                    variant="outline"
                    onPress={() => askStart(program.id)}
                  >
                    {t('runPrograms.start', { defaultValue: 'Start program' })}
                  </Button>
                </View>
                {program.activity === 'ride' ? null : (
                  <View className="mt-2">
                    <Button
                      variant="ghost"
                      onPress={() =>
                        navigation.navigate('RunProgramEdit', {
                          fromProgramId: program.id,
                        })
                      }
                      testID={`customize-${program.id}`}
                    >
                      {t('runPrograms.custom.customize', {
                        defaultValue: 'Customize this program',
                      })}
                    </Button>
                  </View>
                )}
              </>
            )}
          />
        ))}
        <PaceReferenceCard
          race={paceReferenceRace}
          overriddenByTest={latestTest !== null}
          onSave={setPaceReferenceRace}
          watch={
            Platform.OS === 'ios' || Platform.OS === 'android'
              ? {
                  value: paceReferenceOnWatch,
                  onChange: setPaceReferenceOnWatch,
                }
              : undefined
          }
        />
        {yourPlans}
      </>
    );
  }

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
        {loaded && status && enabled ? null : goalsCard}
        {body}
      </ScrollView>
      <CalendarSheet
        ref={startCalendarRef}
        selectedDate={addDays(today, 1)}
        onSelectDate={(day) => {
          const id = startingId;
          if (id) change(() => startProgram(id, day <= today ? null : day));
        }}
      />
    </View>
  );
};

export default RunProgramsScreen;
