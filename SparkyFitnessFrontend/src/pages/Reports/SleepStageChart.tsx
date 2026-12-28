import React from 'react';
import { restlessSpansInWindow } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { type SleepChartData, SLEEP_STAGE_COLORS } from '@/types';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatTimeInZone, sleepEntryZone } from '@/utils/timeFormatters';
import ZoomableChart from '@/components/ZoomableChart';
import { useTheme } from '@/contexts/ThemeContext';
import { useIsMounted } from '@/hooks/useIsMounted';

interface SleepStageChartProps {
  sleepChartData: SleepChartData;
}

const CHART_HEIGHT = 200;
const CHART_PADDING_VERTICAL = 20;
const LINE_WIDTH = 2; // Width of connecting lines
const MIN_LABEL_GUTTER = 60; // Room left of the chart for the row names

/**
 * Approximate width of a 12px row name in SVG units, counting CJK and other
 * full-width characters as wider, so a long name stays inside the card.
 */
const estimateLabelWidth = (label: string) =>
  Array.from(label).reduce(
    (width, char) => width + (char.charCodeAt(0) > 0x2e7f ? 12 : 6.5),
    0
  );

/**
 * Rows from top to bottom. `asleep` (asleep, stage unspecified, #4126) gets a
 * row only on nights that have it, so a staged night keeps its four rows. So
 * does `restless`, which is not a stage: its spans overlap the stages.
 */
const STAGE_ROWS = [
  'awake',
  'restless',
  'asleep',
  'rem',
  'light',
  'deep',
] as const;

const ROW_COLORS: { [key: string]: string } = {
  ...SLEEP_STAGE_COLORS,
  restless: '#FBBF24', // amber-400
};

const stageLabels: { [key: string]: string } = {
  awake: 'Awake',
  restless: 'Restlessness',
  asleep: 'Asleep (unspecified)',
  rem: 'REM',
  light: 'Core', // Using 'Core' as per iPhone chart
  deep: 'Deep',
};

/** Translation key of a stage's name; light is shown as Core, as on the iPhone. */
const stageLabelKey = (stageType: string) =>
  `sleepAnalyticsCharts.${stageType === 'light' ? 'core' : stageType}`;

