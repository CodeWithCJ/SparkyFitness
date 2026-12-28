import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Switch,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  customReportSeriesStats,
  customReportTrend,
  type CustomReportResponse,
} from '@workspace/shared';

import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useCustomReportList,
  useCustomReportMedicationMarks,
  useCustomReportRows,
} from '../hooks/useCustomReports';
import { useReportCustomization } from '../hooks/useReportCustomization';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  countLivePins,
  MAX_PINNED_CUSTOM_REPORTS,
  selectPinnedCustomReports,
} from '../utils/pinnedCustomReports';
import { formatLocalizedNumber } from '../localization';
import { customReportUnitsById } from '../utils/customReportUnits';
import Button from '../components/ui/Button';
import ReportScreenLayout from '../components/reports/ReportScreenLayout';
import ReportSummaryCard, {
  type ReportSummaryRow,
} from '../components/reports/ReportSummaryCard';
import CustomReportChart from '../components/reports/CustomReportChart';
import type { RootStackScreenProps } from '../types/navigation';

type CustomReportsScreenProps = RootStackScreenProps<'CustomReports'>;

const formatNumber = (value: number): string =>
  formatLocalizedNumber(value, { maximumFractionDigits: 2 });

const formatSigned = (value: number): string =>
  `${value > 0 ? '+' : ''}${formatNumber(value)}`;

const Message: React.FC<{ text: string; testID: string }> = ({
  text,
  testID,
}) => (
  <View className="bg-surface rounded-xl p-4 my-2 shadow-sm" testID={testID}>
    <Text className="text-text-secondary text-sm">{text}</Text>
  </View>
);

