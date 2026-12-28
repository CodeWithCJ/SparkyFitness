import React from 'react';
import { useTranslation } from 'react-i18next';
import { SLEEP_STAGE_COLORS } from '@/types';
import { sleepScoreOf } from '@workspace/shared';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { CombinedSleepData, SleepStageEvent } from '@/types';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/contexts/PreferencesContext';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { debug } from '@/utils/logging';
import { getUserLoggingLevel } from '@/utils/userPreferences';
import {
  formatSecondsToHHMM,
  formatTimeInZone,
  mainSleepZone,
  sleepEntryZone,
} from '@/utils/timeFormatters';
import {
  HIGH_DEBT_THRESHOLD_HOURS,
  GOOD_SLEEP_SCORE_THRESHOLD,
} from '@/constants/sleep';

interface SleepAnalyticsTableProps {
  combinedSleepData: CombinedSleepData[];
  onExport: (data: CombinedSleepData[]) => void;
  renderHeaderActions?: () => React.ReactNode;
}

const SleepAnalyticsTable = ({
  combinedSleepData,
  onExport,
  renderHeaderActions,
}: SleepAnalyticsTableProps) => {
  const { t } = useTranslation();
  const loggingLevel = getUserLoggingLevel();
  debug(
    loggingLevel,
    'SleepAnalyticsTable received combinedSleepData:',
    combinedSleepData
  );
  const { formatDateInUserTimezone, dateFormat, timeFormat, timezone } =
    usePreferences();
  const [expandedRows, setExpandedRows] = React.useState<Set<string>>(
    new Set()
  );
  const [areAllRowsExpanded, setAreAllRowsExpanded] = React.useState(false);

  const handleExportClick = () => {
    onExport(combinedSleepData);
  };

  const toggleAllRows = () => {
    if (areAllRowsExpanded) {
      setExpandedRows(new Set());
    } else {
      const allRowIds = new Set(combinedSleepData.map((d) => d.sleepEntry.id));
      setExpandedRows(allRowIds);
    }
    setAreAllRowsExpanded(!areAllRowsExpanded);
  };

  const toggleRow = (id: string) => {
    setExpandedRows((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      setAreAllRowsExpanded(newSet.size === combinedSleepData.length);
      return newSet;
    });
  };

  const headerActions = renderHeaderActions ? renderHeaderActions() : null;

  return (
    <div>
      {headerActions ? (
        <div className="flex justify-end mb-4">{headerActions}</div>
      ) : (
        <div className="flex justify-end mb-4">
          <Button onClick={handleExportClick}>
            {t('sleepAnalyticsTable.exportToCSV', 'Export to CSV')}
          </Button>
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[50px]">
              <Button variant="ghost" size="icon" onClick={toggleAllRows}>
                {areAllRowsExpanded ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>
            </TableHead>
            <TableHead>{t('sleepAnalyticsTable.date', 'Date')}</TableHead>
            <TableHead>{t('sleepAnalyticsTable.bedtime', 'Bedtime')}</TableHead>
            <TableHead>
              {t('sleepAnalyticsTable.wakeTime', 'Wake Time')}
            </TableHead>
            <TableHead>
              {t('sleepAnalyticsTable.duration', 'Duration')}
            </TableHead>
            <TableHead>
              {t('sleepAnalyticsTable.timeAsleep', 'Time Asleep')}
            </TableHead>
            <TableHead>{t('sleepAnalyticsTable.score', 'Score')}</TableHead>
            <TableHead>
              {t('sleepAnalyticsTable.efficiency', 'Efficiency')}
            </TableHead>
            <TableHead>{t('sleepAnalyticsTable.debt', 'Debt')}</TableHead>
            <TableHead>{t('sleepAnalyticsTable.impact', 'Impact')}</TableHead>
            <TableHead>
              {t('sleepAnalyticsTable.awakePeriods', 'Awake Periods')}
            </TableHead>
            <TableHead>{t('sleepAnalyticsTable.insight', 'Insight')}</TableHead>
            <TableHead>{t('sleepAnalyticsTable.source', 'Source')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {combinedSleepData && combinedSleepData.length > 0 ? (
            combinedSleepData.map(({ sleepEntry, sleepAnalyticsData }) => {
              const isExpanded = expandedRows.has(sleepEntry.id);
              const totalSleepDuration = formatSecondsToHHMM(
                sleepEntry.duration_in_seconds
              );
              const timeAsleep = sleepEntry.time_asleep_in_seconds
                ? formatSecondsToHHMM(sleepEntry.time_asleep_in_seconds)
                : t('common.notApplicable', 'N/A');
              let insightKey = 'sleepAnalyticsTable.needsImprovement';
              let insightDefault = 'Needs Improvement';

              if (sleepAnalyticsData.sleepDebt > HIGH_DEBT_THRESHOLD_HOURS) {
                insightKey = 'sleepAnalyticsTable.highDebt';
                insightDefault = 'High Debt';
              } else if (
                (sleepScoreOf(sleepEntry) ?? 0) > GOOD_SLEEP_SCORE_THRESHOLD
              ) {
                insightKey = 'sleepAnalyticsTable.goodSleep';
                insightDefault = 'Good Sleep';
              }

              const insight = t(insightKey, insightDefault);

              // Aggregated rows carry the day zone (earliest-bedtime
              // session's recording zone), so stage labels agree with the
              // hypnogram axis and header dates.
              const zone = sleepEntryZone(sleepEntry, timezone);
              // Bed and wake times are the main sleep's, in its own zone.
              const bedWakeZone = mainSleepZone(sleepAnalyticsData, timezone);

              const aggregatedStages = sleepEntry.stage_events?.reduce(
                (acc, event) => {
                  acc[event.stage_type] =
                    (acc[event.stage_type] || 0) +
                    event.duration_in_seconds / 60; // in minutes
                  return acc;
                },
                {} as Record<SleepStageEvent['stage_type'], number>
              );

              return (
                <React.Fragment key={sleepEntry.id}>
                  <TableRow>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => toggleRow(sleepEntry.id)}
                      >
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </Button>
                    </TableCell>
                    <TableCell>
                      {formatDateInUserTimezone(
                        sleepEntry.entry_date,
                        dateFormat
                      )}
                    </TableCell>
                    <TableCell>
                      {formatTimeInZone(
                        sleepEntry.bedtime,
                        bedWakeZone,
                        timeFormat
                      )}
                    </TableCell>
                    <TableCell>
                      {formatTimeInZone(
                        sleepEntry.wake_time,
                        bedWakeZone,
                        timeFormat
                      )}
                    </TableCell>
                    <TableCell>{totalSleepDuration}</TableCell>
                    <TableCell>{timeAsleep}</TableCell>
                    <TableCell>
                      {sleepAnalyticsData.sleepScore > 0
                        ? sleepAnalyticsData.sleepScore.toFixed(0)
                        : '–'}
                    </TableCell>
                    <TableCell>
                      {sleepAnalyticsData.sleepEfficiency.toFixed(1)}%
                    </TableCell>
                    <TableCell
                      className={
                        sleepAnalyticsData.sleepDebt > 0
                          ? 'text-red-500 font-mono'
                          : sleepAnalyticsData.sleepDebt < 0
                            ? 'text-green-500 font-mono'
                            : 'font-mono'
                      }
                    >
                      {`${sleepAnalyticsData.sleepDebt > 0 ? '+' : ''}${formatSecondsToHHMM(sleepAnalyticsData.sleepDebt * 3600)}`}
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {sleepAnalyticsData.weight
                        ? `${(sleepAnalyticsData.weight * 100).toFixed(0)}%`
                        : '0%'}
                    </TableCell>
                    <TableCell>{sleepAnalyticsData.awakePeriods}</TableCell>
                    <TableCell>{insight}</TableCell>
                    <TableCell>{sleepEntry.source}</TableCell>
                  </TableRow>
                  {isExpanded && sleepEntry.stage_events && (
                    <TableRow>
                      <TableCell colSpan={13} className="p-0">
                        <div className="bg-gray-50 dark:bg-gray-900 p-4">
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-2">
                            <h4 className="font-semibold text-sm">
                              {t(
                                'sleepAnalyticsTable.sleepStagesSummary',
                                'Sleep Stages Summary:'
                              )}
                            </h4>
                            {Object.entries(aggregatedStages || {}).map(
                              ([stage, duration]) => (
                                <div
                                  key={stage}
                                  className="flex items-center text-sm"
                                >
                                  <span
                                    className="mr-2 h-3 w-3 rounded-full"
                                    style={{
                                      backgroundColor:
                                        SLEEP_STAGE_COLORS[
                                          stage as keyof typeof SLEEP_STAGE_COLORS
                                        ],
                                    }}
                                  ></span>
                                  <span>
                                    {t(
                                      `sleepAnalyticsCharts.${stage.toLowerCase()}`,
                                      stage.charAt(0).toUpperCase() +
                                        stage.slice(1)
                                    )}
                                    :{' '}
                                    <strong>
                                      {formatSecondsToHHMM(duration * 60)}
                                    </strong>
                                  </span>
                                </div>
                              )
                            )}
                          </div>
                          <div className="mt-4">
                            <h4 className="font-semibold text-sm mb-2">
                              {t(
                                'sleepAnalyticsTable.sleepStageTimeline',
                                'Sleep Stage Timeline:'
                              )}
                            </h4>
                            <div className="flex flex-wrap gap-2">
                              {sleepEntry.stage_events?.map((event, index) => (
                                <div
                                  key={index}
                                  className="rounded-lg p-2 text-white"
                                  style={{
                                    backgroundColor:
                                      SLEEP_STAGE_COLORS[
                                        event.stage_type as keyof typeof SLEEP_STAGE_COLORS
                                      ],
                                  }}
                                >
                                  <div className="font-bold text-sm">
                                    {t(
                                      `sleepAnalyticsCharts.${event.stage_type.toLowerCase()}`,
                                      event.stage_type.charAt(0).toUpperCase() +
                                        event.stage_type.slice(1)
                                    )}
                                  </div>
                                  <div className="text-xs">
                                    {formatSecondsToHHMM(
                                      event.duration_in_seconds
                                    )}
                                  </div>
                                  <div className="text-xs opacity-80">
                                    {formatTimeInZone(
                                      event.start_time,
                                      zone,
                                      timeFormat
                                    )}{' '}
                                    -{' '}
                                    {formatTimeInZone(
                                      event.end_time,
                                      zone,
                                      timeFormat
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              );
            })
          ) : (
            <TableRow>
              <TableCell colSpan={13} className="text-center">
                {t(
                  'sleepAnalyticsTable.noSleepDataAvailable',
                  'No sleep data available.'
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
};

export default SleepAnalyticsTable;