const SleepStageChart = ({ sleepChartData }: SleepStageChartProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone, dateFormat, timeFormat, timezone } =
    usePreferences();
  const { resolvedTheme } = useTheme();
  const isMounted = useIsMounted();

  if (
    !sleepChartData ||
    !sleepChartData.segments ||
    sleepChartData.segments.length === 0
  ) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            {t('sleepReport.sleepHypnogram2', 'Sleep Hypnogram - {{date}}', {
              date: formatDateInUserTimezone(sleepChartData.date, dateFormat),
            })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p>
            {t(
              'sleepReport.noSleepStageDataAvailable',
              'No sleep stage data available for this entry.'
            )}
          </p>
        </CardContent>
      </Card>
    );
  }

  if (!isMounted) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            {t('sleepReport.sleepHypnogram2', 'Sleep Hypnogram - {{date}}', {
              date: formatDateInUserTimezone(sleepChartData.date, dateFormat),
            })}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-48 flex items-center justify-center bg-gray-50 dark:bg-gray-900 rounded-md">
            <span className="text-xs text-muted-foreground">
              {t('common.loading', 'Loading...')}
            </span>
          </div>
        </CardContent>
      </Card>
    );
  }

  const sortedSegments = sleepChartData.segments
    .filter((segment) => STAGE_ROWS.includes(segment.stage_type)) // Filter out unknown stages
    .sort(
      (a, b) =>
        new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
    );

  const minTime = Math.min(
    ...sortedSegments.map((s) => new Date(s.start_time).getTime())
  );
  const maxTime = Math.max(
    ...sortedSegments.map((s) => new Date(s.end_time).getTime())
  );
  const totalDurationMs = maxTime - minTime;

  const restlessSegments = restlessSpansInWindow(
    sleepChartData.restless,
    minTime,
    maxTime
  ).map(({ startMs, endMs }) => ({
    id: `restless-${startMs}`,
    stage_type: 'restless',
    start_time: new Date(startMs).toISOString(),
    end_time: new Date(endMs).toISOString(),
  }));
  const rows = STAGE_ROWS.filter((stage) => {
    if (stage === 'restless') return restlessSegments.length > 0;
    return (
      stage !== 'asleep' ||
      sleepChartData.segments.some((segment) => segment.stage_type === stage)
    );
  });
  const STAGE_HEIGHT =
    (CHART_HEIGHT - 2 * CHART_PADDING_VERTICAL) / rows.length;
  const BAR_HEIGHT = STAGE_HEIGHT * 0.6; // Height of the actual colored bar
  const BAR_VERTICAL_OFFSET = (STAGE_HEIGHT - BAR_HEIGHT) / 2; // Offset to center the bar within its stage row
  const stageYPositions: { [key: string]: number } = Object.fromEntries(
    rows.map((stage, index) => [
      stage,
      CHART_PADDING_VERTICAL + index * STAGE_HEIGHT,
    ])
  );

  // Everything drawn as a bar; the axis and connecting lines use stages only.
  const barSegments = [...sortedSegments, ...restlessSegments];

  // Use a fixed width for the SVG to allow for zooming, similar to the Recharts approach
  const SVG_BASE_WIDTH = 800; // Base width for calculations, will be scaled by ResponsiveContainer

  const getX = (timeMs: number) => {
    if (totalDurationMs === 0) return 0; // Avoid division by zero
    return ((timeMs - minTime) / totalDurationMs) * SVG_BASE_WIDTH;
  };

  const labelGutter = Math.max(
    MIN_LABEL_GUTTER,
    Math.ceil(
      Math.max(
        ...rows.map((stage) =>
          estimateLabelWidth(t(stageLabelKey(stage), stageLabels[stage] ?? ''))
        )
      )
    ) + 15
  );

  const renderSegments = () => {
    return barSegments.map((segment, index) => {
      const startX = getX(new Date(segment.start_time).getTime());
      const endX = getX(new Date(segment.end_time).getTime());
      const width = endX - startX;
      const segmentStageType = stageYPositions[segment.stage_type];
      let y = 0;
      if (segmentStageType) {
        y = segmentStageType + BAR_VERTICAL_OFFSET;
      }
      const color = ROW_COLORS[segment.stage_type];

      return (
        <rect
          key={segment.id || `segment-${index}`}
          x={startX}
          y={y}
          width={width}
          height={BAR_HEIGHT}
          fill={color}
          rx={4} // Rounded corners for the bars
          ry={4}
        />
      );
    });
  };

  const renderConnectingLines = () => {
    const lines: React.JSX.Element[] = [];
    for (let i = 0; i < sortedSegments.length - 1; i++) {
      const current = sortedSegments[i];
      const next = sortedSegments[i + 1];

      if (!current || !next) {
        return;
      }
      const currentEndX = getX(new Date(current.end_time).getTime());
      const nextStartX = getX(new Date(next.start_time).getTime());

      // Only draw connecting lines if there's a gap or stage change
      if (current?.stage_type !== next.stage_type || currentEndX < nextStartX) {
        const currentStageType = stageYPositions[current.stage_type];
        if (currentStageType) {
          const y1 = currentStageType + BAR_VERTICAL_OFFSET + BAR_HEIGHT / 2;
          const y2 = currentStageType + BAR_VERTICAL_OFFSET + BAR_HEIGHT / 2;

          // Draw vertical line from current stage end to next stage start
          lines.push(
            <line
              key={`v-line-${i}`}
              x1={currentEndX}
              y1={y1}
              x2={currentEndX}
              y2={y2}
              stroke={resolvedTheme === 'dark' ? 'white' : 'black'}
              strokeWidth={LINE_WIDTH}
            />
          );

          // Draw horizontal line if there's a time gap between segments at the same stage level
          if (
            currentEndX < nextStartX &&
            current.stage_type === next.stage_type
          ) {
            lines.push(
              <line
                key={`h-line-gap-${i}`}
                x1={currentEndX}
                y1={y1}
                x2={nextStartX}
                y2={y1}
                stroke={resolvedTheme === 'dark' ? 'white' : 'black'}
                strokeWidth={LINE_WIDTH}
                strokeDasharray="4 4"
              />
            );
          }
        }
      }
    }
    return lines;
  };

  const renderGridAndLabels = () => {
    const gridLines: React.JSX.Element[] = [];
    const timeLabels: React.JSX.Element[] = [];
    const stageLabelsElements: React.JSX.Element[] = [];

    // Horizontal grid lines and stage labels
    Object.entries(stageYPositions).forEach(([stageType, yPos]) => {
      const stageTypeLabel = stageLabels[stageType];
      gridLines.push(
        <line
          key={`h-grid-${stageType}`}
          x1="0"
          y1={yPos + STAGE_HEIGHT / 2}
          x2={SVG_BASE_WIDTH}
          y2={yPos + STAGE_HEIGHT / 2}
          stroke="#444"
          strokeDasharray="2 2"
          strokeWidth="0.5"
        />
      );
      stageLabelsElements.push(
        <text
          key={`stage-label-${stageType}`}
          x="-10" // Position to the left of the chart
          y={yPos + STAGE_HEIGHT / 2 + 5} // Center vertically
          textAnchor="end"
          fill={resolvedTheme === 'dark' ? 'white' : 'black'}
          fontSize="12"
        >
          {stageTypeLabel && t(stageLabelKey(stageType), stageTypeLabel)}
        </text>
      );
    });

    // Vertical grid lines and time labels. Axis times render in the day's
    // recording zone (profile timezone when absent) so they agree with the
    // header date and the analytics table.
    const zone = sleepEntryZone(sleepChartData, timezone);
    const numTimeLabels = 5; // Number of time labels to display
    for (let i = 0; i <= numTimeLabels; i++) {
      const timeMs = minTime + (totalDurationMs / numTimeLabels) * i;
      const xPos = getX(timeMs);
      const timeString = formatTimeInZone(timeMs, zone, timeFormat);

      gridLines.push(
        <line
          key={`v-grid-${i}`}
          x1={xPos}
          y1={CHART_PADDING_VERTICAL}
          x2={xPos}
          y2={CHART_HEIGHT - CHART_PADDING_VERTICAL}
          stroke="#444"
          strokeDasharray="2 2"
          strokeWidth="0.5"
        />
      );
      timeLabels.push(
        <text
          key={`time-label-${i}`}
          x={xPos}
          y={CHART_HEIGHT - CHART_PADDING_VERTICAL + 15} // Position below the chart
          textAnchor="middle"
          fill={resolvedTheme === 'dark' ? 'white' : 'black'}
          fontSize="12"
        >
          {timeString}
        </text>
      );
    }

    return (
      <g>
        {gridLines}
        {stageLabelsElements}
        {timeLabels}
      </g>
    );
  };

  return (
    <ZoomableChart title={t('sleepReport.sleepHypnogram', 'Sleep Hypnogram')}>
      {(isMaximized) => (
        <Card className={isMaximized ? 'h-full flex flex-col' : ''}>
          <CardHeader>
            <CardTitle>
              {t('sleepReport.sleepHypnogram2', 'Sleep Hypnogram - {{date}}', {
                date: formatDateInUserTimezone(sleepChartData.date, dateFormat),
              })}
            </CardTitle>
          </CardHeader>
          <CardContent
            className={`${isMaximized ? 'grow min-h-0 flex flex-col' : ''}`}
          >
            <div className="mb-4 flex flex-wrap justify-center gap-x-4 gap-y-2">
              {Object.entries(stageLabels).map(([stageKey, stageLabel]) => {
                const totalDurationSeconds = barSegments
                  .filter((s) => s.stage_type === stageKey)
                  .reduce(
                    (acc, s) =>
                      acc +
                      (new Date(s.end_time).getTime() -
                        new Date(s.start_time).getTime()) /
                        1000,
                    0
                  );

                if (totalDurationSeconds === 0) return null;

                const hours = Math.floor(totalDurationSeconds / 3600);
                const minutes = Math.floor((totalDurationSeconds % 3600) / 60);
                const durationString = `${hours}h ${minutes}m`;

                return (
                  <div key={stageKey} className="flex items-center text-sm">
                    <span
                      className="mr-2 h-3 w-3 rounded-full"
                      style={{
                        backgroundColor: ROW_COLORS[stageKey],
                      }}
                    ></span>
                    <span>
                      {t(stageLabelKey(stageKey), stageLabel)}:{' '}
                      <strong>{durationString}</strong>
                    </span>
                  </div>
                );
              })}
            </div>
            <div
              className={(isMaximized ? 'grow min-h-0' : 'h-48') + ' w-full'}
            >
              <svg
                width="100%"
                height="100%"
                viewBox={`${-labelGutter} 0 ${SVG_BASE_WIDTH + labelGutter + 20} ${CHART_HEIGHT + 40}`}
                preserveAspectRatio="xMidYMid meet"
                style={{ overflow: 'visible' }}
              >
                <rect
                  x={-labelGutter}
                  y="0"
                  width={SVG_BASE_WIDTH + labelGutter + 20}
                  height={CHART_HEIGHT + 40}
                  fill={resolvedTheme === 'dark' ? 'black' : 'white'}
                />
                {renderGridAndLabels()}
                {renderConnectingLines()}
                {renderSegments()}
              </svg>
            </div>
          </CardContent>
        </Card>
      )}
    </ZoomableChart>
  );
};

export default SleepStageChart;
