import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  CYCLING_POWER_ZONE_COLORS,
  MAX_CYCLING_FTP_WATTS,
  MIN_CYCLING_FTP_WATTS,
  computeTimeInCyclingPowerZones,
  cyclingIntensity,
  cyclingPowerZoneFloors,
  cyclingTestResult,
  estimateCyclingFtp,
  resolveCyclingFtp,
  summarizeCyclingPower,
  wattsPerKilogram,
  type CyclingPowerSummary,
  type PowerSample,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../../localization';
import { usePreferences } from '../../hooks/usePreferences';
import { usePowerCurve } from '../../hooks/usePowerCurve';
import { useLatestMeasurementsOnOrBefore } from '../../hooks/useMeasurements';
import { formatDateWithYear } from '../../utils/dayLabel';
import CyclingFtpTest from './CyclingFtpTest';
import { PowerStat, PowerThresholdEditor, PowerZoneList } from './PowerParts';

interface CyclingPowerCardProps {
  points: readonly PowerSample[];
  /** The ride's day (YYYY-MM-DD), for the weight that applied then. */
  entryDate: string;
}

const RideCard: React.FC<
  CyclingPowerCardProps & { summary: CyclingPowerSummary }
> = ({ points, entryDate, summary }) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const setWatts = preferences?.cycling_ftp_watts ?? null;
  // An older server has no such setting, and would drop a save without a word.
  // Until the preferences have loaded, support is unknown: offer no save.
  const canSave = !!preferences && 'cycling_ftp_watts' in preferences;
  const { data: powerBests } = usePowerCurve();
  const { latestMeasurements } = useLatestMeasurementsOnOrBefore({
    date: entryDate,
  });
  const testResult = useMemo(() => cyclingTestResult(points), [points]);
  const resolved = resolveCyclingFtp(setWatts, estimateCyclingFtp(powerBests));
  const ftp = resolved?.watts ?? null;
  const zones = ftp ? computeTimeInCyclingPowerZones(points, ftp) : null;
  const intensity = cyclingIntensity(summary.normalizedWatts, ftp);
  const perKg = wattsPerKilogram(
    summary.averageWatts,
    Number(latestMeasurements?.weight ?? 0)
  );

  const watts = (value: number) =>
    t('exerciseStatistics.runPower.watts', {
      value: formatLocalizedNumber(value),
      defaultValue: '{{value}} W',
    });
  const twoPlaces = (value: number) =>
    formatLocalizedNumber(value, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="cycling-power-card"
    >
      <Text className="text-text-primary text-base font-bold mb-3">
        {t('exerciseStatistics.ridePower.title', {
          defaultValue: 'Cycling Power',
        })}
      </Text>
      <View className="flex-row flex-wrap mb-2">
        <PowerStat
          testID="ride-power-average"
          label={t('exerciseStatistics.runPower.average', {
            defaultValue: 'Average',
          })}
          value={watts(summary.averageWatts)}
        />
        <PowerStat
          testID="ride-power-max"
          label={t('exerciseStatistics.runPower.max', { defaultValue: 'Max' })}
          value={watts(summary.maxWatts)}
        />
        {summary.normalizedWatts !== null ? (
          <PowerStat
            testID="ride-power-normalized"
            label={t('exerciseStatistics.runPower.normalized', {
              defaultValue: 'Normalized',
            })}
            value={watts(summary.normalizedWatts)}
          />
        ) : null}
        {intensity !== null ? (
          <PowerStat
            testID="ride-power-intensity"
            label={t('exerciseStatistics.ridePower.intensity', {
              defaultValue: 'Intensity',
            })}
            value={twoPlaces(intensity)}
          />
        ) : null}
        {perKg !== null ? (
          <PowerStat
            testID="ride-power-per-kg"
            label={t('exerciseStatistics.ridePower.wattsPerKg', {
              defaultValue: 'Average power to weight',
            })}
            value={t('exerciseStatistics.ridePower.wattsPerKgValue', {
              value: twoPlaces(perKg),
              defaultValue: '{{value}} W/kg',
            })}
          />
        ) : null}
      </View>

      {zones && ftp ? (
        <View className="mt-2" testID="ride-power-zones">
          <Text className="text-text-primary text-sm font-semibold">
            {t('exerciseStatistics.runPower.zones', {
              defaultValue: 'Power zones',
            })}
          </Text>
          <Text className="text-text-muted text-xs mb-2.5">
            {resolved?.source === 'estimated'
              ? t('exerciseStatistics.ridePower.zonesBasis', {
                  value: formatLocalizedNumber(ftp),
                  date: formatDateWithYear(resolved.entryDate),
                  defaultValue:
                    'Zones from a threshold power of {{value}} W, estimated as 95% of your best 20 minutes in the last 90 days (ridden {{date}}).',
                })
              : t('exerciseStatistics.ridePower.zonesBasisSet', {
                  value: formatLocalizedNumber(ftp),
                  defaultValue:
                    'Zones from your threshold power of {{value}} W.',
                })}
          </Text>
          <PowerZoneList
            seconds={zones}
            floors={cyclingPowerZoneFloors(ftp)}
            colors={CYCLING_POWER_ZONE_COLORS}
          />
        </View>
      ) : (
        <Text className="text-text-muted text-xs" testID="ride-power-no-ftp">
          {t('exerciseStatistics.ridePower.noThreshold', {
            defaultValue:
              'Power zones need your threshold power. Set it, or record a ride with 20 minutes of power.',
          })}
        </Text>
      )}
      {canSave ? (
        <PowerThresholdEditor
          field="cycling_ftp_watts"
          testID="ride-power-ftp"
          setWatts={setWatts}
          min={MIN_CYCLING_FTP_WATTS}
          max={MAX_CYCLING_FTP_WATTS}
          inputLabel={t('exerciseStatistics.ridePower.threshold', {
            defaultValue: 'Threshold power (FTP)',
          })}
          setLabel={t('exerciseStatistics.ridePower.setThreshold', {
            defaultValue: 'Set my threshold power',
          })}
          changeLabel={t('exerciseStatistics.ridePower.changeThreshold', {
            defaultValue: 'Change my threshold power',
          })}
          failureMessage={t('exerciseStatistics.ridePower.saveFailed', {
            defaultValue: 'Could not save threshold power.',
          })}
        />
      ) : null}
      <CyclingFtpTest
        result={testResult}
        setWatts={setWatts}
        canSave={canSave}
      />
    </View>
  );
};

/**
 * Power for one ride: average, normalized power, intensity, power to weight
 * and, with a threshold, time in seven power zones. Renders nothing, and
 * fetches nothing, for a ride with under a minute of power.
 */
const CyclingPowerCard: React.FC<CyclingPowerCardProps> = ({
  points,
  entryDate,
}) => {
  const summary = useMemo(() => summarizeCyclingPower(points), [points]);
  return summary ? (
    <RideCard points={points} entryDate={entryDate} summary={summary} />
  ) : null;
};

export default CyclingPowerCard;
