import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { runnerDaysNote } from '@workspace/shared';
import { useRunnerSchedule } from '../hooks/useRunnerSchedule';
import { useAppLocale } from '../localization';
import { formatDate } from '../utils/dateUtils';
import { runnerDaysText, runnerPhaseTexts } from '../utils/workoutSplits';
import PlanTrainingDays from './PlanTrainingDays';
import Switch from './ui/Switch';

interface RunnerProgramOptionsProps {
  /** Null until the person picks days, so the suggested ones are shown. */
  days: number[] | null;
  onDays: (days: number[]) => void;
  newToLifting: boolean;
  onNewToLifting: (value: boolean) => void;
}

/** A runner's program: days beside the runs, jumps, and the dates it covers. */
const RunnerProgramOptions: React.FC<RunnerProgramOptionsProps> = ({
  days,
  onDays,
  newToLifting,
  onNewToLifting,
}) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const { data: schedule, isError } = useRunnerSchedule();
  const dayText = (day: string) => formatDate(day, locale);
  const phaseText = runnerPhaseTexts(t);
  const note = schedule
    ? runnerDaysText(t, runnerDaysNote(schedule))
    : isError
      ? t('workoutSplits.runner.daysUnknown', {
          defaultValue:
            'Your runs could not be checked. Leave the days empty to have them picked when you add the program.',
        })
      : null;
  const newToLiftingLabel = t('workoutSplits.runner.newToLifting', {
    defaultValue: 'I am new to lifting',
  });

  return (
    <>
      <PlanTrainingDays
        days={days ?? schedule?.trainingDays ?? []}
        onChange={onDays}
      />
      {days === null && note ? (
        <Text className="text-text-secondary text-sm mt-2">{note}</Text>
      ) : null}

      <View className="flex-row items-center justify-between mt-5">
        <View className="flex-1 mr-3">
          <Text className="text-text-primary text-base">
            {newToLiftingLabel}
          </Text>
          <Text className="text-text-secondary text-sm">
            {t('workoutSplits.runner.newToLiftingHint', {
              defaultValue: 'Leaves out jumps for the first three weeks.',
            })}
          </Text>
        </View>
        <Switch
          value={newToLifting}
          onValueChange={onNewToLifting}
          accessibilityLabel={newToLiftingLabel}
        />
      </View>

      {schedule ? (
        <View
          className="bg-surface rounded-xl px-4 py-4 mt-5"
          testID="runner-schedule"
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('workoutSplits.runner.schedule', {
              defaultValue: 'How it runs',
            })}
          </Text>
          {schedule.phases.map(({ kind, start, end }) => (
            <View key={kind} className="mt-2">
              <Text className="text-text-primary text-sm">
                {end
                  ? t('workoutSplits.runner.range', {
                      phase: phaseText[kind].name,
                      start: dayText(start),
                      end: dayText(end),
                      defaultValue: '{{phase}}: {{start}} to {{end}}',
                    })
                  : t('workoutSplits.runner.from', {
                      phase: phaseText[kind].name,
                      start: dayText(start),
                      defaultValue: '{{phase}}: from {{start}}',
                    })}
              </Text>
              <Text className="text-text-secondary text-sm">
                {phaseText[kind].note}
              </Text>
            </View>
          ))}
          <Text className="text-text-secondary text-sm mt-3">
            {schedule.raceDay === null
              ? t('workoutSplits.runner.raceLater', {
                  defaultValue:
                    'If you set or move a race later, add the program again to ease off before it.',
                })
              : schedule.afterRace
                ? t('workoutSplits.runner.afterRace', {
                    date: dayText(schedule.raceDay),
                    defaultValue:
                      'Your race on {{date}} is within three weeks, so the program starts after it.',
                  })
                : t('workoutSplits.runner.raceWeek', {
                    date: dayText(schedule.raceDay),
                    defaultValue:
                      'No strength in race week. Your race is on {{date}}.',
                  })}
          </Text>
        </View>
      ) : null}
    </>
  );
};

export default RunnerProgramOptions;