const CustomReportsScreen: React.FC<CustomReportsScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  const header = useScreenHeader({
    title: t('customReports.title', { defaultValue: 'Custom charts' }),
    left: { kind: 'back' },
  });
  const { window: reportWindow, rangeProps } = useReportCustomization();
  const list = useCustomReportList();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const pinnedIds = useAppPreferencesStore((s) => s.pinnedCustomReportIds);
  const setCustomReportPinned = useAppPreferencesStore(
    (s) => s.setCustomReportPinned
  );

  // A report deleted on the web while this was open falls back to the first one.
  const report: CustomReportResponse | undefined =
    list.reports.find((item) => item.id === pickedId) ?? list.reports[0];

  const data = useCustomReportRows({
    report,
    startDate: reportWindow.startDate,
    endDate: reportWindow.endDate,
  });
  const medicationMarks = useCustomReportMedicationMarks({
    report,
    startDate: reportWindow.startDate,
    endDate: reportWindow.endDate,
  });

  const pinnedButHidden =
    report !== undefined &&
    pinnedIds.includes(report.id) &&
    !selectPinnedCustomReports(list.reports, pinnedIds).some(
      (item) => item.id === report.id
    );

  const unitById = useMemo(
    () =>
      report
        ? customReportUnitsById(report.config, data.units, t, data.categories)
        : {},
    [report, data.units, t, data.categories]
  );

  const summaryRows = useMemo<ReportSummaryRow[]>(() => {
    if (!report) return [];
    const bucketWord = {
      day: t('customReports.perDay', { defaultValue: 'per day' }),
      week: t('customReports.perWeek', { defaultValue: 'per week' }),
      month: t('customReports.perMonth', { defaultValue: 'per month' }),
    }[report.config.bucket];
    return report.config.series.flatMap((series) => {
      const stats = customReportSeriesStats(data.rows, series.id);
      if (!stats) return [];
      const unit = unitById[series.id] ? ` ${unitById[series.id]}` : '';
      const trend = series.trend
        ? customReportTrend(data.rows, series.id, report.config.bucket)
        : null;
      const parts = [
        t('customReports.latest', {
          defaultValue: 'Latest {{value}}',
          value: formatNumber(stats.last),
        }),
        t('customReports.low', {
          defaultValue: 'Low {{value}}',
          value: formatNumber(stats.min),
        }),
        t('customReports.high', {
          defaultValue: 'High {{value}}',
          value: formatNumber(stats.max),
        }),
        t('customReports.change', {
          defaultValue: 'Change {{value}}',
          value: formatSigned(stats.change),
        }),
        ...(trend
          ? [
              t('customReports.trend', {
                defaultValue: 'Trend {{value}} {{per}}',
                value: formatSigned(trend.slopePerBucket),
                per: bucketWord,
              }),
            ]
          : []),
      ];
      return [
        {
          label: series.label,
          value: `${formatNumber(stats.mean)}${unit}`,
          hint: parts.join(' · '),
          testID: `custom-report-summary-${series.id}`,
        },
      ];
    });
  }, [report, data.rows, unitById, t]);

  let body: React.ReactNode;
  if (list.isLoading) {
    body = (
      <View className="py-10 items-center" testID="custom-reports-loading">
        <ActivityIndicator color={accent} />
      </View>
    );
  } else if (list.serverTooOld) {
    body = (
      <Message
        testID="custom-reports-too-old"
        text={t('customReports.serverTooOld', {
          defaultValue:
            'Your server is too old for custom charts. Update it to use them here.',
        })}
      />
    );
  } else if (list.isError) {
    body = (
      <Message
        testID="custom-reports-error"
        text={t('customReports.loadFailed', {
          defaultValue: 'Failed to load your custom charts.',
        })}
      />
    );
  } else if (!report) {
    body = (
      <>
        <Message
          testID="custom-reports-empty"
          text={t('customReports.empty', {
            defaultValue:
              'No custom charts yet. Create one here, or in Reports → Custom on the web, and it shows up on both.',
          })}
        />
        <Button
          variant="primary"
          testID="custom-report-new"
          onPress={() => navigation.navigate('CustomReportEdit')}
        >
          {t('customReports.new', { defaultValue: 'New report' })}
        </Button>
      </>
    );
  } else {
    body = (
      <>
        {list.reports.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="mb-2"
            testID="custom-report-picker"
          >
            {list.reports.map((item) => {
              const selected = item.id === report.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setPickedId(item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  testID={`custom-report-pick-${item.id}`}
                  className={`px-3 py-1.5 mr-2 rounded-full border ${
                    selected
                      ? 'bg-accent-primary border-accent-primary'
                      : 'bg-surface border-border-subtle'
                  }`}
                >
                  <Text
                    className={`text-sm ${
                      selected
                        ? 'text-white font-semibold'
                        : 'text-text-primary'
                    }`}
                    numberOfLines={1}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <View className="bg-surface rounded-xl p-4 my-2 shadow-sm">
          <View className="flex-row items-center mb-2">
            <Text className="flex-1 text-text-primary text-lg font-semibold">
              {report.name}
            </Text>
            <Button
              variant="ghost"
              testID="custom-report-edit"
              onPress={() =>
                navigation.navigate('CustomReportEdit', { reportId: report.id })
              }
            >
              {t('customReports.edit.editAction', { defaultValue: 'Edit' })}
            </Button>
          </View>
          {data.isLoading ? (
            <View className="h-40 items-center justify-center">
              <ActivityIndicator color={accent} />
            </View>
          ) : data.serverTooOld ? (
            <Text className="text-text-muted text-sm">
              {t('customReports.serverTooOld', {
                defaultValue:
                  'Your server is too old for custom charts. Update it to use them here.',
              })}
            </Text>
          ) : data.isError ? (
            <Text className="text-text-muted text-sm">
              {t('customReports.dataFailed', {
                defaultValue: 'Failed to load this chart.',
              })}
            </Text>
          ) : data.rows.length === 0 ? (
            <Text className="text-text-muted text-sm">
              {t('customReports.noData', {
                defaultValue: 'Nothing recorded for this chart in this period.',
              })}
            </Text>
          ) : (
            <CustomReportChart
              config={report.config}
              rows={data.rows}
              unitById={unitById}
              medicationMarks={medicationMarks}
              firstDayOfWeek={data.firstDayOfWeek}
            />
          )}
        </View>

        <View className="bg-surface rounded-xl px-4 py-3 my-2 shadow-sm flex-row items-center">
          <View className="flex-1 mr-3">
            <Text className="text-text-primary text-sm font-semibold">
              {t('customReports.pin', { defaultValue: 'Show on Dashboard' })}
            </Text>
            <Text className="text-text-muted text-xs mt-0.5">
              {t('customReports.pinHint', {
                defaultValue:
                  'Adds this chart to your Health Trends. Up to {{max}}.',
                max: MAX_PINNED_CUSTOM_REPORTS,
              })}
            </Text>
            {pinnedButHidden ? (
              <Text
                testID="custom-report-pin-inactive"
                className="text-icon-danger text-xs mt-0.5"
              >
                {t('customReports.pinInactive', {
                  defaultValue:
                    'Not shown: {{max}} other charts are already on the Dashboard.',
                  max: MAX_PINNED_CUSTOM_REPORTS,
                })}
              </Text>
            ) : null}
          </View>
          <Switch
            testID="custom-report-pin"
            accessibilityLabel={t('customReports.pin', {
              defaultValue: 'Show on Dashboard',
            })}
            value={pinnedIds.includes(report.id)}
            disabled={
              !pinnedIds.includes(report.id) &&
              countLivePins(
                pinnedIds,
                list.reports.map((item) => item.id)
              ) >= MAX_PINNED_CUSTOM_REPORTS
            }
            onValueChange={(value) =>
              setCustomReportPinned(
                report.id,
                value,
                list.reports.map((item) => item.id)
              )
            }
          />
        </View>

        {summaryRows.length > 0 ? (
          <ReportSummaryCard
            title={t('customReports.summary', { defaultValue: 'Summary' })}
            rows={summaryRows}
          />
        ) : null}

        <Button
          variant="secondary"
          testID="custom-report-new"
          className="mt-2"
          onPress={() => navigation.navigate('CustomReportEdit')}
        >
          {t('customReports.new', { defaultValue: 'New report' })}
        </Button>
      </>
    );
  }

  return (
    <ReportScreenLayout header={header} {...rangeProps}>
      {body}
    </ReportScreenLayout>
  );
};

export default CustomReportsScreen;
