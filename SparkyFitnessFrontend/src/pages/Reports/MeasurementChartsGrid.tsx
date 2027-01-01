import React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  ReferenceArea,
  ReferenceLine,
} from 'recharts';
import { Scale, Ruler, Percent, Activity, Flame, Droplet } from 'lucide-react';
import GlucoseCard from '@/pages/Reports/GlucoseCard';
import ExpenditureCard from '@/pages/Reports/ExpenditureCard';
import CustomMeasurementChart from '@/pages/Reports/CustomCategoryReport';
import { HIDDEN_CUSTOM_METRICS } from '@/constants/reports';
import {
  healthMetricLabel,
  healthMetricUnitLabel,
} from '@/utils/healthMetricLabels';
import { resolveCustomCategoryDisplayUnit } from '@/utils/reportUtil';
import { useTranslation } from 'react-i18next';
import ZoomableChart from '@/components/ZoomableChart';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { MedicationMarkLines } from '@/components/MedicationMarkLines';
import type { MedicationMark } from '@/utils/medicationMarks';
import { usePreferences } from '@/contexts/PreferencesContext';
import { info, error } from '@/utils/logging';
import { readingSourceName } from '@/utils/readingSourceMarkers';
import { formatWeight, formatMeasurement } from '@/utils/numberFormatting';
import {
  ageFromDateOfBirth,
  BodyFatAlgorithm,
  computeDailyWeightTrend,
  computeDerivedBodyIndices,
  computeMeasurementTrend,
  computeWeightTrend,
  forecastGoalDate,
  getPrecision,
  impliedGoalWeight,
  summarizeWeightTrend,
  WAIST_TO_HEIGHT_REFERENCE,
  type BodyFatGender,
  type DerivedBodyIndices,
} from '@workspace/shared';
import {
  calculateSmartYAxisDomain,
  ChartDataPoint,
  createDateTickFormatter,
  createTimeSyncMethod,
  getChartConfig,
  getTimeAwareMaxBarSize,
  getTimeXAxisProps,
  prepareTimeChartData,
  REPORTS_CHART_SYNC_ID,
  withReadingTrend,
} from '@/utils/chartUtils';
import {
  CheckInMeasurementsResponse,
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
} from '@workspace/shared';
import type { Widget } from '@/components/widgets/WidgetGrid';
import type {
  DashboardLayouts,
  WidgetLayout,
  Breakpoint,
} from '@/utils/dashboardLayout';
import { GRID_COLS } from '@/utils/dashboardLayout';
import { useIsMounted } from '@/hooks/useIsMounted';

/** Stable widget keys for the reports-measurements dashboard layout. */
export const GLUCOSE_WIDGET_KEY = 'glucose';
export const STEPS_WIDGET_KEY = 'steps';
export const EXPENDITURE_WIDGET_KEY = 'expenditure';
export const CUSTOM_CATEGORY_WIDGET_PREFIX = 'custom:';
export const customCategoryWidgetKey = (id: string | number): string =>
  `${CUSTOM_CATEGORY_WIDGET_PREFIX}${id}`;
export const isCustomCategoryWidgetKey = (key: string): boolean =>
  key.startsWith(CUSTOM_CATEGORY_WIDGET_PREFIX);

/**
 * Derived-index chart keys (#4440). They are widgets like the recorded
 * metrics, so the existing Customize layout shows/hides them; Reports hides
 * them by default until a person restores them.
 */
export const DERIVED_BODY_CHART_WIDGET_KEYS: string[] = [
  'bmi',
  'waist_to_height_ratio',
  'waist_to_hip_ratio',
  'relative_fat_mass',
  'body_fat_estimate_percentage',
];

const METRIC_WIDGET_KEYS = [
  'weight',
  'neck',
  'waist',
  'hips',
  'height',
  'body_fat_percentage',
  'muscle_mass_kg',
  'bone_mass_kg',
  'body_water_percentage',
  'bmr',
  ...DERIVED_BODY_CHART_WIDGET_KEYS,
] as const;

/**
 * Uniform default layout for the reports-measurements widget grid: the six
 * measurement metrics laid out 4-up on large screens (mirroring the previous
 * fixed grid's `lg:grid-cols-4`), 2-up on medium, and stacked below that, with
 * the blood glucose, steps, and custom measurement charts spanning the full width beneath.
 */
