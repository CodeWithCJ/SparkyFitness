import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Activity } from 'lucide-react';
import ZoomableChart from '@/components/ZoomableChart';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { MedicationMarkLines } from '@/components/MedicationMarkLines';
import type { MedicationMark } from '@/utils/medicationMarks';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatCustomChartData } from '@/utils/reportUtil';
import {
  ReadingSourceDot,
  ReadingSourceLegend,
} from '@/components/ReadingSourceMarkers';
import {
  readingSourceName,
  sourceMarkerPlan,
} from '@/utils/readingSourceMarkers';
import {
  calculateSmartYAxisDomain,
  createDateTickFormatter,
  createTimeSyncMethod,
  getChartConfig,
  getTimeXAxisProps,
  prepareTimeChartData,
  withReadingTrend,
  REPORTS_CHART_SYNC_ID,
} from '@/utils/chartUtils';
import { useMemo } from 'react';
import {
  healthMetricLabel,
  healthMetricUnitLabel,
} from '@/utils/healthMetricLabels';
import {
  CustomCategoriesResponse,
  CustomMeasurementsResponse,
  getPrecision,
} from '@workspace/shared';

const VALUE_LINE_COLOR = '#8884d8';

interface CustomMeasurementChartProps {
  category: CustomCategoriesResponse;
  data: CustomMeasurementsResponse[];
  /** Days a medication's dose started or changed. */
  medicationMarks?: readonly MedicationMark[];
}

const NO_MEDICATION_MARKS: MedicationMark[] = [];

