import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { PowerCurveResponse } from '@workspace/shared';
import PowerCurveChart from './PowerCurveChart';
import { formatLocalizedNumber } from '../../localization';
import {
  POWER_CURVE_KEY_DURATIONS,
  powerDurationLabel,
} from '../../utils/powerCurveFormat';

interface RidePowerCurveCardProps {
  /** This ride's id, to tell when it holds a best itself. */
  activityId: string;
  durations: readonly number[];
  /** This ride's best power per duration, lined up with `durations`. */
  curve: readonly (number | null)[];
  /** The person's recent bests; the comparison is left out while missing. */
  bests: PowerCurveResponse | undefined;
}

/**
 * One ride's power curve against the person's best over the last 90 days,
 * with the 5 s, 1 min, 5 min and 20 min figures side by side.
 */
const RidePowerCurveCard: React.FC<RidePowerCurveCardProps> = ({
  activityId,
  durations,
  curve,
  bests,
}) => {
  const { t } = useTranslation();
  const [rideColor, bestColor] = useCSSVariable([
    '--color-cat-amber',
    '--color-text-muted',
  ]) as [string, string];

  // The server's durations may differ from an older or newer app's; line the
  // bests up with this ride's by length.
  const bestFor = (seconds: number) => {
    if (!bests) return null;
    const index = bests.durations.indexOf(seconds);
    return index < 0 ? null : (bests.recent[index] ?? null);
  };
  const watts = (value: number | null | undefined) =>
    value == null
      ? '–'
      : t('powerCurve.watts', {
          defaultValue: '{{value}} W',
          value: formatLocalizedNumber(value),
        });
  const bestLabel = t('powerCurve.yourBest', {
    defaultValue: 'Your best, {{days}} days',
    days: bests?.days ?? 90,
  });

  return (
    <View testID="ride-power-curve">
      <PowerCurveChart
        durations={durations}
        series={[
          {
            label: t('powerCurve.thisRide', { defaultValue: 'This ride' }),
            color: rideColor,
            values: curve,
          },
          {
            label: bestLabel,
            color: bestColor,
            values: durations.map((seconds) => bestFor(seconds)?.watts ?? null),
          },
        ]}
      />
      {POWER_CURVE_KEY_DURATIONS.map((seconds) => {
        const index = durations.indexOf(seconds);
        const value = index < 0 ? null : curve[index];
        if (value == null) return null;
        const best = bestFor(seconds);
        // The ride's points and the server's bests refresh separately. When
        // they name this ride but disagree on the wattage (a resync landed
        // between them), the comparison is withheld rather than mislabelled.
        const sameRide = best?.activityId === activityId;
        const isBest = sameRide && best?.watts === value;
        const stale = sameRide && !isBest;
        return (
          <View
            key={seconds}
            className="flex-row items-center py-1.5 border-t border-border-subtle mt-1"
            testID={`ride-power-row-${seconds}`}
          >
            <Text className="text-text-primary text-sm flex-1">
              {powerDurationLabel(t, seconds)}
            </Text>
            <Text className="text-text-primary text-sm font-semibold flex-1 text-right">
              {watts(value)}
            </Text>
            <Text className="text-text-secondary text-xs flex-1 text-right">
              {isBest
                ? t('powerCurve.isBest', {
                    defaultValue: 'Best in {{days}} days',
                    days: bests?.days ?? 90,
                  })
                : best && !stale
                  ? t('powerCurve.bestIs', {
                      defaultValue: 'Best {{value}}',
                      value: watts(best.watts),
                    })
                  : ''}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

export default RidePowerCurveCard;
