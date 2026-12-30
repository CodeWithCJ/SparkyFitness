import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  buildSeasonPlan,
  RACE_DISTANCES,
  RACE_LEVELS,
  seasonBlocksInput,
  toggleTrainingDay,
  type CreateSeasonPlanBody,
  type RaceDistance,
  type RaceLevel,
  type SeasonBlock,
  type SeasonPlanResponse,
} from '@workspace/shared';
import CalendarSheet, { type CalendarSheetRef } from '../CalendarSheet';
import Button from '../ui/Button';
import { formatLocalizedNumber } from '../../localization';
import { formatDayLabel } from '../../utils/dayLabel';
import {
  RaceChip,
  raceDistanceLabel,
  raceLevelLabel,
  WeekdayCircles,
} from './RaceFormParts';
import SeasonBlocksEditor from './SeasonBlocksEditor';

interface Props {
  plan: SeasonPlanResponse;
  /** The run days of the program being followed, to start from. */
  runDays: readonly number[];
  /** Today in the account's timezone. */
  today: string;
  saving: boolean;
  onSave: (body: CreateSeasonPlanBody) => void;
  /** Absent when there is no season to go back to. */
  onCancel?: () => void;
}

const Heading: React.FC<{ children: string }> = ({ children }) => (
  <Text className="text-text-primary text-sm font-semibold mt-4 mb-2">
    {children}
  </Text>
);

