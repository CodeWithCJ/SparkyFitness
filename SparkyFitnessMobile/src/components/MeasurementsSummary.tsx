import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, Pressable, useWindowDimensions } from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';
import { READABLE_CONTENT_MAX_WIDTH } from './ReadableWidthLayout';
import { MeasurementIcons, type MeasurementKind } from './icons/measurements';
import {
  formatWeightDisplay,
  lengthFromCm,
  cmToFeetInches,
} from '../utils/unitConversions';
import type { CheckInMeasurement } from '../types/measurements';
import type { CustomMeasurementEntry } from '../types/customMeasurements';
import { isManualSource } from '../utils/customMeasurementsForm';
import { formatLocalizedNumber } from '../localization';
import { formatEnergy } from '../utils/energyUnit';
import {
  isRawSeriesCategory,
  type BloodPressureReading,
  type EnergyUnit,
} from '@workspace/shared';

interface MeasurementsSummaryProps {
  measurements: CheckInMeasurement | undefined;
  energyUnit?: EnergyUnit;
  weightMode?: 'kg' | 'lbs' | 'st_lbs';
  bodyUnit?: 'cm' | 'inches';
  heightMode?: 'cm' | 'inches' | 'ft_in';
  onPress?: () => void;
  customMeasurements?: CustomMeasurementEntry[];
  bloodPressureReadings?: readonly BloodPressureReading[];
  onPressBloodPressure?: () => void;
}

const ICON_SIZE = 56;

const formatNumber = (value: number): string =>
  formatLocalizedNumber(Math.round(value * 10) / 10);

const formatHeight = (cm: number, mode: 'cm' | 'inches' | 'ft_in'): string => {
  if (mode === 'ft_in') {
    const { feet, inches } = cmToFeetInches(cm);
    return `${feet}'${formatNumber(inches)}"`;
  }
  const unit = mode === 'cm' ? 'cm' : 'in';
  return `${formatNumber(lengthFromCm(cm, mode))} ${unit}`;
};

const formatBodyLength = (cm: number, unit: 'cm' | 'inches'): string => {
  const suffix = unit === 'cm' ? 'cm' : 'in';
  return `${formatNumber(lengthFromCm(cm, unit))} ${suffix}`;
};

const formatCustomValue = (
  value: string,
  dataType: string | null | undefined
): string => {
  if (dataType !== 'numeric') {
    return value;
  }

  const trimmed = value.trim();
  if (trimmed === '') return value;

  const numericValue = Number(trimmed);
  return Number.isFinite(numericValue) ? String(numericValue) : value;
};