export function generateReportsMeasurementsDefaultLayouts(
  widgetKeys: string[]
): DashboardLayouts {
  const isCustomReportKey = (key: string) => key.startsWith('custom-report:');
  const isSpecialKey = (key: string) =>
    key === STEPS_WIDGET_KEY ||
    key === GLUCOSE_WIDGET_KEY ||
    key === EXPENDITURE_WIDGET_KEY ||
    isCustomCategoryWidgetKey(key) ||
    isCustomReportKey(key);

  const metricKeys = widgetKeys.filter((key) => !isSpecialKey(key));
  const hasExpenditure = widgetKeys.includes(EXPENDITURE_WIDGET_KEY);
  const hasGlucose = widgetKeys.includes(GLUCOSE_WIDGET_KEY);
  const hasSteps = widgetKeys.includes(STEPS_WIDGET_KEY);
  const customCategoryKeys = widgetKeys.filter(isCustomCategoryWidgetKey);
  const customReportKeys = widgetKeys.filter(isCustomReportKey);
  const CARD_H = 10;
  const EXPENDITURE_H = 14;
  const GLUCOSE_H = 12;
  const STEPS_H = 12;
  const CUSTOM_H = 12;

  const buildBreakpoint = (cols: number, perRow: number): WidgetLayout[] => {
    const w = Math.max(1, Math.floor(cols / perRow));
    const items: WidgetLayout[] = metricKeys.map((key, index) => ({
      i: key,
      x: (index % perRow) * w,
      y: Math.floor(index / perRow) * CARD_H,
      w,
      h: CARD_H,
      minW: 2,
      minH: 6,
    }));
    const maxY = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
    let curY = maxY;
    // Right under the weight card it reads against: expenditure is the same
    // arithmetic as the weight trend, seen from the other side.
    if (hasExpenditure) {
      items.push({
        i: EXPENDITURE_WIDGET_KEY,
        x: 0,
        y: curY,
        w: cols,
        h: EXPENDITURE_H,
        minW: 2,
        minH: 6,
      });
      curY += EXPENDITURE_H;
    }
    if (hasGlucose) {
      items.push({
        i: GLUCOSE_WIDGET_KEY,
        x: 0,
        y: curY,
        w: cols,
        h: GLUCOSE_H,
        minW: 2,
        minH: 6,
      });
      curY += GLUCOSE_H;
    }
    if (hasSteps) {
      items.push({
        i: STEPS_WIDGET_KEY,
        x: 0,
        y: curY,
        w: cols,
        h: STEPS_H,
        minW: 2,
        minH: 6,
      });
      curY += STEPS_H;
    }
    for (const key of [...customCategoryKeys, ...customReportKeys]) {
      items.push({
        i: key,
        x: 0,
        y: curY,
        w: cols,
        h: CUSTOM_H,
        minW: 2,
        minH: 6,
      });
      curY += CUSTOM_H;
    }
    return items;
  };

  return {
    lg: buildBreakpoint(GRID_COLS.lg, 4),
    md: buildBreakpoint(GRID_COLS.md, 2),
    sm: buildBreakpoint(GRID_COLS.sm, 1),
    xs: buildBreakpoint(GRID_COLS.xs, 1),
  } satisfies Record<Breakpoint, WidgetLayout[]>;
}

/**
 * Where a measurement's rows carry its trend, in display and stored units. Weight
 * names its own (`weightTrend`); the others follow the same pattern (`waistTrend`).
 */
const trendKeysFor = (metric: {
  dataKey: string;
  rawKey: string;
  trendKey?: string;
  trendRawKey?: string;
}) => ({
  trendKey: metric.trendKey ?? `${metric.dataKey}Trend`,
  trendRawKey: metric.trendRawKey ?? `${metric.rawKey}Trend`,
});

/**
 * Derived indices per entry date for the measurement charts (#4440). Most
 * check-ins record no height, so each row uses its own height, else the last
 * one recorded before it, starting from `heightBeforeRangeCm`; rows older than
 * any recorded height use the first one. A 0 or negative reading counts as not
 * recorded.
 */
export function derivedBodyIndicesByDate(
  measurementData: readonly CheckInMeasurementsResponse[],
  options: {
    gender: BodyFatGender | null;
    dateOfBirth: string | null;
    bodyFatAlgorithm: BodyFatAlgorithm;
    heightBeforeRangeCm: number | null;
  }
): Map<string, DerivedBodyIndices> {
  const numOrNull = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  const oldestFirst = [...measurementData].sort((a, b) =>
    a.entry_date.localeCompare(b.entry_date)
  );
  let heightCm =
    numOrNull(options.heightBeforeRangeCm) ??
    numOrNull(oldestFirst.find((d) => numOrNull(d.height) !== null)?.height);
  const byDate = new Map<string, DerivedBodyIndices>();
  for (const d of oldestFirst) {
    heightCm = numOrNull(d.height) ?? heightCm;
    byDate.set(
      d.entry_date,
      computeDerivedBodyIndices({
        weightKg: numOrNull(d.weight),
        heightCm,
        waistCm: numOrNull(d.waist),
        hipsCm: numOrNull(d.hips),
        neckCm: numOrNull(d.neck),
        gender: options.gender,
        ageYears: ageFromDateOfBirth(options.dateOfBirth, d.entry_date),
        bodyFatAlgorithm: options.bodyFatAlgorithm,
      })
    );
  }
  return byDate;
}

/** A missing index is undefined, so its chart leaves the day out, never a 0. */
const derivedChartValues = (indices: DerivedBodyIndices | undefined) => ({
  bmi: indices?.bmi ?? undefined,
  waist_to_height_ratio: indices?.waistToHeight ?? undefined,
  waist_to_hip_ratio: indices?.waistToHip ?? undefined,
  relative_fat_mass: indices?.relativeFatMass ?? undefined,
  body_fat_estimate_percentage: indices?.bodyFatEstimate ?? undefined,
});

// Stable fallback so a loading `measurementData` doesn't hand a fresh `[]` to
// the chart memos each render and cascade re-renders through the widget grid.
const EMPTY_MEASUREMENTS: CheckInMeasurementsResponse[] = [];
const EMPTY_CUSTOM_CATEGORIES: CustomCategoriesResponse[] = [];
const EMPTY_CUSTOM_MEASUREMENTS: CustomMeasurementsResponse[] = [];
const EMPTY_MEDICATION_MARKS: MedicationMark[] = [];

interface UseMeasurementChartWidgetsArgs {
  measurementData?: CheckInMeasurementsResponse[];
  /** Days a medication's dose started or changed, drawn on every measurement chart. */
  medicationMarks?: readonly MedicationMark[];
  /** Profile target weight in kg; enables the projected goal date. */
  targetWeightKg?: number | null;
  /** The maintenance range in kg; drawn as a light band on the weight chart. */
  maintenanceRange?: { lowKg: number; highKg: number } | null;
  /** Profile body fat goal in percent; draws the Body Fat % goal line. */
  targetBodyFatPercent?: number | null;
  /** Sex from the profile, for the sex-specific derived indices (RFM, Navy, waist-to-hip reference). */
  gender?: BodyFatGender | null;
  /** Date of birth from the profile, for each row's age at its entry date. */
  dateOfBirth?: string | null;
  /** Last height recorded up to the start of the range, for rows without one. */
  heightBeforeRangeCm?: number | null;
  startDate?: string;
  endDate?: string;
  customCategories?: CustomCategoriesResponse[];
  customMeasurementsData?: CustomMeasurementsResponse[];
}

