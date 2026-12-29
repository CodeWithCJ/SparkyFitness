import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { TFunction } from 'i18next';
import type {
  RaceDistance,
  RaceLevel,
  StartSeasonBlockBody,
} from '@workspace/shared';
import { weekdayLabel } from '../../utils/weekdayLabel';

/** What planning a race and planning a season both ask for. */

export const RaceChip: React.FC<{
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

/** One circle per weekday, Monday first; any number can be on. */
export const WeekdayCircles: React.FC<{
  days: readonly number[];
  onToggle: (day: number) => void;
  /** Followed by the weekday, 0 = Sunday. */
  testID: string;
  /** What the days are for, read before each weekday. */
  label?: string;
}> = ({ days, onToggle, testID, label }) => (
  <View className="flex-row">
    {[1, 2, 3, 4, 5, 6, 0].map((day) => (
      <Pressable
        key={day}
        onPress={() => onToggle(day)}
        accessibilityRole="button"
        accessibilityLabel={[label, weekdayLabel(day, 'long')]
          .filter(Boolean)
          .join(': ')}
        accessibilityState={{ selected: days.includes(day) }}
        className={`w-10 h-10 mr-1 rounded-full items-center justify-center ${
          days.includes(day) ? 'bg-accent-primary' : 'bg-raised'
        }`}
        testID={`${testID}-${day}`}
      >
        <Text
          className={days.includes(day) ? 'text-white' : 'text-text-primary'}
        >
          {weekdayLabel(day, 'narrow')}
        </Text>
      </Pressable>
    ))}
  </View>
);

export function raceDistanceLabel(t: TFunction, id: RaceDistance): string {
  switch (id) {
    case '5k':
      return t('runPrograms.race.distance.5k', { defaultValue: '5K' });
    case '10k':
      return t('runPrograms.race.distance.10k', { defaultValue: '10K' });
    case 'half':
      return t('runPrograms.race.distance.half', {
        defaultValue: 'Half marathon',
      });
    default:
      return t('runPrograms.race.distance.marathon', {
        defaultValue: 'Marathon',
      });
  }
}

export function raceLevelLabel(t: TFunction, id: RaceLevel): string {
  switch (id) {
    case 'new':
      return t('runPrograms.race.level.new', {
        defaultValue: 'New to running',
      });
    case 'some':
      return t('runPrograms.race.level.some', {
        defaultValue: 'Run a little',
      });
    case 'regular':
      return t('runPrograms.race.level.regular', {
        defaultValue: 'Run regularly',
      });
    default:
      return t('runPrograms.race.level.experienced', {
        defaultValue: 'Experienced',
      });
  }
}

/** What a race plan and its workouts are called. */
export function racePlanTitles(
  t: TFunction,
  distance: RaceDistance
): NonNullable<StartSeasonBlockBody['titles']> {
  const label = raceDistanceLabel(t, distance);
  return {
    plan: t('runPrograms.race.planName', {
      label,
      defaultValue: '{{label}} race plan',
    }).slice(0, 60),
    easy: t('runPrograms.race.title.easy', { defaultValue: 'Easy run' }),
    long: t('runPrograms.race.title.long', { defaultValue: 'Long run' }),
    tempo: t('runPrograms.race.title.tempo', { defaultValue: 'Tempo run' }),
    intervals: t('runPrograms.race.title.intervals', {
      defaultValue: 'Intervals',
    }),
    shakeout: t('runPrograms.race.title.shakeout', {
      defaultValue: 'Shake-out run',
    }),
    race: t('runPrograms.race.title.race', {
      label,
      defaultValue: 'Race day: {{label}}',
    }).slice(0, 40),
  };
}