/** The race and the days to train, with the blocks they lead to. */
const SeasonPlanForm: React.FC<Props> = ({
  plan: { season, defaults, lifting_plan },
  runDays: programDays,
  today,
  saving,
  onSave,
  onCancel,
}) => {
  const { t } = useTranslation();
  const calendarRef = useRef<CalendarSheetRef>(null);
  const race = season?.blocks.at(-1);
  const [distance, setDistance] = useState<RaceDistance>(
    season?.race_distance ?? defaults.race_distance ?? '10k'
  );
  const [level, setLevel] = useState<RaceLevel>(
    defaults.level ?? season?.level ?? 'some'
  );
  const [raceDay, setRaceDay] = useState(
    season && season.race_date > today
      ? season.race_date
      : (defaults.race_date ?? addDays(today, 7 * 20))
  );
  const [runDays, setRunDays] = useState<number[]>([
    ...(race?.run_days ?? (programDays.length > 1 ? programDays : [0, 2, 4])),
  ]);
  const [liftingDays, setLiftingDays] = useState<number[]>([
    ...(race?.lifting_days ?? lifting_plan?.training_days ?? []),
  ]);
  // The blocks as the person changed them; null while they are the suggested
  // ones. They belong to the answers above, so another answer drops them.
  const [edited, setEdited] = useState<SeasonBlock[] | null>(null);
  const answer =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setEdited(null);
    };
  const preview = buildSeasonPlan({ distance, level, raceDay, today, runDays });

  return (
    <View testID="season-form">
      <Text className="text-text-secondary text-sm">
        {t('runPrograms.season.intro', {
          defaultValue:
            'Training for a race? Sparky works back from race day and lines up the programs that get you there, one after the other.',
        })}
      </Text>
      <Heading>
        {t('runPrograms.race.distanceLabel', { defaultValue: 'Distance' })}
      </Heading>
      <View className="flex-row flex-wrap">
        {RACE_DISTANCES.map((id) => (
          <RaceChip
            key={id}
            label={raceDistanceLabel(t, id)}
            selected={distance === id}
            onPress={() => answer(setDistance)(id)}
            testID={`season-distance-${id}`}
          />
        ))}
      </View>
      <Heading>
        {t('runPrograms.race.dayLabel', { defaultValue: 'Race day' })}
      </Heading>
      <Button
        variant="outline"
        onPress={() => calendarRef.current?.present()}
        testID="season-race-day"
      >
        {formatDayLabel(raceDay, 'long')}
      </Button>
      <Heading>
        {t('runPrograms.race.levelLabel', {
          defaultValue: 'How much do you run now?',
        })}
      </Heading>
      <View className="flex-row flex-wrap">
        {RACE_LEVELS.map((id) => (
          <RaceChip
            key={id}
            label={raceLevelLabel(t, id)}
            selected={level === id}
            onPress={() => answer(setLevel)(id)}
            testID={`season-level-${id}`}
          />
        ))}
      </View>
      <Heading>
        {t('runPrograms.season.runDays', { defaultValue: 'Run days' })}
      </Heading>
      <WeekdayCircles
        days={runDays}
        onToggle={(day) => answer(setRunDays)(toggleTrainingDay(runDays, day))}
        testID="season-run-day"
        label={t('runPrograms.season.runDays', { defaultValue: 'Run days' })}
      />
      <Text className="text-text-muted text-xs mt-2">
        {t('runPrograms.season.runDaysHint', {
          defaultValue:
            'The weekday of your race is always added, so your long runs land on it.',
        })}
      </Text>
      {lifting_plan ? (
        <>
          <Heading>
            {t('runPrograms.season.liftingDays', {
              defaultValue: 'Lifting days',
            })}
          </Heading>
          <WeekdayCircles
            days={liftingDays}
            onToggle={(day) =>
              setLiftingDays((days) => toggleTrainingDay(days, day))
            }
            testID="season-lifting-day"
            label={t('runPrograms.season.liftingDays', {
              defaultValue: 'Lifting days',
            })}
          />
          <Text className="text-text-muted text-xs mt-2">
            {t('runPrograms.season.liftingDaysHint', {
              plan: lifting_plan.name,
              defaultValue:
                'Set on {{plan}} when a block starts. After saving you can pick other days for each block.',
            })}
          </Text>
        </>
      ) : null}

      <View className="bg-surface rounded-xl p-4 mt-4" testID="season-preview">
        {preview.problem === 'tooFewDays' ? (
          <Text className="text-text-secondary text-sm">
            {t('runPrograms.race.tooFewDays', {
              defaultValue: 'Pick at least two days to run.',
            })}
          </Text>
        ) : preview.problem === 'tooShort' ? (
          <Text className="text-text-secondary text-sm">
            {t('runPrograms.season.tooShort', {
              weeks: formatLocalizedNumber(preview.minWeeks),
              date: formatDayLabel(preview.earliestRaceDay, 'long'),
              defaultValue:
                'There is not enough time to get ready: this race takes at least {{weeks}} weeks from where you are. The earliest race day is {{date}}.',
            })}
          </Text>
        ) : (
          <>
            <SeasonBlocksEditor
              blocks={edited ?? preview.blocks}
              frame={{ distance, level, raceDay, from: today }}
              onChange={setEdited}
            />
            {edited ? (
              <Button
                variant="ghost"
                onPress={() => setEdited(null)}
                testID="season-suggested"
              >
                {t('runPrograms.season.suggested', {
                  defaultValue: 'Back to the suggested plan',
                })}
              </Button>
            ) : null}
          </>
        )}
      </View>
      {season ? (
        <Text className="text-text-muted text-xs mt-2">
          {t('runPrograms.season.replaces', {
            defaultValue:
              'Saving replaces your season plan. The program you are following keeps running until you start a block.',
          })}
        </Text>
      ) : null}
      <View className="mt-4">
        <Button
          variant="primary"
          disabled={preview.problem !== null}
          loading={saving}
          onPress={() =>
            onSave({
              race_date: raceDay,
              race_distance: distance,
              level,
              run_days: runDays,
              ...(lifting_plan && { lifting_days: liftingDays }),
              ...(edited && { blocks: seasonBlocksInput(edited) }),
            })
          }
          testID="season-save"
        >
          {t('runPrograms.season.save', { defaultValue: 'Save season plan' })}
        </Button>
      </View>
      {onCancel ? (
        <View className="mt-2">
          <Button variant="ghost" onPress={onCancel} testID="season-cancel">
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
        </View>
      ) : null}
      <CalendarSheet
        ref={calendarRef}
        selectedDate={raceDay}
        onSelectDate={answer(setRaceDay)}
      />
    </View>
  );
};

export default SeasonPlanForm;
