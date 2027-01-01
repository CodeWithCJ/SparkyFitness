import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useWorkoutTableWidth } from '../../hooks/useWorkoutTableWidth';
import { formatLocalizedNumber } from '../../localization';
import {
  formatPace,
  paceSecondsPerUnit,
  splitBars,
  type RecordedSplit,
} from '../../utils/gpsRecording';
import {
  formatSpeedNumber,
  speedFromPace,
  speedUnitLabel,
} from '../../utils/rideSpeed';

const FEET_PER_METER = 3.28084;
/** Share of the row the slowest split's bar still fills. */
const MIN_BAR = 0.3;
const TABULAR = { fontVariant: ['tabular-nums' as const] };

interface Props {
  splits: readonly RecordedSplit[];
  /** Metres in one km or mile, the unit the rows are cut in. */
  unitMeters: number;
  unit: 'km' | 'miles';
  /** A ride: each split is shown as its speed. */
  asSpeed?: boolean;
}

/**
 * Per-km or per-mile splits as a table: the split, its pace with a bar that is
 * longer the faster it was, the height change and the average heart rate. The
 * elevation and heart-rate columns appear only when some split has a value.
 */
const SplitsTable: React.FC<Props> = ({
  splits,
  unitMeters,
  unit,
  asSpeed = false,
}) => {
  const { t } = useTranslation();
  const bars = splitBars(splits, unitMeters);
  const paces = splits.map((split) =>
    paceSecondsPerUnit(split.distanceMeters, split.durationSeconds, unitMeters)
  );
  // Bars are stretched between the fastest and slowest full split, so a few
  // seconds of difference is visible; the slowest still gets a short bar.
  const full = paces.filter(
    (pace, i): pace is number =>
      pace !== null && Number.isFinite(pace) && !splits[i].partial
  );
  const fastestPace = full.length > 0 ? Math.min(...full) : 0;
  const slowestPace = full.length > 0 ? Math.max(...full) : 0;
  const barWidth = (pace: number | null): number => {
    if (pace === null || !Number.isFinite(pace)) return MIN_BAR;
    if (slowestPace <= fastestPace) return 1;
    const share = (slowestPace - pace) / (slowestPace - fastestPace);
    return Math.min(1, Math.max(MIN_BAR, MIN_BAR + (1 - MIN_BAR) * share));
  };
  const showElevation = splits.some(
    (split) => split.elevationChangeMeters != null
  );
  const showHeartRate = splits.some((split) => split.avgHeartRate != null);
  const miles = unit === 'miles';

  const elevationText = (meters: number | null | undefined): string => {
    if (meters == null) return '–';
    // Rounded first so a tiny drop reads 0, not -0.
    const rounded = Math.round(miles ? meters * FEET_PER_METER : meters);
    return formatLocalizedNumber(rounded === 0 ? 0 : rounded);
  };

  const { effectiveWidth, fontScale, onLayout } = useWorkoutTableWidth();
  // Leave room for the pace bar after the optional columns. At larger
  // sizes keep each label with its value and put the bar below the split.
  const stacked =
    effectiveWidth < 124 + (showElevation ? 48 : 0) + (showHeartRate ? 48 : 0);
  const distanceLabel = miles
    ? t('recordActivity.splitsTable.mi', { defaultValue: 'Mi' })
    : t('recordActivity.splitsTable.km', { defaultValue: 'Km' });
  const paceLabel = asSpeed
    ? speedUnitLabel(t, unit)
    : t('recordActivity.splitsTable.pace', { defaultValue: 'Pace' });
  const elevationLabel = t('recordActivity.splitsTable.elev', {
    defaultValue: 'Elev',
  });
  const heartRateLabel = t('recordActivity.splitsTable.hr', {
    defaultValue: 'HR',
  });
  // Keep the bar visible on small phones without moving the data out of
  // columns for the first text-size step.
  const tight =
    effectiveWidth < 152 + (showElevation ? 48 : 0) + (showHeartRate ? 48 : 0);
  const column = { width: (tight ? 40 : 48) * fontScale };
  const paceColumn = { width: 56 * fontScale };

  const cell = (
    label: string,
    value: string,
    size = column,
    textClass = 'text-text-primary'
  ) => {
    const reading = (
      <Text
        className={`text-sm ${textClass}`}
        style={[TABULAR, !stacked && size]}
      >
        {value}
      </Text>
    );
    return stacked ? (
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-2">
        <Text className="text-xs text-text-secondary">{label}</Text>
        {reading}
      </View>
    ) : (
      reading
    );
  };
  const endCell = stacked
    ? 'text-text-primary'
    : 'text-right text-text-primary';

  return (
    <View testID="splits-table" onLayout={onLayout}>
      {!stacked && (
        <View className="flex-row items-center pb-2 border-b border-border-subtle">
          <Text style={column} className="text-text-secondary text-xs">
            {distanceLabel}
          </Text>
          <Text style={paceColumn} className="text-text-secondary text-xs">
            {paceLabel}
          </Text>
          <View className="flex-1" />
          {showElevation && (
            <Text
              style={column}
              className="text-right text-text-secondary text-xs"
            >
              {elevationLabel}
            </Text>
          )}
          {showHeartRate && (
            <Text
              style={column}
              className="text-right text-text-secondary text-xs"
            >
              {heartRateLabel}
            </Text>
          )}
        </View>
      )}
      {splits.map((split, i) => {
        const pace = paces[i];
        const bar = bars[i];
        const paceBar = (
          <View
            className={
              stacked ? 'mt-1' : tight ? 'flex-1 mr-1.5' : 'flex-1 mr-3'
            }
          >
            <View
              className="h-5 rounded-md bg-accent-primary"
              style={{
                width: `${Math.round(barWidth(pace) * 100)}%`,
              }}
            />
          </View>
        );
        return (
          <View
            key={split.index}
            testID={`split-row-${split.index}`}
            className={
              stacked
                ? 'gap-1 py-2 border-b border-border-subtle'
                : 'flex-row items-center py-1.5'
            }
          >
            {cell(
              distanceLabel,
              split.partial
                ? formatLocalizedNumber(split.distanceMeters / unitMeters, {
                    maximumFractionDigits: 2,
                  })
                : String(split.index)
            )}
            {cell(
              paceLabel,
              asSpeed
                ? formatSpeedNumber(speedFromPace(pace))
                : formatPace(pace),
              paceColumn,
              bar.fastest
                ? 'text-accent-primary font-semibold'
                : 'text-text-primary'
            )}
            {!stacked && paceBar}
            {showElevation &&
              cell(
                elevationLabel,
                elevationText(split.elevationChangeMeters),
                column,
                endCell
              )}
            {showHeartRate &&
              cell(
                heartRateLabel,
                split.avgHeartRate != null
                  ? formatLocalizedNumber(split.avgHeartRate)
                  : '–',
                column,
                endCell
              )}
            {stacked && paceBar}
          </View>
        );
      })}
    </View>
  );
};

export default SplitsTable;
