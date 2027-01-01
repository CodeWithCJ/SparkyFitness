import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatLocalizedNumber } from '../../localization';
import {
  formatClock,
  formatPace,
  paceSecondsPerUnit,
} from '../../utils/gpsRecording';
import type { LapType } from '@workspace/shared';
import type { LapRow } from '../../utils/activityLaps';
import { formatSpeedNumber, speedFromPace } from '../../utils/rideSpeed';

const TABULAR = { fontVariant: ['tabular-nums' as const] };

interface LapsTableProps {
  laps: readonly LapRow[];
  /** Metres in one km or mile. */
  unitMeters: number;
  /** The distance unit for the column header: "km" or "mi". */
  distanceUnitLabel: string;
  /** The pace unit for the column header: "/km" or "/mi". */
  paceUnitLabel: string;
  /** A ride: the column is speed, headed by `paceUnitLabel` as its unit. */
  asSpeed?: boolean;
  /** The lap highlighted on the charts, or null. */
  selectedLap: number | null;
  onSelectLap: (index: number | null) => void;
}

/**
 * The workout's own laps (from the watch, not cut per km): distance, time,
 * pace and average heart rate. Tapping a lap highlights it on the charts;
 * tapping it again clears it. Columns with no value in any lap are left out.
 */
const LapsTable: React.FC<LapsTableProps> = ({
  laps,
  unitMeters,
  distanceUnitLabel,
  paceUnitLabel,
  asSpeed = false,
  selectedLap,
  onSelectLap,
}) => {
  const { t } = useTranslation();
  const showDistance = laps.some((lap) => lap.distanceMeters != null);
  const showHeartRate = laps.some((lap) => lap.avgHeartRate != null);
  // Every lap of a plain run is an active one, which says nothing.
  const showLapType = laps.some(
    (lap) => lap.lapType != null && lap.lapType !== 'active'
  );
  const lapColumn = showLapType ? 'w-24' : 'w-10';
  const lapTypeLabels: Record<LapType, string> = {
    warmup: t('exerciseStatistics.cardio.lapsTable.type.warmup', {
      defaultValue: 'Warm-up',
    }),
    active: t('exerciseStatistics.cardio.lapsTable.type.active', {
      defaultValue: 'Active',
    }),
    recovery: t('exerciseStatistics.cardio.lapsTable.type.recovery', {
      defaultValue: 'Recovery',
    }),
    rest: t('exerciseStatistics.cardio.lapsTable.type.rest', {
      defaultValue: 'Rest',
    }),
    cooldown: t('exerciseStatistics.cardio.lapsTable.type.cooldown', {
      defaultValue: 'Cool-down',
    }),
  };

  return (
    <View testID="laps-table">
      <View className="flex-row items-center pb-2 border-b border-border-subtle">
        <Text className={`text-text-muted text-xs ${lapColumn}`}>
          {t('exerciseStatistics.cardio.lapsTable.lap', {
            defaultValue: 'Lap',
          })}
        </Text>
        {showDistance ? (
          <Text className="flex-1 text-right text-text-muted text-xs">
            {t('exerciseStatistics.cardio.lapsTable.distanceIn', {
              unit: distanceUnitLabel,
              defaultValue: 'Dist ({{unit}})',
            })}
          </Text>
        ) : null}
        <Text className="flex-1 text-right text-text-muted text-xs">
          {t('exerciseStatistics.cardio.lapsTable.time', {
            defaultValue: 'Time',
          })}
        </Text>
        {showDistance ? (
          <Text className="flex-1 text-right text-text-muted text-xs">
            {asSpeed
              ? paceUnitLabel
              : t('exerciseStatistics.cardio.lapsTable.paceIn', {
                  unit: paceUnitLabel,
                  defaultValue: 'Pace ({{unit}})',
                })}
          </Text>
        ) : null}
        {showHeartRate ? (
          <Text className="w-12 text-right text-text-muted text-xs">
            {t('exerciseStatistics.cardio.lapsTable.hr', {
              defaultValue: 'HR',
            })}
          </Text>
        ) : null}
      </View>
      {laps.map((lap) => {
        const selected = lap.index === selectedLap;
        const pace =
          lap.distanceMeters != null
            ? paceSecondsPerUnit(
                lap.distanceMeters,
                lap.durationSeconds,
                unitMeters
              )
            : null;
        return (
          <TouchableOpacity
            key={lap.index}
            testID={`lap-row-${lap.index}`}
            onPress={() => onSelectLap(selected ? null : lap.index)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={
              showLapType && lap.lapType
                ? t('exerciseStatistics.cardio.lapsTable.lapKindA11y', {
                    defaultValue:
                      'Lap {{lap}}, {{kind}}, show it on the charts',
                    lap: lap.index,
                    kind: lapTypeLabels[lap.lapType],
                  })
                : t('exerciseStatistics.cardio.lapsTable.lapA11y', {
                    defaultValue: 'Lap {{lap}}, show it on the charts',
                    lap: lap.index,
                  })
            }
            className={`flex-row items-center py-1.5 -mx-2 px-2 rounded-md ${
              selected ? 'bg-raised' : ''
            }`}
          >
            <View className={lapColumn}>
              <Text
                className={`text-sm ${
                  selected
                    ? 'text-accent-primary font-semibold'
                    : 'text-text-primary'
                }`}
                style={TABULAR}
              >
                {String(lap.index)}
              </Text>
              {showLapType && lap.lapType ? (
                <Text
                  testID={`lap-type-${lap.index}`}
                  className="text-text-muted text-xs"
                >
                  {lapTypeLabels[lap.lapType]}
                </Text>
              ) : null}
            </View>
            {showDistance ? (
              <Text
                className="flex-1 text-right text-text-primary text-sm"
                style={TABULAR}
              >
                {lap.distanceMeters != null
                  ? formatLocalizedNumber(lap.distanceMeters / unitMeters, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                  : '–'}
              </Text>
            ) : null}
            <Text
              className="flex-1 text-right text-text-primary text-sm"
              style={TABULAR}
            >
              {formatClock(lap.durationSeconds)}
            </Text>
            {showDistance ? (
              <Text
                className="flex-1 text-right text-text-primary text-sm"
                style={TABULAR}
              >
                {pace == null
                  ? '–'
                  : asSpeed
                    ? formatSpeedNumber(speedFromPace(pace))
                    : formatPace(pace)}
              </Text>
            ) : null}
            {showHeartRate ? (
              <Text
                className="w-12 text-right text-text-primary text-sm"
                style={TABULAR}
              >
                {lap.avgHeartRate != null
                  ? formatLocalizedNumber(Math.round(lap.avgHeartRate))
                  : '–'}
              </Text>
            ) : null}
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

export default LapsTable;