/**
 * Builds the measurement + daily steps report charts as customizable-layout
 * widgets. Chart rendering (recharts, formatting, zoom) is unchanged from the
 * previous fixed grid; each chart is just wrapped as an individually
 * hideable/resizable/repositionable widget.
 */
export function useMeasurementChartWidgets({
  measurementData = EMPTY_MEASUREMENTS,
  targetWeightKg = null,
  maintenanceRange = null,
  targetBodyFatPercent = null,
  gender = null,
  dateOfBirth = null,
  heightBeforeRangeCm = null,
  startDate = '',
  endDate = '',
  customCategories = EMPTY_CUSTOM_CATEGORIES,
  customMeasurementsData = EMPTY_CUSTOM_MEASUREMENTS,
  medicationMarks = EMPTY_MEDICATION_MARKS,
}: UseMeasurementChartWidgetsArgs): Widget[] {
  const { t } = useTranslation();
  const {
    loggingLevel,
    formatDateInUserTimezone,
    weightUnit,
    measurementUnit,
    energyUnit,
    convertWeight,
    convertMeasurement,
    convertEnergy,
    getEnergyUnitString,
    chartScaleMode,
    weightTrendSmoothing,
    weightTrendEmaAlpha,
    bodyFatAlgorithm,
  } = usePreferences();

  // Trend is computed in kg (the stored unit) and converted for display, smoothed the
  // way the person chose in Preferences (a 7-day average unless they picked another).
  const trendPoints = React.useMemo(
    () =>
      computeWeightTrend(
        measurementData.flatMap((d) =>
          d.weight ? [{ date: d.entry_date, weight: Number(d.weight) }] : []
        ),
        { method: weightTrendSmoothing, alpha: weightTrendEmaAlpha }
      ),
    [measurementData, weightTrendSmoothing, weightTrendEmaAlpha]
  );
  const trendByDate = React.useMemo(
    () => new Map(trendPoints.map((p) => [p.date, p.trend])),
    [trendPoints]
  );
  // The expenditure chart has a point for days without a weigh-in, so its weight line
  // needs the trend on every day between the first and last weigh-in, not only the
  // logged ones.
  const dailyTrendByDate = React.useMemo(
    () =>
      new Map(
        computeDailyWeightTrend(
          measurementData.flatMap((d) =>
            d.weight ? [{ date: d.entry_date, weight: Number(d.weight) }] : []
          ),
          { method: weightTrendSmoothing, alpha: weightTrendEmaAlpha }
        ).map((p) => [p.date, p.trend])
      ),
    [measurementData, weightTrendSmoothing, weightTrendEmaAlpha]
  );

  // Body fat goes through the same smoothing and goal forecast as weight.
  const bodyFatTrendPoints = React.useMemo(
    () =>
      computeMeasurementTrend(
        measurementData.flatMap((d) =>
          d.body_fat_percentage
            ? [{ date: d.entry_date, value: Number(d.body_fat_percentage) }]
            : []
        )
      ),
    [measurementData]
  );
  const bodyFatTrendByDate = React.useMemo(
    () => new Map(bodyFatTrendPoints.map((p) => [p.date, p.trend])),
    [bodyFatTrendPoints]
  );

  const displayWeightUnit = weightUnit === 'st_lbs' ? 'lbs' : weightUnit;

  // Kept in kg: the summary line passes these to `formatWeight`, which takes
  // kg and converts to the user's unit itself. Converting here as well made
  // an lbs user see the trend and rate times 2.2.
  const weightTrendSummary = React.useMemo(() => {
    const summary = summarizeWeightTrend(trendPoints);
    if (!summary) return null;
    const forecast = forecastGoalDate(trendPoints, targetWeightKg);
    return {
      currentTrend: summary.currentTrend,
      weeklyRate: summary.weeklyRate,
      forecastDate: forecast?.date ?? null,
    };
  }, [trendPoints, targetWeightKg]);

  // Implied goal weight stays in kg for `formatWeight`, like the weight summary.
  const bodyFatTrendSummary = React.useMemo(() => {
    const summary = summarizeWeightTrend(bodyFatTrendPoints);
    if (!summary) return null;
    const forecast = forecastGoalDate(bodyFatTrendPoints, targetBodyFatPercent);
    const latestWeightTrend = trendPoints[trendPoints.length - 1]?.trend;
    return {
      currentTrend: summary.currentTrend,
      weeklyRate: summary.weeklyRate,
      forecastDate: forecast?.date ?? null,
      impliedWeightKg: impliedGoalWeight(
        latestWeightTrend,
        summary.currentTrend,
        targetBodyFatPercent
      ),
    };
  }, [bodyFatTrendPoints, trendPoints, targetBodyFatPercent]);

  const chartData = React.useMemo(() => {
    const derivedByDate = derivedBodyIndicesByDate(measurementData, {
      gender,
      dateOfBirth,
      bodyFatAlgorithm,
      heightBeforeRangeCm,
    });
    const rows = measurementData.map((d) => ({
      ...d,
      date: d.entry_date,
      rawWeight: d.weight,
      rawWeightTrend: trendByDate.get(d.entry_date),
      weightTrend: trendByDate.has(d.entry_date)
        ? convertWeight(trendByDate.get(d.entry_date)!, 'kg', displayWeightUnit)
        : 0,
      rawNeck: d.neck,
      rawWaist: d.waist,
      rawHips: d.hips,
      rawHeight: d.height,
      weight: d.weight
        ? convertWeight(
            d.weight,
            'kg',
            weightUnit === 'st_lbs' ? 'lbs' : weightUnit
          )
        : 0,
      neck: d.neck
        ? convertMeasurement(
            d.neck,
            'cm',
            measurementUnit === 'ft_in' ? 'inches' : measurementUnit
          )
        : 0,
      waist: d.waist
        ? convertMeasurement(
            d.waist,
            'cm',
            measurementUnit === 'ft_in' ? 'inches' : measurementUnit
          )
        : 0,
      hips: d.hips
        ? convertMeasurement(
            d.hips,
            'cm',
            measurementUnit === 'ft_in' ? 'inches' : measurementUnit
          )
        : 0,
      height: d.height
        ? convertMeasurement(
            d.height,
            'cm',
            measurementUnit === 'ft_in' ? 'inches' : measurementUnit
          )
        : 0,
      rawBodyFat: d.body_fat_percentage,
      body_fat_percentage: d.body_fat_percentage || 0,
      rawBodyFatTrend: bodyFatTrendByDate.get(d.entry_date),
      bodyFatTrend: bodyFatTrendByDate.get(d.entry_date) ?? 0,
      // Repeated on each row so the y axis domain takes the goal line in.
      bodyFatGoal: targetBodyFatPercent ?? undefined,
      rawMuscleMass: d.muscle_mass_kg,
      muscle_mass_kg: d.muscle_mass_kg
        ? convertWeight(
            d.muscle_mass_kg,
            'kg',
            weightUnit === 'st_lbs' ? 'lbs' : weightUnit
          )
        : 0,
      rawBoneMass: d.bone_mass_kg,
      bone_mass_kg: d.bone_mass_kg
        ? convertWeight(
            d.bone_mass_kg,
            'kg',
            weightUnit === 'st_lbs' ? 'lbs' : weightUnit
          )
        : 0,
      rawBodyWater: d.body_water_percentage,
      body_water_percentage: d.body_water_percentage || 0,
      rawBmr: d.bmr,
      bmr: d.bmr
        ? Math.round(convertEnergy(Number(d.bmr), 'kcal', energyUnit))
        : 0,
      ...derivedChartValues(derivedByDate.get(d.entry_date)),
    }));
    return prepareTimeChartData(rows, chartScaleMode);
  }, [
    measurementData,
    trendByDate,
    bodyFatTrendByDate,
    targetBodyFatPercent,
    displayWeightUnit,
    weightUnit,
    measurementUnit,
    energyUnit,
    convertWeight,
    convertMeasurement,
    convertEnergy,
    chartScaleMode,
    gender,
    dateOfBirth,
    bodyFatAlgorithm,
    heightBeforeRangeCm,
  ]);

  const syncMethod = React.useMemo(() => createTimeSyncMethod(), []);

  info(loggingLevel, 'MeasurementChartsGrid: Rendering component.');

  // Handles both axis shapes: a day string in point mode, a numeric timestamp
  // in time mode -- which is also what the tooltip label arrives as.
  const formatChartDate = React.useMemo(
    () => createDateTickFormatter(formatDateInUserTimezone),
    [formatDateInUserTimezone]
  );

  const formatDateForChart = React.useCallback(
    (value: unknown) => {
      const formatted = formatChartDate(value);
      if (!formatted) {
        error(
          loggingLevel,
          `MeasurementChartsGrid: Invalid date value provided to formatDateForChart:`,
          value
        );
      }
      return formatted;
    },
    [loggingLevel, formatChartDate]
  );

  const getYAxisDomain = React.useCallback(
    (data: unknown[], dataKey: string, additionalKeys?: string[]) => {
      const config = getChartConfig(dataKey);
      return calculateSmartYAxisDomain(
        data as unknown as ChartDataPoint[],
        dataKey,
        {
          marginPercent: config.marginPercent,
          minRangeThreshold: config.minRangeThreshold,
          useZeroBaseline: config.useZeroBaseline,
          additionalKeys,
        }
      );
    },
    []
  );

  const isMounted = useIsMounted();

  // From the shared calculation, so a minor gets no adult reference here either.
  const waistToHipReference = computeDerivedBodyIndices({
    gender,
    ageYears: ageFromDateOfBirth(dateOfBirth, endDate),
  }).waistToHipThreshold;

  const metrics = React.useMemo(
    () => [
      {
        key: METRIC_WIDGET_KEYS[0],
        titleKey: 'reports.weight',
        defaultTitle: 'Weight',
        dataKey: 'weight',
        rawKey: 'rawWeight',
        unit: weightUnit,
        stroke: '#e74c3c',
        icon: Scale,
        showHeaderIcon: true,
        trendKey: 'weightTrend',
        trendRawKey: 'rawWeightTrend',
        formatValue: (val: number) => formatWeight(val, weightUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(getPrecision('weight', weightUnit)),
      },
      {
        key: METRIC_WIDGET_KEYS[1],
        titleKey: 'reports.neck',
        defaultTitle: 'Neck',
        dataKey: 'neck',
        rawKey: 'rawNeck',
        unit: measurementUnit,
        stroke: '#3498db',
        icon: Ruler,
        showHeaderIcon: false,
        formatValue: (val: number) => formatMeasurement(val, measurementUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(getPrecision('measurement', measurementUnit)),
      },
      {
        key: METRIC_WIDGET_KEYS[2],
        titleKey: 'reports.waist',
        defaultTitle: 'Waist',
        dataKey: 'waist',
        rawKey: 'rawWaist',
        unit: measurementUnit,
        stroke: '#e74c3c',
        icon: Ruler,
        showHeaderIcon: false,
        formatValue: (val: number) => formatMeasurement(val, measurementUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(getPrecision('measurement', measurementUnit)),
      },
      {
        key: METRIC_WIDGET_KEYS[3],
        titleKey: 'reports.hips',
        defaultTitle: 'Hips',
        dataKey: 'hips',
        rawKey: 'rawHips',
        unit: measurementUnit,
        stroke: '#f39c12',
        icon: Ruler,
        showHeaderIcon: false,
        formatValue: (val: number) => formatMeasurement(val, measurementUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(getPrecision('measurement', measurementUnit)),
      },
      {
        key: METRIC_WIDGET_KEYS[4],
        titleKey: 'reports.height',
        defaultTitle: 'Height',
        dataKey: 'height',
        rawKey: 'rawHeight',
        unit: measurementUnit,
        stroke: '#9b59b6',
        icon: Ruler,
        showHeaderIcon: false,
        formatValue: (val: number) => formatMeasurement(val, measurementUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(getPrecision('measurement', measurementUnit)),
      },
      {
        key: METRIC_WIDGET_KEYS[5],
        titleKey: 'reports.bodyFatPercentage',
        defaultTitle: 'Body Fat %',
        dataKey: 'body_fat_percentage',
        rawKey: 'rawBodyFat',
        unit: '%',
        stroke: '#1abc9c',
        icon: Percent,
        showHeaderIcon: false,
        trendKey: 'bodyFatTrend',
        trendRawKey: 'rawBodyFatTrend',
        goalKey: 'bodyFatGoal',
        formatValue: (val: number) => `${val.toFixed(1)}%`,
        axisTickFormat: (value: number) => value.toFixed(1),
      },
      {
        key: METRIC_WIDGET_KEYS[6],
        titleKey: 'reports.muscleMass',
        defaultTitle: 'Muscle Mass',
        dataKey: 'muscle_mass_kg',
        rawKey: 'rawMuscleMass',
        unit: weightUnit === 'st_lbs' ? 'lbs' : weightUnit,
        stroke: '#e67e22',
        icon: Activity,
        showHeaderIcon: false,
        formatValue: (val: number) =>
          formatWeight(val, weightUnit === 'st_lbs' ? 'lbs' : weightUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(
            getPrecision('weight', weightUnit === 'st_lbs' ? 'lbs' : weightUnit)
          ),
      },
      {
        key: METRIC_WIDGET_KEYS[7],
        titleKey: 'reports.boneMass',
        defaultTitle: 'Bone Mass',
        dataKey: 'bone_mass_kg',
        rawKey: 'rawBoneMass',
        unit: weightUnit === 'st_lbs' ? 'lbs' : weightUnit,
        stroke: '#95a5a6',
        icon: Activity,
        showHeaderIcon: false,
        formatValue: (val: number) =>
          formatWeight(val, weightUnit === 'st_lbs' ? 'lbs' : weightUnit),
        axisTickFormat: (value: number) =>
          value.toFixed(
            getPrecision('weight', weightUnit === 'st_lbs' ? 'lbs' : weightUnit)
          ),
      },
      {
        key: METRIC_WIDGET_KEYS[8],
        titleKey: 'reports.bodyWaterPercentage',
        defaultTitle: 'Body Water %',
        dataKey: 'body_water_percentage',
        rawKey: 'rawBodyWater',
        unit: '%',
        stroke: '#3498db',
        icon: Droplet,
        showHeaderIcon: false,
        formatValue: (val: number) => `${val.toFixed(1)}%`,
        axisTickFormat: (value: number) => value.toFixed(1),
      },
      {
        key: METRIC_WIDGET_KEYS[9],
        titleKey: 'reports.bmr',
        defaultTitle: 'BMR',
        dataKey: 'bmr',
        rawKey: 'rawBmr',
        unit: getEnergyUnitString(energyUnit),
        stroke: '#8e44ad',
        icon: Flame,
        showHeaderIcon: false,
        formatValue: (val: number) =>
          `${Math.round(convertEnergy(val, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`,
        axisTickFormat: (value: number) => value.toFixed(0),
      },
      {
        key: 'bmi',
        titleKey: 'reports.bmi',
        defaultTitle: 'BMI',
        dataKey: 'bmi',
        rawKey: 'bmi',
        unit: 'kg/m²',
        stroke: '#c0392b',
        icon: Activity,
        showHeaderIcon: false,
        formatValue: (val: number) => val.toFixed(1),
        axisTickFormat: (value: number) => value.toFixed(1),
      },
      {
        key: 'waist_to_height_ratio',
        titleKey: 'reports.waistToHeightRatio',
        defaultTitle: 'Waist-to-height ratio',
        dataKey: 'waist_to_height_ratio',
        rawKey: 'waist_to_height_ratio',
        unit: '',
        stroke: '#16a085',
        icon: Ruler,
        showHeaderIcon: false,
        referenceY: WAIST_TO_HEIGHT_REFERENCE,
        formatValue: (val: number) => val.toFixed(2),
        axisTickFormat: (value: number) => value.toFixed(2),
      },
      {
        key: 'waist_to_hip_ratio',
        titleKey: 'reports.waistToHipRatio',
        defaultTitle: 'Waist-to-hip ratio',
        dataKey: 'waist_to_hip_ratio',
        rawKey: 'waist_to_hip_ratio',
        unit: '',
        stroke: '#d35400',
        icon: Ruler,
        showHeaderIcon: false,
        referenceY: waistToHipReference,
        formatValue: (val: number) => val.toFixed(2),
        axisTickFormat: (value: number) => value.toFixed(2),
      },
      {
        key: 'relative_fat_mass',
        titleKey: 'reports.relativeFatMass',
        defaultTitle: 'Relative Fat Mass (estimate)',
        dataKey: 'relative_fat_mass',
        rawKey: 'relative_fat_mass',
        unit: '%',
        stroke: '#27ae60',
        icon: Percent,
        showHeaderIcon: false,
        formatValue: (val: number) => `${val.toFixed(1)}%`,
        axisTickFormat: (value: number) => value.toFixed(1),
      },
      {
        key: 'body_fat_estimate_percentage',
        ...(bodyFatAlgorithm === BodyFatAlgorithm.BMI
          ? {
              titleKey: 'checkIn.derivedIndices.bodyFatBmiEstimate',
              defaultTitle: 'Body Fat % (BMI estimate)',
            }
          : {
              titleKey: 'checkIn.derivedIndices.navyBodyFat',
              defaultTitle: 'Body Fat % (Navy estimate)',
            }),
        dataKey: 'body_fat_estimate_percentage',
        rawKey: 'body_fat_estimate_percentage',
        unit: '',
        stroke: '#2980b9',
        icon: Percent,
        showHeaderIcon: false,
        formatValue: (val: number) => `${val.toFixed(1)}%`,
        axisTickFormat: (value: number) => value.toFixed(1),
      },
    ],
    [
      weightUnit,
      measurementUnit,
      energyUnit,
      convertEnergy,
      getEnergyUnitString,
      waistToHipReference,
      bodyFatAlgorithm,
    ]
  );

  // Each chart's own rows: only days with that measurement, so its line joins
  // across the days without one. Weight has its own smoothed trend; every other
  // measurement gets a reading trend (in display and stored units, for the tooltip).
  const seriesByMetric = React.useMemo(
    () =>
      new Map(
        metrics.map((metric) => {
          const rows = chartData.filter(
            (d) => d[metric.dataKey as keyof typeof d]
          );
          const { trendKey, trendRawKey } = trendKeysFor(metric);
          return [
            metric.key,
            metric.trendKey
              ? rows
              : withReadingTrend(
                  withReadingTrend(rows, metric.dataKey, trendKey),
                  metric.rawKey,
                  trendRawKey
                ),
          ];
        })
      ),
    [chartData, metrics]
  );

  return React.useMemo<Widget[]>(() => {
    if (!isMounted) {
      const loadingCard = (heightClass: string) => (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">
              {t('common.loading', 'Loading...')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div
              className={`${heightClass} flex items-center justify-center bg-gray-50 dark:bg-gray-900 rounded-md`}
            >
              <span className="text-xs text-muted-foreground">
                {t('common.loading', 'Loading...')}
              </span>
            </div>
          </CardContent>
        </Card>
      );

      return [
        ...metrics.map((metric) => ({
          key: metric.key,
          title: t(metric.titleKey, metric.defaultTitle),
          icon: metric.icon,
          render: () => loadingCard('h-48'),
        })),
        {
          key: STEPS_WIDGET_KEY,
          title: t('reports.dailySteps', 'Daily Steps'),
          icon: Activity,
          render: () => loadingCard('h-80'),
        },
      ];
    }

    const series = (metric: (typeof metrics)[number]) =>
      seriesByMetric.get(metric.key) ?? [];

    const metricWidgets: Widget[] = metrics.map((metric) => ({
      key: metric.key,
      title: t(metric.titleKey, metric.defaultTitle),
      icon: metric.icon,
      render: () => (
        <ZoomableChart
          title={`${t(metric.titleKey, metric.defaultTitle)}${metric.unit ? ` (${metric.unit})` : ''}`}
        >
          {(isMaximized, zoomLevel) => (
            <Card className={isMaximized ? 'h-full flex flex-col' : ''}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center">
                  {metric.showHeaderIcon && (
                    <metric.icon className="w-4 h-4 mr-2" />
                  )}
                  {t(metric.titleKey, metric.defaultTitle)}
                  {metric.unit ? ` (${metric.unit})` : ''}
                </CardTitle>
                {metric.key === 'body_fat_percentage' &&
                  bodyFatTrendSummary && (
                    <div
                      className="text-xs text-muted-foreground space-y-0.5"
                      data-testid="body-fat-trend-summary"
                    >
                      <p>
                        {(() => {
                          const value = `${bodyFatTrendSummary.currentTrend.toFixed(1)}%`;
                          const rate =
                            bodyFatTrendSummary.weeklyRate !== null
                              ? `${bodyFatTrendSummary.weeklyRate > 0 ? '+' : ''}${bodyFatTrendSummary.weeklyRate.toFixed(1)}%`
                              : null;
                          const date = bodyFatTrendSummary.forecastDate
                            ? formatDateInUserTimezone(
                                bodyFatTrendSummary.forecastDate,
                                'PP'
                              )
                            : null;
                          if (rate && date)
                            return t(
                              'reports.bodyFatTrendRateAndForecast',
                              'Trend {{value}} · {{rate}} per week · Goal projected {{date}}',
                              { value, rate, date }
                            );
                          if (rate)
                            return t(
                              'reports.bodyFatTrendWithRate',
                              'Trend {{value}} · {{rate}} per week',
                              { value, rate }
                            );
                          if (date)
                            return t(
                              'reports.bodyFatTrendWithForecast',
                              'Trend {{value}} · Goal projected {{date}}',
                              { value, date }
                            );
                          return t(
                            'reports.bodyFatTrendSummary',
                            'Trend {{value}}',
                            { value }
                          );
                        })()}
                      </p>
                      {targetBodyFatPercent != null && (
                        <p data-testid="body-fat-goal-line">
                          {bodyFatTrendSummary.impliedWeightKg !== null
                            ? t(
                                'reports.bodyFatGoalWithImpliedWeight',
                                'Goal {{goal}} · about {{weight}} at your current lean mass (estimate)',
                                {
                                  goal: `${targetBodyFatPercent.toFixed(1)}%`,
                                  weight: formatWeight(
                                    bodyFatTrendSummary.impliedWeightKg,
                                    weightUnit
                                  ),
                                }
                              )
                            : t('reports.bodyFatGoal', 'Goal {{goal}}', {
                                goal: `${targetBodyFatPercent.toFixed(1)}%`,
                              })}
                        </p>
                      )}
                    </div>
                  )}
                {metric.key === 'weight' && weightTrendSummary && (
                  <p
                    className="text-xs text-muted-foreground"
                    data-testid="weight-trend-summary"
                  >
                    {(() => {
                      const weight = formatWeight(
                        weightTrendSummary.currentTrend,
                        weightUnit
                      );
                      const rate =
                        weightTrendSummary.weeklyRate !== null
                          ? `${weightTrendSummary.weeklyRate > 0 ? '+' : ''}${formatWeight(
                              weightTrendSummary.weeklyRate,
                              weightUnit
                            )}`
                          : null;
                      const date = weightTrendSummary.forecastDate
                        ? formatDateInUserTimezone(
                            weightTrendSummary.forecastDate,
                            'PP'
                          )
                        : null;
                      if (rate && date)
                        return t(
                          'reports.weightTrendRateAndForecast',
                          'Trend {{weight}} · {{rate}} per week · Goal projected {{date}}',
                          { weight, rate, date }
                        );
                      if (rate)
                        return t(
                          'reports.weightTrendWithRate',
                          'Trend {{weight}} · {{rate}} per week',
                          { weight, rate }
                        );
                      if (date)
                        return t(
                          'reports.weightTrendWithForecast',
                          'Trend {{weight}} · Goal projected {{date}}',
                          { weight, date }
                        );
                      return t(
                        'reports.weightTrendSummary',
                        'Trend {{weight}}',
                        {
                          weight,
                        }
                      );
                    })()}
                  </p>
                )}
              </CardHeader>
              <CardContent
                className={`grow min-h-0 ${isMaximized ? 'flex flex-col' : ''}`}
              >
                <div
                  className={
                    (isMaximized ? 'grow min-h-0' : 'h-48') + ' min-w-0'
                  }
                >
                  <ResponsiveContainer
                    width={isMaximized ? `${100 * zoomLevel}%` : '100%'}
                    height="100%"
                    minWidth={0}
                    minHeight={0}
                    debounce={100}
                  >
                    <LineChart
                      syncId={REPORTS_CHART_SYNC_ID}
                      syncMethod={syncMethod}
                      data={series(metric)}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <YearBoundaryLines
                        points={series(metric)}
                        mode={chartScaleMode}
                      />
                      <MedicationMarkLines
                        points={series(metric)}
                        marks={medicationMarks}
                        mode={chartScaleMode}
                      />
                      <XAxis
                        {...getTimeXAxisProps({
                          chartScaleMode,
                          formatDate: formatDateInUserTimezone,
                        })}
                        fontSize={10}
                        tickCount={
                          isMaximized
                            ? Math.max(chartData.length, 10)
                            : undefined
                        }
                      />
                      <YAxis
                        fontSize={10}
                        domain={
                          getYAxisDomain(
                            series(metric),
                            metric.dataKey,
                            'goalKey' in metric && metric.goalKey
                              ? [metric.goalKey]
                              : undefined
                          ) || undefined
                        }
                        tickFormatter={metric.axisTickFormat}
                      />
                      <Tooltip
                        labelFormatter={(value, payload) => {
                          const date = formatDateForChart(value);
                          const source = readingSourceName(
                            payload?.[0]?.payload?.sources?.[metric.dataKey]
                          );
                          return source
                            ? `${date} · ${t(
                                'reports.sourceMarkers.tooltip',
                                'Source: {{source}}',
                                { source }
                              )}`
                            : date;
                        }}
                        formatter={(
                          _value: unknown,
                          name: unknown,
                          props: { payload?: Record<string, number> }
                        ) => {
                          const isTrend =
                            name === trendKeysFor(metric).trendKey;
                          const rawKey = isTrend
                            ? trendKeysFor(metric).trendRawKey
                            : metric.rawKey;
                          return [
                            props.payload && props.payload[rawKey] !== undefined
                              ? metric.formatValue(
                                  props.payload[rawKey] as number
                                )
                              : '-',
                            isTrend
                              ? t('reports.weightTrend', 'Trend')
                              : t(metric.titleKey, metric.defaultTitle),
                          ];
                        }}
                        contentStyle={{
                          backgroundColor: 'hsl(var(--background))',
                        }}
                      />
                      <Line
                        type="monotone"
                        dataKey={metric.dataKey}
                        stroke={metric.stroke}
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      {metric.dataKey === 'weight' && maintenanceRange && (
                        <ReferenceArea
                          y1={convertWeight(
                            maintenanceRange.lowKg,
                            'kg',
                            displayWeightUnit
                          )}
                          y2={convertWeight(
                            maintenanceRange.highKg,
                            'kg',
                            displayWeightUnit
                          )}
                          fill="hsl(var(--primary))"
                          fillOpacity={0.1}
                          ifOverflow="extendDomain"
                        />
                      )}
                      {'goalKey' in metric &&
                        metric.goalKey &&
                        targetBodyFatPercent != null && (
                          <ReferenceLine
                            y={targetBodyFatPercent}
                            stroke="hsl(var(--muted-foreground))"
                            strokeDasharray="6 4"
                            ifOverflow="extendDomain"
                            label={{
                              value: t('reports.goalLine', 'Goal'),
                              position: 'insideTopRight',
                              fontSize: 10,
                              fill: 'hsl(var(--muted-foreground))',
                            }}
                          />
                        )}
                      {'referenceY' in metric && metric.referenceY != null && (
                        <ReferenceLine
                          y={metric.referenceY}
                          stroke="hsl(var(--muted-foreground))"
                          strokeDasharray="6 4"
                          ifOverflow="extendDomain"
                          label={{
                            value: t('reports.referenceLine', 'Reference'),
                            position: 'insideTopRight',
                            fontSize: 10,
                            fill: 'hsl(var(--muted-foreground))',
                          }}
                        />
                      )}
                      {series(metric).some(
                        (d) => trendKeysFor(metric).trendKey in d
                      ) && (
                        <Line
                          type="monotone"
                          dataKey={trendKeysFor(metric).trendKey}
                          stroke="hsl(var(--foreground))"
                          strokeWidth={2}
                          strokeDasharray="5 3"
                          dot={false}
                          isAnimationActive={false}
                        />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}
        </ZoomableChart>
      ),
    }));

    const glucoseWidget: Widget = {
      key: GLUCOSE_WIDGET_KEY,
      title: t('reports.glucose.title', 'Blood glucose'),
      icon: Activity,
      render: () => <GlucoseCard startDate={startDate} endDate={endDate} />,
    };

    const expenditureWidget: Widget = {
      key: EXPENDITURE_WIDGET_KEY,
      title: t('reports.expenditure.title', 'Expenditure'),
      icon: Flame,
      render: () => (
        <ExpenditureCard
          startDate={startDate}
          endDate={endDate}
          weightTrendKgByDate={dailyTrendByDate}
        />
      ),
    };

    const stepsWidget: Widget = {
      key: STEPS_WIDGET_KEY,
      title: t('reports.dailySteps', 'Daily Steps'),
      icon: Activity,
      render: () => (
        <ZoomableChart title={t('reports.dailySteps', 'Daily Steps')}>
          {(isMaximized, zoomLevel) => (
            <Card className={isMaximized ? 'h-full flex flex-col' : ''}>
              <CardHeader>
                <CardTitle className="flex items-center">
                  <Activity className="w-5 h-5 mr-2" />
                  {t('reports.dailySteps', 'Daily Steps')}
                </CardTitle>
              </CardHeader>
              <CardContent
                className={`grow min-h-0 ${isMaximized ? 'flex flex-col' : ''}`}
              >
                <div
                  className={
                    (isMaximized ? 'grow min-h-0' : 'h-80') + ' min-w-0'
                  }
                >
                  <ResponsiveContainer
                    width={isMaximized ? `${100 * zoomLevel}%` : '100%'}
                    height="100%"
                    minWidth={0}
                    minHeight={0}
                    debounce={100}
                  >
                    <BarChart
                      data={chartData.filter(
                        (d) => d.steps !== undefined && d.steps !== null
                      )}
                      syncId={REPORTS_CHART_SYNC_ID}
                      syncMethod={syncMethod}
                      maxBarSize={getTimeAwareMaxBarSize(chartScaleMode)}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <YearBoundaryLines
                        points={chartData.filter(
                          (d) => d.steps !== undefined && d.steps !== null
                        )}
                        mode={chartScaleMode}
                      />
                      <XAxis
                        {...getTimeXAxisProps({
                          chartScaleMode,
                          formatDate: formatDateInUserTimezone,
                        })}
                        tickCount={
                          isMaximized
                            ? Math.max(chartData.length, 10)
                            : undefined
                        }
                      />
                      <YAxis
                        domain={
                          getYAxisDomain(
                            chartData.filter(
                              (d) => d.steps !== undefined && d.steps !== null
                            ),
                            'steps'
                          ) || undefined
                        }
                        tickFormatter={(value) => Math.round(value).toString()}
                      />
                      <Tooltip
                        labelFormatter={(value) => formatDateForChart(value)}
                        contentStyle={{
                          backgroundColor: 'hsl(var(--background))',
                        }}
                      />
                      <Bar
                        dataKey="steps"
                        fill="#2ecc71"
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}
        </ZoomableChart>
      ),
    };

    const customWidgets: Widget[] = customCategories
      .filter(
        (c) =>
          c.data_type === 'numeric' && !HIDDEN_CUSTOM_METRICS.includes(c.name)
      )
      .map((category) => {
        const categoryLabel = healthMetricLabel(
          category.name,
          category.display_name,
          t
        );
        const resolvedDisplayUnit = resolveCustomCategoryDisplayUnit(
          category.measurement_type,
          measurementUnit,
          weightUnit
        );
        const categoryUnit = healthMetricUnitLabel(resolvedDisplayUnit, t);
        const title = `${categoryLabel} (${categoryUnit})`;

        const categoryData = customMeasurementsData.filter(
          (m) => m.category_id === category.id
        );

        return {
          key: customCategoryWidgetKey(category.id),
          title,
          icon: Activity,
          render: () => (
            <CustomMeasurementChart
              category={category}
              data={categoryData}
              medicationMarks={medicationMarks}
            />
          ),
        };
      });

    return [
      ...metricWidgets,
      expenditureWidget,
      glucoseWidget,
      stepsWidget,
      ...customWidgets,
    ];
  }, [
    isMounted,
    dailyTrendByDate,
    metrics,
    chartData,
    seriesByMetric,
    weightTrendSummary,
    bodyFatTrendSummary,
    targetBodyFatPercent,
    weightUnit,
    t,
    formatDateForChart,
    formatDateInUserTimezone,
    getYAxisDomain,
    chartScaleMode,
    syncMethod,
    startDate,
    endDate,
    customCategories,
    customMeasurementsData,
    measurementUnit,
    medicationMarks,
    maintenanceRange,
    convertWeight,
    displayWeightUnit,
  ]);
}
