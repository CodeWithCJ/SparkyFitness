import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  HEART_RATE_ZONE_COLORS,
  computeTimeInPowerZones,
  MAX_CRITICAL_POWER_WATTS,
  MIN_CRITICAL_POWER_WATTS,
  resolveCriticalPower,
  runSensorSeries,
  runningPowerZoneFloors,
  summarizeRunningPower,
  type RunSensorPoint,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';
import RunSeriesChart from './RunSeriesChart';
import { usePreferences } from '../../hooks/usePreferences';
import { PowerStat, PowerThresholdEditor, PowerZoneList } from './PowerParts';

interface RunningPowerCardProps {
  points: readonly RunSensorPoint[];
}

/**
 * Power for one run: average, normalized power, how even the effort was and,
 * once the run holds a hard 20 minutes, time in five power zones. Renders
 * nothing for a run with under a minute of power.
 */
const RunningPowerCard: React.FC<RunningPowerCardProps> = ({ points }) => {
  const { t } = useTranslation();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];

  const summary = useMemo(() => summarizeRunningPower(points), [points]);
  const { preferences } = usePreferences();
  const setWatts = preferences?.running_critical_power_watts ?? null;
  const resolved = useMemo(
    () => resolveCriticalPower(setWatts, points),
    [setWatts, points]
  );
  const criticalPower = resolved?.watts ?? null;
  const zones = useMemo(
    () =>
      criticalPower ? computeTimeInPowerZones(points, criticalPower) : null,
    [points, criticalPower]
  );
  const floors = useMemo(
    () => (criticalPower ? runningPowerZoneFloors(criticalPower) : []),
    [criticalPower]
  );
  const series = useMemo(() => runSensorSeries(points, 'power'), [points]);

  if (!summary) return null;

  const watts = (value: number) =>
    t('exerciseStatistics.runPower.watts', {
      value: formatLocalizedNumber(value),
      defaultValue: '{{value}} W',
    });
  const totalZoneSeconds = zones?.reduce((sum, s) => sum + s, 0) ?? 0;

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="running-power-card"
    >
      <Text className="text-text-primary text-base font-bold mb-3">
        {t('exerciseStatistics.runPower.title', {
          defaultValue: 'Running Power',
        })}
      </Text>
      <View className="flex-row flex-wrap mb-2">
        <PowerStat
          testID="run-power-average"
          label={t('exerciseStatistics.runPower.average', {
            defaultValue: 'Average',
          })}
          value={watts(summary.averageWatts)}
        />
        <PowerStat
          testID="run-power-max"
          label={t('exerciseStatistics.runPower.max', { defaultValue: 'Max' })}
          value={watts(summary.maxWatts)}
        />
        {summary.normalizedWatts !== null ? (
          <PowerStat
            testID="run-power-normalized"
            label={t('exerciseStatistics.runPower.normalized', {
              defaultValue: 'Normalized',
            })}
            value={watts(summary.normalizedWatts)}
          />
        ) : null}
        {summary.variabilityIndex !== null ? (
          <PowerStat
            testID="run-power-variability"
            label={t('exerciseStatistics.runPower.variability', {
              defaultValue: 'Variability index',
            })}
            value={formatLocalizedNumber(summary.variabilityIndex, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          />
        ) : null}
        {summary.decouplingPercent !== null ? (
          <PowerStat
            testID="run-power-decoupling"
            label={t('exerciseStatistics.runPower.decoupling', {
              defaultValue: 'Power to heart rate drift',
            })}
            value={t('exerciseStatistics.runPower.percent', {
              value: formatLocalizedNumber(summary.decouplingPercent, {
                maximumFractionDigits: 1,
              }),
              defaultValue: '{{value}}%',
            })}
          />
        ) : null}
      </View>

      {series.length >= 2 ? (
        <RunSeriesChart
          data={series}
          color={accent}
          xAxisCaption={t('exerciseStatistics.cardio.minutesAxis', {
            defaultValue: 'Minutes from start',
          })}
        />
      ) : null}

      {zones && criticalPower && totalZoneSeconds > 0 ? (
        <View className="mt-4" testID="run-power-zones">
          <Text className="text-text-primary text-sm font-semibold">
            {t('exerciseStatistics.runPower.zones', {
              defaultValue: 'Power zones',
            })}
          </Text>
          <Text className="text-text-muted text-xs mb-2.5">
            {resolved?.source === 'set'
              ? t('exerciseStatistics.runPower.zonesBasisSet', {
                  value: formatLocalizedNumber(criticalPower),
                  defaultValue:
                    'Zones from your critical power of {{value}} W.',
                })
              : t('exerciseStatistics.runPower.zonesBasis', {
                  value: formatLocalizedNumber(criticalPower),
                  defaultValue:
                    'Zones from a critical power of {{value}} W, estimated as 95% of this run’s best 20 minutes. An easy run under-estimates it, so read zones from a hard effort.',
                })}
          </Text>
          <PowerZoneList
            seconds={zones}
            floors={floors}
            colors={HEART_RATE_ZONE_COLORS}
          />
        </View>
      ) : null}
      <PowerThresholdEditor
        field="running_critical_power_watts"
        testID="run-power-critical-power"
        setWatts={setWatts}
        min={MIN_CRITICAL_POWER_WATTS}
        max={MAX_CRITICAL_POWER_WATTS}
        inputLabel={t('exerciseStatistics.runPower.criticalPower', {
          defaultValue: 'Critical power',
        })}
        setLabel={t('exerciseStatistics.runPower.setCriticalPower', {
          defaultValue: 'Set my critical power',
        })}
        changeLabel={t('exerciseStatistics.runPower.changeCriticalPower', {
          defaultValue: 'Change my critical power',
        })}
        failureMessage={t('exerciseStatistics.runPower.saveFailed', {
          defaultValue: 'Could not save critical power.',
        })}
      />
    </View>
  );
};

export default RunningPowerCard;
