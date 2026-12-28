import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { CustomReportResponse } from '@workspace/shared';

import {
  useCustomReportMedicationMarks,
  useCustomReportRows,
} from '../../hooks/useCustomReports';
import { useToday } from '../../hooks/useDeviceClock';
import type { HealthTrendDateRange } from '../../types/healthTrends';
import { customReportUnitsById } from '../../utils/customReportUnits';
import { trendRangeBounds } from '../../utils/trendRange';
import CustomReportChart from './CustomReportChart';

interface CustomReportTrendPageProps {
  report: CustomReportResponse;
  /** The Health Trends pager's window, which the report follows. */
  range: HealthTrendDateRange;
}

/**
 * A pinned custom report as a Health Trends page: its name over the compact chart for
 * the pager's window. The window is not part of a report, so it follows the pager.
 */
const CustomReportTrendPage: React.FC<CustomReportTrendPageProps> = ({
  report,
  range,
}) => {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const today = useToday();
  const { startDate, endDate } = useMemo(
    () => trendRangeBounds(range, today),
    [range, today]
  );
  const data = useCustomReportRows({ report, startDate, endDate });
  const medicationMarks = useCustomReportMedicationMarks({
    report,
    startDate,
    endDate,
  });
  const unitById = useMemo(
    () => customReportUnitsById(report.config, data.units, t, data.categories),
    [report.config, data.units, t, data.categories]
  );

  const message = data.serverTooOld
    ? t('customReports.serverTooOld', {
        defaultValue:
          'Your server is too old for custom charts. Update it to use them here.',
      })
    : data.isError
      ? t('customReports.dataFailed', {
          defaultValue: 'Failed to load this chart.',
        })
      : data.rows.length === 0
        ? t('customReports.noData', {
            defaultValue: 'Nothing recorded for this chart in this period.',
          })
        : null;

  return (
    <View
      className="bg-surface rounded-xl p-4 my-2 shadow-sm"
      testID={`custom-report-page-${report.id}`}
    >
      <Text
        className="text-text-primary text-lg font-semibold mb-2"
        numberOfLines={1}
      >
        {report.name}
      </Text>
      {data.isLoading ? (
        <View className="h-40 items-center justify-center">
          <ActivityIndicator color={accent} />
        </View>
      ) : message ? (
        <View className="h-40 items-center justify-center">
          <Text className="text-text-muted text-sm text-center">{message}</Text>
        </View>
      ) : (
        <CustomReportChart
          config={report.config}
          rows={data.rows}
          unitById={unitById}
          medicationMarks={medicationMarks}
          firstDayOfWeek={data.firstDayOfWeek}
          compact
        />
      )}
    </View>
  );
};

export default CustomReportTrendPage;
