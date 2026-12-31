import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  formatRaceTime,
  type Race,
  type RacePacePlan,
} from '@workspace/shared';
import BottomSheetPicker from '../BottomSheetPicker';
import RecordingSwitchRow from './RecordingSwitchRow';
import {
  raceCourseNote,
  raceDistanceText,
  raceName,
} from '../../utils/raceText';

/** Before Start: follow a race's pacing plan while recording it. */
const RacePacerSetup: React.FC<{
  races: Race[];
  race: Race;
  plan: RacePacePlan | null;
  courseMissing: boolean;
  unit: 'km' | 'miles';
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onRace: (id: string) => void;
}> = ({
  races,
  race,
  plan,
  courseMissing,
  unit,
  enabled,
  onEnabledChange,
  onRace,
}) => {
  const { t } = useTranslation();
  const label = (item: Race) =>
    [
      raceName(t, item),
      item.distance_km ? raceDistanceText(t, item.distance_km, unit) : null,
      item.goal_seconds ? formatRaceTime(item.goal_seconds) : null,
    ]
      .filter(Boolean)
      .join(' · ');
  const note = plan ? raceCourseNote(t, plan.course, courseMissing) : null;
  return (
    <>
      <RecordingSwitchRow
        testID="race-pacer-switch"
        title={t('recordActivity.pacer.title', { defaultValue: 'Race pacer' })}
        description={t('recordActivity.pacer.description', {
          defaultValue:
            'Shows how far ahead or behind your goal time you are. The race clock never stops, so auto-pause is off.',
        })}
        value={enabled}
        onValueChange={onEnabledChange}
      />
      {enabled ? (
        <View className="bg-surface rounded-xl p-4 mt-2">
          {races.length > 1 ? (
            <BottomSheetPicker<string>
              value={race.id}
              title={t('races.unnamed', { defaultValue: 'Race' })}
              options={races.map((item) => ({
                label: label(item),
                value: item.id,
              }))}
              onSelect={onRace}
            />
          ) : (
            <Text className="text-text-primary text-sm">{label(race)}</Text>
          )}
          {note ? (
            <Text className="text-text-muted text-xs mt-2">{note}</Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
};

export default RacePacerSetup;