const MeasurementsSummary: React.FC<MeasurementsSummaryProps> = ({
  measurements,
  energyUnit = 'kcal',
  weightMode = 'kg',
  bodyUnit = 'cm',
  heightMode = 'cm',
  onPress,
  customMeasurements,
  bloodPressureReadings,
  onPressBloodPressure,
}) => {
  const [accentPrimary, iconColor] = useCSSVariable([
    '--color-accent-primary',
    '--color-icon-decorative',
  ]) as [string, string];

  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);

  if (
    !measurements &&
    (!customMeasurements || customMeasurements.length === 0) &&
    (!bloodPressureReadings || bloodPressureReadings.length === 0)
  )
    return null;

  const localizedMeasurement = (
    key:
      | 'weight'
      | 'bodyFatPercentage'
      | 'height'
      | 'neck'
      | 'waist'
      | 'hips'
      | 'steps'
  ) => {
    switch (key) {
      case 'weight':
        return t('measurements.fields.weight', { defaultValue: 'Weight' });
      case 'bodyFatPercentage':
        return t('measurements.fields.bodyFatPercentage', {
          defaultValue: 'Body fat %',
        });
      case 'height':
        return t('measurements.fields.height', { defaultValue: 'Height' });
      case 'neck':
        return t('measurements.fields.neck', { defaultValue: 'Neck' });
      case 'waist':
        return t('measurements.fields.waist', { defaultValue: 'Waist' });
      case 'hips':
        return t('measurements.fields.hips', { defaultValue: 'Hips' });
      case 'steps':
        return t('measurements.fields.steps', { defaultValue: 'Steps' });
    }
  };
  const rows: {
    kind: MeasurementKind | 'custom';
    label: string;
    value: string;
  }[] = [];
  if (measurements?.weight != null)
    rows.push({
      kind: 'weight',
      label: localizedMeasurement('weight'),
      value: formatWeightDisplay(measurements.weight, weightMode, formatNumber),
    });
  if (bloodPressureReadings) {
    for (const reading of bloodPressureReadings) {
      rows.push({
        kind: 'blood_pressure',
        label: t('measurements.fields.bloodPressure', {
          defaultValue: 'Blood pressure',
        }),
        value: `${formatNumber(reading.systolic)}/${formatNumber(reading.diastolic)}`,
      });
    }
  }
  if (measurements?.body_fat_percentage != null)
    rows.push({
      kind: 'body_fat_percentage',
      label: localizedMeasurement('bodyFatPercentage'),
      value: `${formatNumber(measurements.body_fat_percentage)}%`,
    });
  if (measurements?.muscle_mass_kg != null)
    rows.push({
      kind: 'muscle_mass_kg',
      label: t('measurements.fields.muscleMass', {
        defaultValue: 'Muscle mass',
      }),
      value: formatWeightDisplay(
        measurements.muscle_mass_kg,
        weightMode,
        formatNumber
      ),
    });
  if (measurements?.bone_mass_kg != null)
    rows.push({
      kind: 'bone_mass_kg',
      label: t('measurements.fields.boneMass', { defaultValue: 'Bone mass' }),
      value: formatWeightDisplay(
        measurements.bone_mass_kg,
        weightMode,
        formatNumber
      ),
    });
  if (measurements?.body_water_percentage != null)
    rows.push({
      kind: 'body_water_percentage',
      label: t('measurements.fields.bodyWaterPercentage', {
        defaultValue: 'Body water %',
      }),
      value: `${formatNumber(measurements.body_water_percentage)}%`,
    });
  if (measurements?.bmr != null)
    rows.push({
      kind: 'bmr',
      label: t('measurements.fields.bmr', { defaultValue: 'BMR' }),
      value: formatEnergy(measurements.bmr, energyUnit, t, 1),
    });
  if (measurements?.height != null)
    rows.push({
      kind: 'height',
      label: localizedMeasurement('height'),
      value: formatHeight(measurements.height, heightMode),
    });
  if (measurements?.neck != null)
    rows.push({
      kind: 'neck',
      label: localizedMeasurement('neck'),
      value: formatBodyLength(measurements.neck, bodyUnit),
    });
  if (measurements?.waist != null)
    rows.push({
      kind: 'waist',
      label: localizedMeasurement('waist'),
      value: formatBodyLength(measurements.waist, bodyUnit),
    });
  if (measurements?.hips != null)
    rows.push({
      kind: 'hips',
      label: localizedMeasurement('hips'),
      value: formatBodyLength(measurements.hips, bodyUnit),
    });
  if (measurements?.steps != null)
    rows.push({
      kind: 'steps',
      label: localizedMeasurement('steps'),
      value: String(measurements.steps),
    });

  if (customMeasurements) {
    // Diary tiles only show MANUAL custom entries (strict source contract).
    // Health-synced entries (healthkit / Health Connect / garmin / oura /
    // fitbit / polar / withings / ...) are filtered before presentation so
    // they never render as editable summary tiles. Ordinary built-in
    // measurements are untouched. A raw data series category (Garmin's "Raw
    // Stress Data") holds chart data, so even a row of it saved by hand (an
    // older app's copy, say) never becomes a tile (#3848).
    for (const entry of customMeasurements) {
      if (!isManualSource(entry.source)) continue;
      const cat = entry.custom_categories;
      if (isRawSeriesCategory(cat)) continue;
      const label = cat?.display_name ?? cat?.name ?? 'Measurement';
      const suffix = cat?.measurement_type ? ` ${cat.measurement_type}` : '';
      rows.push({
        kind: 'custom',
        label,
        value: `${formatCustomValue(entry.value, cat?.data_type)}${suffix}`,
      });
    }
  }

  if (rows.length === 0) return null;

  const header = (
    <View className="flex-row items-center gap-2 mb-2 px-1">
      <Text className="text-base font-bold text-text-secondary flex-1">
        {t('measurements.title', { defaultValue: 'Measurements' })}
      </Text>
      {onPress && <Icon name="add" size={14} color={accentPrimary} />}
    </View>
  );

  const availableWidth =
    gridWidth || Math.min(width, READABLE_CONTENT_MAX_WIDTH) - 32;
  const twoColumns = availableWidth / fontScale >= 250;
  const tileWidth = twoColumns ? availableWidth * 0.48 : availableWidth;
  // Keep the 12 dp padding and 8 dp gap, yielding icon space to the reading first.
  const iconAbove = !twoColumns && tileWidth < ICON_SIZE + 32 + 80 * fontScale;
  const iconSize =
    twoColumns && tileWidth < ICON_SIZE + 32 + 68 * fontScale ? 40 : ICON_SIZE;

  const tiles = rows.map((row, idx) => {
    const IconComponent =
      row.kind !== 'custom' ? MeasurementIcons[row.kind] : null;
    const key =
      row.kind === 'custom' || row.kind === 'blood_pressure'
        ? `${row.kind}-${idx}`
        : row.kind;
    const iconName =
      row.kind === 'blood_pressure' ? 'blood-pressure' : 'chart-bar';
    const tileClassName = `mb-2 bg-surface rounded-xl p-3 shadow-sm items-center gap-2 ${twoColumns ? 'w-[48%]' : 'w-full'} ${iconAbove ? 'flex-col' : 'flex-row'}`;
    const tileContent = (
      <>
        {IconComponent ? (
          <IconComponent
            size={iconSize}
            color={iconColor}
            accentColor={accentPrimary}
          />
        ) : (
          <Icon name={iconName} size={32} color={accentPrimary} />
        )}
        <View className={iconAbove ? 'w-full' : 'flex-1'}>
          <Text className="text-center text-lg font-bold text-text-primary">
            {row.value}
          </Text>
          <Text className="text-center text-sm text-text-secondary">
            {row.label}
          </Text>
        </View>
      </>
    );
    // Each tile is its own top-level Pressable, never nested inside another
    // accessible element: React Native (and VoiceOver/TalkBack) treat an
    // `accessible` view's whole subtree as one element, so a Pressable
    // nested inside another accessible Pressable is unreachable on its own.
    if (row.kind === 'blood_pressure' && onPressBloodPressure) {
      return (
        <Pressable
          key={key}
          testID={`measurement-tile-${key}`}
          accessibilityRole="button"
          accessibilityLabel={t('measurements.openBloodPressureReading', {
            defaultValue: 'Open blood pressure, {{value}}',
            value: row.value,
          })}
          onPress={onPressBloodPressure}
          className={tileClassName}
        >
          {tileContent}
        </Pressable>
      );
    }
    if (onPress) {
      return (
        <Pressable
          key={key}
          testID={`measurement-tile-${key}`}
          accessibilityRole="button"
          accessibilityLabel={t('measurements.editReading', {
            defaultValue: 'Edit measurements, {{label}}, {{value}}',
            label: row.label,
            value: row.value,
          })}
          onPress={onPress}
          className={tileClassName}
        >
          {tileContent}
        </Pressable>
      );
    }
    return (
      <View
        key={key}
        testID={`measurement-tile-${key}`}
        className={tileClassName}
      >
        {tileContent}
      </View>
    );
  });

  return (
    <View className="mb-2">
      {onPress ? (
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={t('measurements.edit', {
            defaultValue: 'Edit measurements',
          })}
        >
          {header}
        </Pressable>
      ) : (
        header
      )}
      <View
        testID="measurements-grid"
        className="flex-row flex-wrap justify-between"
        onLayout={({ nativeEvent }) => setGridWidth(nativeEvent.layout.width)}
      >
        {tiles}
      </View>
    </View>
  );
};

export default MeasurementsSummary;
