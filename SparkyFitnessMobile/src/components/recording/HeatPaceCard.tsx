import React from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { convertTemperature, type TemperatureUnit } from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';
import { useTemperatureUnit } from '../../hooks/useTemperatureUnit';
import type { HeatConditions } from '../../hooks/useHeatConditions';
import RecordingSwitchRow from './RecordingSwitchRow';

export const degrees = (
  t: TFunction,
  celsius: number,
  unit: TemperatureUnit
): string => {
  const value = formatLocalizedNumber(
    Math.round(convertTemperature(celsius, unit))
  );
  return unit === 'fahrenheit'
    ? t('exerciseStatistics.cardio.degreesF', {
        defaultValue: '{{value}}°F',
        value,
      })
    : t('exerciseStatistics.cardio.degreesC', {
        defaultValue: '{{value}}°C',
        value,
      });
};

/**
 * The Record screen's heat line: how hot and humid it is where the phone last
 * was and how much slower the pace ranges are for it, with a switch to leave
 * them as set for this run. Above the chart's top line it says to run by heart
 * rate or effort instead, and with the switch on the run has no pace targets.
 * Renders nothing on a day that needs no change.
 */
const HeatPaceCard: React.FC<{
  heat: HeatConditions;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}> = ({ heat, enabled, onEnabledChange }) => {
  const { t } = useTranslation();
  const unit = useTemperatureUnit();
  const { adjustment } = heat;
  if (adjustment.kind === 'adjust' && adjustment.percent <= 0) return null;
  const temperature = degrees(t, heat.temperatureCelsius, unit);
  const dewPoint = degrees(t, heat.dewPointCelsius, unit);
  const description =
    adjustment.kind === 'noPaceTargets'
      ? enabled
        ? t('recordActivity.heat.tooHot', {
            temperature,
            dewPoint,
            defaultValue:
              'Too hot and humid for pace targets ({{temperature}}, dew point {{dewPoint}}): run by heart rate or effort, or move the run to a cooler time. Pace targets are off for this run.',
          })
        : t('recordActivity.heat.tooHotKept', {
            temperature,
            dewPoint,
            defaultValue:
              'Too hot and humid for pace targets ({{temperature}}, dew point {{dewPoint}}): run by heart rate or effort, or move the run to a cooler time.',
          })
      : enabled
        ? t('recordActivity.heat.slower', {
            temperature,
            dewPoint,
            percent: formatLocalizedNumber(adjustment.percent),
            defaultValue:
              'Hot and humid ({{temperature}}, dew point {{dewPoint}}): pace ranges {{percent}}% slower',
          })
        : t('recordActivity.heat.asSet', {
            temperature,
            dewPoint,
            defaultValue:
              'Hot and humid ({{temperature}}, dew point {{dewPoint}}): pace ranges as you set them',
          });
  return (
    <RecordingSwitchRow
      testID="heat-pace-switch"
      title={t('recordActivity.heat.title', {
        defaultValue: 'Adjust for heat',
      })}
      description={description}
      value={enabled}
      onValueChange={onEnabledChange}
    />
  );
};

export default HeatPaceCard;
