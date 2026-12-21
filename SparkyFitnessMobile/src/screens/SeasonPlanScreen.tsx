import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  toggleTrainingDay,
  type Season,
  type SeasonBlockResponse,
} from '@workspace/shared';
import {
  raceDistanceLabel,
  racePlanTitles,
  WeekdayCircles,
} from '../components/recording/RaceFormParts';
import SeasonPlanForm from '../components/recording/SeasonPlanForm';
import Button from '../components/ui/Button';
import { useAccountToday } from '../hooks/useAccountToday';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useSeasonPlan } from '../hooks/useSeasonPlan';
import { addLog } from '../services/LogService';
import { useRunProgram } from '../services/runProgramService';
import type { RootStackScreenProps } from '../types/navigation';
import { formatDayLabel } from '../utils/dayLabel';
import {
  dayList,
  seasonBlockName,
  seasonStatusOf,
  seasonStatusText,
} from '../utils/seasonPlanText';

type Props = RootStackScreenProps<'SeasonPlan'>;

/**
 * The season: blocks of training up to a race. Nothing starts by itself; when
 * a block ends the screen offers the next one.
 */
const SeasonPlanScreen: React.FC<Props> = () => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const today = useAccountToday();
  const { program, loaded } = useRunProgram();
  const { plan, isError, refetch, create, remove, update, start, skip } =
    useSeasonPlan();
  const [planning, setPlanning] = useState(false);
  const [editing, setEditing] = useState<{
    id: string;
    run: number[];
    lifting: number[];
  } | null>(null);
  const busy = [create, remove, update, start, skip].some((m) => m.isPending);

  const header = useScreenHeader({
    title: t('screens.seasonPlan', { defaultValue: 'Season plan' }),
    left: { kind: 'back' },
  });

  const failed = (error: unknown) => {
    addLog(`[Season Plan] Could not save: ${error}`, 'WARNING');
    Toast.show({
      type: 'error',
      text1: t('runPrograms.season.saveError', {
        defaultValue: 'Could not change your season plan',
      }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };

  const askStart = (season: Season, block: SeasonBlockResponse) =>
    Alert.alert(
      t('runPrograms.season.startTitle', {
        name: seasonBlockName(t, season, block.program_id),
        defaultValue: 'Start {{name}}?',
      }),
      program
        ? t('runPrograms.season.startReplaces', {
            defaultValue:
              'It starts today and takes the place of the program you are following. Your place in that one is not kept.',
          })
        : t('runPrograms.season.startMessage', {
            defaultValue: 'It starts today and becomes the program you follow.',
          }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('runPrograms.season.startConfirm', { defaultValue: 'Start' }),
          onPress: () =>
            start.mutate(
              { id: block.id, titles: racePlanTitles(t, season.race_distance) },
              { onError: failed }
            ),
        },
      ]
    );

  const askRemove = () =>
    Alert.alert(
      t('runPrograms.season.removeTitle', {
        defaultValue: 'Remove your season plan?',
      }),
      t('runPrograms.season.removeMessage', {
        defaultValue:
          'The blocks still to come are gone. The program you are following keeps running.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('runPrograms.season.remove', { defaultValue: 'Remove' }),
          style: 'destructive',
          onPress: () => remove.mutate(undefined, { onError: failed }),
        },
      ]
    );

  const blockState = (
    block: SeasonBlockResponse,
    status: ReturnType<typeof seasonStatusOf>
  ): string | null => {
    if (block === status.current && !status.over) {
      return t('runPrograms.season.status.current', { defaultValue: 'Now' });
    }
    if (block.status === 'started') {
      return t('runPrograms.season.status.done', { defaultValue: 'Done' });
    }
    if (block.status === 'skipped') {
      return t('runPrograms.season.status.skipped', {
        defaultValue: 'Skipped',
      });
    }
    return block === status.next
      ? t('runPrograms.season.status.next', { defaultValue: 'Next' })
      : null;
  };

  const view = (season: Season) => {
    const status = seasonStatusOf(season, program ?? null, today);
    const { next, ready, over } = status;
    return (
      <View testID="season-view">
        <Text className="text-text-primary text-lg font-bold">
          {t('runPrograms.season.heading', {
            race: raceDistanceLabel(t, season.race_distance),
            date: formatDayLabel(season.race_date, 'long'),
            defaultValue: '{{race}} on {{date}}',
          })}
        </Text>
        <Text className="text-text-secondary text-sm mt-1">
          {seasonStatusText(t, season, status)}
        </Text>
        {start.data?.lifting === 'failed' ? (
          <Text
            className="text-text-primary text-sm mt-2"
            accessibilityRole="alert"
          >
            {t('runPrograms.season.liftingFailed', {
              defaultValue:
                'The block has started, but your lifting days could not be changed. Set them in your workout plan.',
            })}
          </Text>
        ) : null}
        {season.blocks.map((block) => {
          const state = blockState(block, status);
          const open = editing?.id === block.id ? editing : null;
          return (
            <View
              key={block.id}
              className="bg-surface rounded-xl p-4 mt-3"
              testID={`season-block-${block.id}`}
            >
              <View className="flex-row items-start justify-between">
                <Text className="text-text-primary text-base font-semibold flex-1 mr-2">
                  {seasonBlockName(t, season, block.program_id)}
                </Text>
                {state ? (
                  <Text className="text-text-muted text-xs mt-1">{state}</Text>
                ) : null}
              </View>
              <Text className="text-text-secondary text-xs mt-1">
                {t('runPrograms.season.dates', {
                  start: formatDayLabel(block.start_date),
                  end: formatDayLabel(block.end_date),
                  defaultValue: '{{start}} to {{end}}',
                })}
              </Text>
              <Text className="text-text-secondary text-xs mt-0.5">
                {t('runPrograms.season.running', {
                  days: dayList(block.run_days),
                  defaultValue: 'Running: {{days}}',
                })}
              </Text>
              {block.lifting_days.length > 0 ? (
                <Text className="text-text-secondary text-xs mt-0.5">
                  {t('runPrograms.season.lifting', {
                    days: dayList(block.lifting_days),
                    defaultValue: 'Lifting: {{days}}',
                  })}
                </Text>
              ) : null}
              {open ? (
                <View className="mt-3">
                  <Text className="text-text-primary text-sm mb-2">
                    {t('runPrograms.season.runDays', {
                      defaultValue: 'Run days',
                    })}
                  </Text>
                  <WeekdayCircles
                    days={open.run}
                    onToggle={(day) =>
                      setEditing({
                        ...open,
                        run: toggleTrainingDay(open.run, day),
                      })
                    }
                    testID="edit-run-day"
                    label={t('runPrograms.season.runDays', {
                      defaultValue: 'Run days',
                    })}
                  />
                  {plan?.lifting_plan ? (
                    <>
                      <Text className="text-text-primary text-sm mt-3 mb-2">
                        {t('runPrograms.season.liftingDays', {
                          defaultValue: 'Lifting days',
                        })}
                      </Text>
                      <WeekdayCircles
                        days={open.lifting}
                        onToggle={(day) =>
                          setEditing({
                            ...open,
                            lifting: toggleTrainingDay(open.lifting, day),
                          })
                        }
                        testID="edit-lifting-day"
                        label={t('runPrograms.season.liftingDays', {
                          defaultValue: 'Lifting days',
                        })}
                      />
                    </>
                  ) : null}
                  <View className="flex-row mt-3">
                    <View className="flex-1 mr-2">
                      <Button
                        variant="primary"
                        disabled={busy || open.run.length < 2}
                        onPress={() =>
                          update.mutate(
                            {
                              id: block.id,
                              run_days: open.run,
                              ...(plan?.lifting_plan && {
                                lifting_days: open.lifting,
                              }),
                            },
                            {
                              onSuccess: () => setEditing(null),
                              onError: failed,
                            }
                          )
                        }
                        testID="season-days-save"
                      >
                        {t('common.save', { defaultValue: 'Save' })}
                      </Button>
                    </View>
                    <View className="flex-1">
                      <Button variant="ghost" onPress={() => setEditing(null)}>
                        {t('common.cancel', { defaultValue: 'Cancel' })}
                      </Button>
                    </View>
                  </View>
                </View>
              ) : block.status === 'waiting' && !over ? (
                <View className="mt-2">
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onPress={() =>
                      setEditing({
                        id: block.id,
                        run: block.run_days,
                        lifting: block.lifting_days,
                      })
                    }
                    testID={`season-change-${block.id}`}
                  >
                    {t('runPrograms.season.changeDays', {
                      defaultValue: 'Change days',
                    })}
                  </Button>
                </View>
              ) : null}
            </View>
          );
        })}
        {next ? (
          <View className="mt-4">
            <Button
              variant={ready ? 'primary' : 'outline'}
              disabled={busy}
              loading={start.isPending}
              onPress={() => askStart(season, next)}
              testID="season-start"
            >
              {t('runPrograms.season.start', {
                name: seasonBlockName(t, season, next.program_id),
                defaultValue: 'Start {{name}}',
              })}
            </Button>
          </View>
        ) : null}
        {next && next.kind !== 'race' ? (
          <View className="mt-2">
            <Button
              variant="ghost"
              disabled={busy}
              onPress={() => skip.mutate(next.id, { onError: failed })}
              testID="season-skip"
            >
              {t('runPrograms.season.skip', {
                defaultValue: 'Skip this block',
              })}
            </Button>
          </View>
        ) : null}
        <View className="flex-row mt-2">
          <View className="flex-1 mr-2">
            <Button
              variant="ghost"
              disabled={busy}
              onPress={() => setPlanning(true)}
              testID="season-plan-again"
            >
              {t('runPrograms.season.planAgain', {
                defaultValue: 'Plan again',
              })}
            </Button>
          </View>
          <View className="flex-1">
            <Button
              variant="ghost"
              disabled={busy}
              onPress={askRemove}
              testID="season-remove"
            >
              {t('runPrograms.season.remove', { defaultValue: 'Remove' })}
            </Button>
          </View>
        </View>
      </View>
    );
  };

  let body: React.ReactNode = null;
  if (plan && loaded) {
    body =
      plan.season && !planning ? (
        view(plan.season)
      ) : (
        <SeasonPlanForm
          plan={plan}
          runDays={program?.run_days ?? []}
          today={today}
          saving={create.isPending}
          onSave={(input) =>
            create.mutate(input, {
              onSuccess: () => setPlanning(false),
              onError: failed,
            })
          }
          onCancel={plan.season ? () => setPlanning(false) : undefined}
        />
      );
  } else if (isError) {
    body = (
      <View testID="season-error">
        <Text className="text-text-secondary text-sm mb-3">
          {t('runPrograms.season.loadError', {
            defaultValue: 'Could not load your season plan.',
          })}
        </Text>
        <Button variant="outline" onPress={() => void refetch()}>
          {t('common.retry', { defaultValue: 'Retry' })}
        </Button>
      </View>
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
        {body}
      </ScrollView>
    </View>
  );
};

export default SeasonPlanScreen;