export default function CustomMeasurementChart({
  category,
  data,
  medicationMarks = NO_MEDICATION_MARKS,
}: CustomMeasurementChartProps) {
  const { t } = useTranslation();
  const {
    weightUnit: defaultWeightUnit,
    convertWeight,
    measurementUnit: defaultMeasurementUnit,
    convertMeasurement,
    loggingLevel,
    chartScaleMode,
    formatDateInUserTimezone,
  } = usePreferences();

  const syncMethod = useMemo(() => createTimeSyncMethod(), []);
  const formatChartDate = useMemo(
    () => createDateTickFormatter(formatDateInUserTimezone),
    [formatDateInUserTimezone]
  );

  const getCustomYAxisDomain = (chartData: { value: number | null }[]) => {
    const config = getChartConfig('value');
    return calculateSmartYAxisDomain(chartData, 'value', {
      marginPercent: config.marginPercent,
      minRangeThreshold: config.minRangeThreshold,
    });
  };

  const categoryLabel = healthMetricLabel(
    category.name,
    category.display_name,
    t
  );
  const unitLower = category.measurement_type.toLowerCase();
  const isConvertibleWeight = ['kg', 'lbs', 'st_lbs'].includes(unitLower);
  const isConvertibleLength = [
    'cm',
    'inches',
    'ft_in',
    'length',
    'distance',
  ].includes(unitLower);
  const resolvedDisplayUnit = isConvertibleWeight
    ? defaultWeightUnit === 'st_lbs'
      ? 'lbs'
      : defaultWeightUnit
    : isConvertibleLength
      ? defaultMeasurementUnit === 'ft_in'
        ? 'inches'
        : defaultMeasurementUnit
      : category.measurement_type;
  const categoryUnit = healthMetricUnitLabel(resolvedDisplayUnit, t);

  const chartData = useMemo(
    () =>
      withReadingTrend(
        prepareTimeChartData(
          formatCustomChartData(
            category,
            data,
            loggingLevel,
            convertMeasurement,
            defaultMeasurementUnit,
            convertWeight,
            defaultWeightUnit
          ),
          chartScaleMode
        ),
        'value',
        'trend'
      ),
    [
      category,
      data,
      loggingLevel,
      convertMeasurement,
      defaultMeasurementUnit,
      convertWeight,
      defaultWeightUnit,
      chartScaleMode,
    ]
  );

  const { sources, showMarkers } = useMemo(
    () => sourceMarkerPlan(chartData),
    [chartData]
  );
  const sourceShapes = useMemo(
    () => new Map(sources.map(({ name, shape }) => [name, shape])),
    [sources]
  );

  const displayTitle = `${categoryLabel} (${categoryUnit})`;

  return (
    <ZoomableChart
      title={t(
        'reports.customMeasurementChartTitle',
        '{{categoryName}} ({{measurementType}})',
        {
          categoryName: categoryLabel,
          measurementType: categoryUnit,
        }
      )}
    >
      {(isMaximized, zoomLevel) => (
        <Card className={isMaximized ? 'h-full flex flex-col' : ''}>
          <CardHeader>
            <CardTitle className="flex items-center">
              <Activity className="w-5 h-5 mr-2" />
              {displayTitle}
            </CardTitle>
            {sources.length >= 2 && (
              <ReadingSourceLegend
                sources={sources}
                showShapes={showMarkers}
                color={VALUE_LINE_COLOR}
              />
            )}
          </CardHeader>
          <CardContent
            className={`grow min-h-0 ${isMaximized ? 'flex flex-col' : ''}`}
          >
            <div
              className={(isMaximized ? 'grow min-h-0' : 'h-80') + ' min-w-0'}
            >
              <ResponsiveContainer
                width={isMaximized ? `${100 * zoomLevel}%` : '100%'}
                height="100%"
                minWidth={0}
                minHeight={0}
                debounce={100}
              >
                <LineChart
                  data={chartData}
                  syncId={REPORTS_CHART_SYNC_ID}
                  syncMethod={syncMethod}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <YearBoundaryLines points={chartData} mode={chartScaleMode} />
                  <MedicationMarkLines
                    points={chartData}
                    marks={medicationMarks}
                    mode={chartScaleMode}
                  />
                  <XAxis
                    {...getTimeXAxisProps({
                      chartScaleMode,
                      formatDate: formatDateInUserTimezone,
                    })}
                  />
                  <YAxis
                    type="number"
                    domain={getCustomYAxisDomain(chartData) || undefined}
                    tickFormatter={(value) =>
                      value.toFixed(
                        getPrecision('measurement', category.measurement_type)
                      )
                    }
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        const dataPoint = payload[0]?.payload;
                        const unit = resolvedDisplayUnit;
                        const numericValue = Number(dataPoint?.value);
                        const trendValue = dataPoint?.trend;
                        const sourceName = readingSourceName(dataPoint?.source);

                        return (
                          <div className="p-2 bg-background border rounded-md shadow-md">
                            <p className="label">{`${formatChartDate(label)} `}</p>
                            {!isNaN(numericValue) ? (
                              <p className="intro">{`${numericValue.toFixed(getPrecision('measurement', unit))} ${unit} `}</p>
                            ) : (
                              <p className="intro">
                                {t('reports.notApplicable', 'N/A')}
                              </p>
                            )}
                            {typeof trendValue === 'number' && (
                              <p className="desc">{`${t('reports.weightTrend', 'Trend')}: ${trendValue.toFixed(getPrecision('measurement', unit))} ${unit}`}</p>
                            )}
                            {sourceName && (
                              <p className="desc">
                                {t(
                                  'reports.sourceMarkers.tooltip',
                                  'Source: {{source}}',
                                  { source: sourceName }
                                )}
                              </p>
                            )}
                            {!!dataPoint?.notes && (
                              <p className="desc" style={{ marginTop: '5px' }}>
                                {t('reports.notes', 'Notes: ') +
                                  dataPoint.notes}
                              </p>
                            )}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke={VALUE_LINE_COLOR}
                    strokeWidth={2}
                    dot={
                      showMarkers
                        ? ({ cx, cy, payload, index }) => (
                            <ReadingSourceDot
                              key={index}
                              cx={cx}
                              cy={cy}
                              source={payload?.source}
                              shapes={sourceShapes}
                              color={VALUE_LINE_COLOR}
                            />
                          )
                        : false
                    }
                    isAnimationActive={false}
                  />
                  {chartData.some((d) => 'trend' in d) && (
                    <Line
                      type="monotone"
                      dataKey="trend"
                      stroke="hsl(var(--foreground))"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                      dot={false}
                      connectNulls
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
  );
}
