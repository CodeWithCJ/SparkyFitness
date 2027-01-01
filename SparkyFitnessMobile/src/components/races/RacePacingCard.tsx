import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  formatRaceTime,
  raceCourseFits,
  racePaceSplits,
  type Race,
  type RacePacingStrategy,
  type UpdateRaceBody,
} from '@workspace/shared';
import BottomSheetPicker from '../BottomSheetPicker';
import SegmentedControl from '../SegmentedControl';
import Button from '../ui/Button';
import { useRacePlan } from '../../hooks/useRacePlan';
import { useRaceMutations } from '../../hooks/useRaces';
import { formatLocalizedNumber } from '../../localization';
import { useRoutes } from '../../services/routeService';
import {
  raceCourseNote,
  racePaceLabel,
  raceUnitLabel,
} from '../../utils/raceText';
import { formatRouteDistance } from '../../utils/routeDisplay';
import { distanceFromKm } from '../../utils/unitConversions';

/** A coming race's pacing plan: how to run it, and the time at each split. */
const RacePacingCard: React.FC<{
  race: Race;
  unit: 'km' | 'miles';
  onStart: () => void;
}> = ({ race, unit, onStart }) => {
  const { t } = useTranslation();
  const { routes } = useRoutes();
  const { update } = useRaceMutations();
  const { plan, courseMissing } = useRacePlan(race, unit);

  const save = (body: UpdateRaceBody) =>
    update.mutate(
      { id: race.id, body },
      {
        onError: () =>
          Toast.show({
            type: 'error',
            text1: t('races.saveFailed', {
              defaultValue: 'Could not save the race. Please try again.',
            }),
          }),
      }
    );

  const title = (
    <Text className="text-text-primary text-base font-semibold">
      {t('races.pacing.title', { defaultValue: 'Pacing plan' })}
    </Text>
  );
  if (!plan) {
    return (
      <View className="bg-surface rounded-xl p-4 mb-3">
        {title}
        <Text className="text-text-secondary text-sm mt-1">
          {race.goal_seconds && race.distance_km
            ? t('races.pacing.badGoal', {
                defaultValue:
                  'This goal time and distance do not make a running pace. Check both.',
              })
            : t('races.pacing.needsGoal', {
                defaultValue:
                  'Add a distance and a goal time to get a time for every split.',
              })}
        </Text>
      </View>
    );
  }

  // A server that predates pacing plans cannot keep these choices.
  const canChoose = race.pacing_strategy !== undefined;
  const courses = routes.filter(
    (route) =>
      route.id === race.pacing_route_id ||
      raceCourseFits(route.distanceM, plan.distanceMeters)
  );
  const note = raceCourseNote(t, plan.course, courseMissing);

  return (
    <View className="bg-surface rounded-xl p-4 mb-3" testID="race-pacing-card">
      {title}
      {canChoose ? (
        <>
          <View className="mt-3">
            <SegmentedControl<RacePacingStrategy>
              segments={[
                {
                  key: 'even',
                  label: t('races.pacing.even', {
                    defaultValue: 'Even effort',
                  }),
                },
                {
                  key: 'faster_finish',
                  label: t('races.pacing.fasterFinish', {
                    defaultValue: 'Faster finish',
                  }),
                },
              ]}
              activeKey={race.pacing_strategy ?? 'even'}
              onSelect={(pacing_strategy) => save({ pacing_strategy })}
            />
          </View>
          {courses.length > 0 ? (
            <View className="mt-3">
              <Text className="text-text-secondary text-xs mb-1">
                {t('races.pacing.course', { defaultValue: 'Course' })}
              </Text>
              <BottomSheetPicker<string>
                value={race.pacing_route_id ?? ''}
                title={t('races.pacing.course', { defaultValue: 'Course' })}
                options={[
                  {
                    label: t('races.pacing.flat', { defaultValue: 'Flat' }),
                    value: '',
                  },
                  ...courses.map((route) => ({
                    label: `${route.name} · ${formatRouteDistance(route.distanceM, unit)}`,
                    value: route.id,
                  })),
                ]}
                onSelect={(id) => save({ pacing_route_id: id || null })}
              />
            </View>
          ) : (
            <Text className="text-text-muted text-xs mt-3">
              {t('races.pacing.noCourse', {
                defaultValue:
                  'For hills, import the course as a GPX file under Routes.',
              })}
            </Text>
          )}
        </>
      ) : null}
      {note ? (
        <Text className="text-text-muted text-xs mt-2">{note}</Text>
      ) : null}
      <View className="flex-row mt-3 mb-1">
        <Text className="text-text-muted text-xs flex-1">
          {raceUnitLabel(t, unit)}
        </Text>
        <Text className="text-text-muted text-xs flex-1 text-right">
          {t('races.detail.pace', { defaultValue: 'Pace' })}
        </Text>
        <Text className="text-text-muted text-xs flex-1 text-right">
          {t('races.pacing.clock', { defaultValue: 'Race time' })}
        </Text>
      </View>
      {racePaceSplits(plan).map((split) => (
        <View key={split.endMeters} className="flex-row py-1">
          <Text className="text-text-primary text-sm flex-1">
            {formatLocalizedNumber(
              distanceFromKm(split.endMeters / 1000, unit),
              { maximumFractionDigits: 2 }
            )}
          </Text>
          <Text className="text-text-primary text-sm flex-1 text-right">
            {racePaceLabel(t, split.secondsPerKm, unit)}
          </Text>
          <Text className="text-text-primary text-sm flex-1 text-right font-semibold">
            {formatRaceTime(split.totalSeconds)}
          </Text>
        </View>
      ))}
      <View className="mt-3">
        <Button variant="outline" onPress={onStart}>
          {t('races.pacing.start', { defaultValue: 'Record with the pacer' })}
        </Button>
      </View>
    </View>
  );
};

export default RacePacingCard;
