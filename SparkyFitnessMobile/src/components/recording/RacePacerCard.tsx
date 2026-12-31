import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRaceTime } from '@workspace/shared';
import Button from '../ui/Button';
import { formatLocalizedNumber } from '../../localization';
import {
  pacerStateText,
  type RacePacerReading,
  type RecordingPacer,
} from '../../utils/racePacer';
import { racePaceLabel, raceUnitLabel } from '../../utils/raceText';
import { distanceFromKm } from '../../utils/unitConversions';

/** While recording a race: ahead or behind, the pace to run and the finish. */
const RacePacerCard: React.FC<{
  pacer: RecordingPacer;
  reading: RacePacerReading;
  unit: 'km' | 'miles';
  onMarker: (meters: number) => void;
}> = ({ pacer, reading, unit, onMarker }) => {
  const { t } = useTranslation();
  const { status, nextMarker } = reading;
  const done = pacer.doneSeconds;
  return (
    <View className="bg-surface rounded-xl p-4 mb-4" testID="race-pacer-card">
      <Text className="text-text-secondary text-xs">
        {t('recordActivity.pacer.goal', {
          name: pacer.raceName,
          time: formatRaceTime(pacer.plan.goalSeconds),
          defaultValue: '{{name}} · goal {{time}}',
        })}
      </Text>
      <Text
        className={`text-3xl font-bold mt-1 ${
          status.state === 'behind' ? 'text-text-warning' : 'text-text-primary'
        }`}
      >
        {pacerStateText(t, status)}
      </Text>
      <Text className="text-text-secondary text-sm mt-1">
        {done !== undefined
          ? t('recordActivity.pacer.done', {
              time: formatRaceTime(done),
              defaultValue: 'Race distance done in {{time}} by GPS',
            })
          : [
              t('recordActivity.pacer.target', {
                pace: racePaceLabel(t, status.targetSecondsPerKm, unit),
                defaultValue: 'Run {{pace}}',
              }),
              status.projectedSeconds !== null
                ? t('recordActivity.pacer.projected', {
                    time: formatRaceTime(status.projectedSeconds),
                    defaultValue: 'finish about {{time}}',
                  })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
      </Text>
      {nextMarker !== null ? (
        <View className="mt-3">
          <Button variant="outline" onPress={() => onMarker(nextMarker)}>
            {t('recordActivity.pacer.marker', {
              distance: `${formatLocalizedNumber(
                Math.round(distanceFromKm(nextMarker / 1000, unit))
              )} ${raceUnitLabel(t, unit)}`,
              defaultValue: 'I am at the {{distance}} marker',
            })}
          </Button>
        </View>
      ) : null}
    </View>
  );
};

export default RacePacerCard;
