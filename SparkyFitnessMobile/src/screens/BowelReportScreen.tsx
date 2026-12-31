import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  BOWEL_CONSISTENCIES,
  knownBowelCount,
  type BowelDay,
} from '@workspace/shared';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useReportCustomization } from '../hooks/useReportCustomization';
import { useBowelHistory } from '../hooks/useBowelTracking';
import { formatLocalizedNumber } from '../localization';
import ReportScreenLayout from '../components/reports/ReportScreenLayout';
import ReportSummaryCard from '../components/reports/ReportSummaryCard';
import ReportHighlights, {
  type ReportHighlight,
} from '../components/reports/ReportHighlights';
import TrendBarChart from '../components/TrendBarChart';
import StatusView from '../components/StatusView';
import { formatTooltipDate } from '../components/charts/chartFormatting';
import { usePreferences } from '../hooks/usePreferences';
import { formatLocalizedTimeOfDay } from '../utils/medicationScheduleLocalization';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'BowelReport'>;

/** The history endpoint answers at most this many days. */
const MAX_DAYS = 366;

const countOf = (d: BowelDay) => d.count;
const hourText = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** Reports → Bowel: how often, what consistency and when, over the window. */
const BowelReportScreen: React.FC<Props> = () => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const {
    window: reportWindow,
    rangeProps,
    isSectionShown,
  } = useReportCustomization();
  const endDate = reportWindow.endDate;
  const earliest = addDays(endDate, -(MAX_DAYS - 1));
  const startDate =
    reportWindow.startDate < earliest ? earliest : reportWindow.startDate;

  const query = useBowelHistory(startDate, endDate);

  const header = useScreenHeader({
    title: t('bowelReport.title', { defaultValue: 'Bowel movements' }),
    left: { kind: 'back' },
  });

  const history = query.data;
  const days = useMemo(
    () => (history?.days ?? []).map((d) => ({ ...d, day: d.date })),
    [history?.days]
  );
  const formatTooltip = useCallback(
    (d: BowelDay & { day: string }) => {
      const date = formatTooltipDate(d.day);
      const count = knownBowelCount(d);
      // A day with nothing logged is unknown, not zero.
      if (count === null) {
        return t('bowelReport.tooltipUnlogged', {
          defaultValue: 'Nothing logged · {{date}}',
          date,
        });
      }
      return t('bowelReport.tooltip', {
        defaultValue: '{{formattedCount}} movements · {{date}}',
        count,
        formattedCount: formatLocalizedNumber(count),
        date,
      });
    },
    [t]
  );

  const loadFailed = t('bowelReport.loadError', {
    defaultValue: 'Failed to load the bowel report.',
  });
  const emptyText = t('bowelReport.empty', {
    defaultValue: 'Nothing logged in this period',
  });

  if (!history) {
    return (
      <ReportScreenLayout header={header} {...rangeProps}>
        <StatusView
          loading={query.isLoading}
          icon="chart-bar"
          iconTone="muted"
          inline
          title={query.isError ? loadFailed : undefined}
          action={
            query.isError
              ? {
                  label: t('common.retry', { defaultValue: 'Retry' }),
                  onPress: () => void query.refetch(),
                  variant: 'primary',
                }
              : undefined
          }
        />
      </ReportScreenLayout>
    );
  }

  const { summary, usual_time: usual, days_since_last: since } = history;
  const hasData = summary.logged_days > 0;
  const ofTotal = (count: number, total: number) =>
    t('bowelReport.ofTotal', {
      defaultValue: '{{formattedCount}} of {{formattedTotal}}',
      count,
      formattedCount: formatLocalizedNumber(count),
      formattedTotal: formatLocalizedNumber(total),
    });
  const clock = (hour: number) =>
    formatLocalizedTimeOfDay(
      hourText(hour),
      undefined,
      preferences?.time_format
    );

  const highlights: ReportHighlight[] = [
    {
      label: t('bowelReport.perDay', { defaultValue: 'Per logged day' }),
      value:
        summary.per_day == null
          ? '-'
          : formatLocalizedNumber(Math.round(summary.per_day * 10) / 10),
      testID: 'bowel-highlight-per-day',
    },
    {
      label: t('bowelReport.daysSince', { defaultValue: 'Days since last' }),
      value: since == null ? '-' : formatLocalizedNumber(since),
      testID: 'bowel-highlight-since',
    },
    {
      label: t('bowelReport.usualTime', { defaultValue: 'Usual time' }),
      value: usual
        ? `${clock(usual.start_hour)} - ${clock(usual.end_hour)}`
        : '-',
      testID: 'bowel-highlight-time',
    },
  ];

  const consistencyLabels = {
    hard: t('bowel.consistency.hard', { defaultValue: 'Hard (1-2)' }),
    typical: t('bowel.consistency.typical', { defaultValue: 'Typical (3-4)' }),
    loose: t('bowel.consistency.loose', { defaultValue: 'Loose (5-7)' }),
  };

  return (
    <ReportScreenLayout header={header} {...rangeProps}>
      {!hasData ? (
        <StatusView
          icon="chart-bar"
          iconTone="muted"
          inline
          title={emptyText}
        />
      ) : (
        <>
          {isSectionShown('bowel.overview') ? (
            <ReportHighlights items={highlights} />
          ) : null}
          {isSectionShown('bowel.chart') ? (
            <TrendBarChart
              data={days}
              isLoading={false}
              isError={false}
              range={reportWindow.chartRange}
              title={t('bowelReport.chart', {
                defaultValue: 'Movements per day',
              })}
              getValue={countOf}
              formatTooltip={formatTooltip}
              errorText={loadFailed}
              emptyText={emptyText}
              testIDPrefix="bowel-movements"
            />
          ) : null}
          {isSectionShown('bowel.consistency') ? (
            <ReportSummaryCard
              title={t('bowelReport.consistency', {
                defaultValue: 'Consistency',
              })}
              rows={[
                ...BOWEL_CONSISTENCIES.map((group) => ({
                  label: consistencyLabels[group],
                  value: ofTotal(
                    summary.consistency[group],
                    summary.typed_movements
                  ),
                  testID: `bowel-consistency-${group}`,
                })),
                {
                  label: t('bowelReport.noMovementDays', {
                    defaultValue: 'Days marked no movement',
                  }),
                  value: formatLocalizedNumber(summary.no_movement_days),
                  testID: 'bowel-no-movement-days',
                },
              ]}
            />
          ) : null}
        </>
      )}
    </ReportScreenLayout>
  );
};

export default BowelReportScreen;
