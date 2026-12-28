import type React from 'react';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  format,
  parseISO,
  differenceInMinutes,
  addMinutes,
  isSameMinute,
  isBefore,
  isAfter,
} from 'date-fns';
import { Button } from '@/components/ui/button';
import { TimeInput } from '@/components/ui/TimeInput';
import { Label } from '@/components/ui/label';
import { type SleepStageEvent, SLEEP_STAGE_COLORS } from '@/types';
import {
  formatSecondsToHHMM,
  formatTimeWithPreference,
} from '@/utils/timeFormatters';
import { usePreferences } from '@/contexts/PreferencesContext';

interface SleepTimelineEditorProps {
  bedtime: string;
  wakeTime: string;
  initialStageEvents?: SleepStageEvent[];
  onStageEventsPreviewChange?: (events: SleepStageEvent[]) => void;
  isEditing?: boolean; // New prop
  onTimeChange?: (newBedtimeHHmm: string, newWakeTimeHHmm: string) => void;
  entryDetails?: {
    // New prop for displaying details
    bedtime: string;
    wakeTime: string;
    duration: string;
    timeAsleep?: string;
    sleepScore?: number;
    /** Says whose score it is, e.g. "Sleep Score (Oura):". */
    sleepScoreLabel?: string;
    source?: string;
    deepSleepSeconds?: number | null;
    lightSleepSeconds?: number | null;
    remSleepSeconds?: number | null;
    awakeSleepSeconds?: number | null;
    averageSpo2Value?: number | null;
    lowestSpo2Value?: number | null;
    highestSpo2Value?: number | null;
    averageRespirationValue?: number | null;
    lowestRespirationValue?: number | null;
    highestRespirationValue?: number | null;
    awakeCount?: number | null;
    avgSleepStress?: number | null;
    restlessMomentsCount?: number | null;
    avgOvernightHrv?: number | null;
    bodyBatteryChange?: number | null;
    restingHeartRate?: number | null;
  };
}

const SleepTimelineEditor: React.FC<SleepTimelineEditorProps> = ({
  bedtime,
  wakeTime,
  initialStageEvents = [],
  onStageEventsPreviewChange,
  isEditing = false,
  entryDetails,
  onTimeChange,
}) => {
  const { t } = useTranslation();
  const parsedBedtime = useMemo(() => parseISO(bedtime), [bedtime]);
  const parsedWakeTime = useMemo(() => parseISO(wakeTime), [wakeTime]);
  const totalDurationMinutes = useMemo(
    () => differenceInMinutes(parsedWakeTime, parsedBedtime),
    [parsedBedtime, parsedWakeTime]
  );

  const [stageEvents, setStageEvents] = useState<SleepStageEvent[]>(() => {
    const filtered =
      (initialStageEvents?.filter(Boolean) as SleepStageEvent[]) || [];
    if (filtered.length > 0) return filtered;

    return [
      {
        // Only times were typed, so the night is not staged (#4126).
        id: `initial-asleep-${Date.now()}`,
        entry_id: '',
        stage_type: 'asleep',
        start_time: bedtime,
        end_time: wakeTime,
        duration_in_seconds:
          differenceInMinutes(parseISO(wakeTime), parseISO(bedtime)) * 60,
      },
    ];
  });
  const [selectedStageType, setSelectedStageType] = useState<
    SleepStageEvent['stage_type'] | null
  >(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStartTime, setDragStartTime] = useState<Date | null>(null);

  const { timeFormat } = usePreferences();

  const [editableBedtime, setEditableBedtime] = useState(() =>
    format(parseISO(bedtime), 'HH:mm')
  );
  const [editableWakeTime, setEditableWakeTime] = useState(() =>
    format(parseISO(wakeTime), 'HH:mm')
  );

  const getNearest15MinuteInterval = useCallback((date: Date) => {
    const minutes = date.getMinutes();
    const roundedMinutes = Math.round(minutes / 15) * 15;
    const newDate = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      date.getHours(),
      roundedMinutes
    );
    return newDate;
  }, []);

  const getPositionAndWidth = useCallback(
    (start: string, end: string) => {
      const startDateTime = parseISO(start);
      const endDateTime = parseISO(end);

      const offsetMinutes = differenceInMinutes(startDateTime, parsedBedtime);
      const segmentDurationMinutes = differenceInMinutes(
        endDateTime,
        startDateTime
      );

      const left = (offsetMinutes / totalDurationMinutes) * 100;
      const width = (segmentDurationMinutes / totalDurationMinutes) * 100;

      return { left, width };
    },
    [parsedBedtime, totalDurationMinutes]
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!timelineRef.current || !selectedStageType) return;

      setIsDragging(true);
      const timelineRect = timelineRef.current.getBoundingClientRect();
      const clickX = e.clientX - timelineRect.left;
      const percentage = clickX / timelineRect.width;
      const minutesOffset = totalDurationMinutes * percentage;
      const clickedTime = addMinutes(parsedBedtime, minutesOffset);
      const snappedTime = getNearest15MinuteInterval(clickedTime);
      setDragStartTime(snappedTime);
    },
    [
      selectedStageType,
      totalDurationMinutes,
      parsedBedtime,
      getNearest15MinuteInterval,
    ]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!isDragging || !timelineRef.current || !dragStartTime) return;

      const timelineRect = timelineRef.current.getBoundingClientRect();
      const currentX = e.clientX - timelineRect.left;
      const percentage = currentX / timelineRect.width;
      const minutesOffset = totalDurationMinutes * percentage;
      const currentTime = addMinutes(parsedBedtime, minutesOffset);
      const snappedCurrentTime = getNearest15MinuteInterval(currentTime);

      if (isSameMinute(snappedCurrentTime, dragStartTime)) return;

      const newStart = isBefore(dragStartTime, snappedCurrentTime)
        ? dragStartTime
        : snappedCurrentTime;
      const newEnd = isAfter(dragStartTime, snappedCurrentTime)
        ? dragStartTime
        : snappedCurrentTime;

      if (selectedStageType === null) {
        // Clear mode
        setStageEvents((prevEvents) =>
          prevEvents.filter(
            (event) =>
              !(
                (parseISO(event.start_time) < newEnd &&
                  parseISO(event.end_time) > newStart) || // Event overlaps with cleared range
                (parseISO(event.start_time) >= newStart &&
                  parseISO(event.end_time) <= newEnd) // Event is within cleared range
              )
          )
        );
      } else {
        // Painting mode
        const duration = differenceInMinutes(newEnd, newStart) * 60;

        if (duration > 0) {
          const newEvent: SleepStageEvent = {
            id: `temp-${Date.now()}`, // Temporary ID
            entry_id: '', // Will be filled on save
            stage_type: selectedStageType,
            start_time: newStart.toISOString(),
            end_time: newEnd.toISOString(),
            duration_in_seconds: duration,
          };

          setStageEvents((prevEvents) => {
            // Filter out any existing events that overlap with the new event, and ensure no nulls
            const filteredEvents = prevEvents.filter(
              (event) =>
                event &&
                event.start_time &&
                event.end_time &&
                !(
                  parseISO(event.start_time) < parseISO(newEvent.end_time) &&
                  parseISO(event.end_time) > parseISO(newEvent.start_time)
                )
            );
            return [...filteredEvents, newEvent];
          });
        }
      }
    },
    [
      isDragging,
      dragStartTime,
      selectedStageType,
      totalDurationMinutes,
      parsedBedtime,
      getNearest15MinuteInterval,
    ]
  );

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setDragStartTime(null);

    // Consolidate overlapping/adjacent events of the same type, filtering out any nulls
    const consolidatedEvents = stageEvents
      .filter(Boolean)
      .sort(
        (a, b) =>
          parseISO(a.start_time).getTime() - parseISO(b.start_time).getTime()
      )
      .reduce((acc: SleepStageEvent[], currentEvent) => {
        if (acc.length === 0) {
          return [currentEvent];
        }

        const lastEvent = acc[acc.length - 1];
        if (!lastEvent) {
          return [currentEvent];
        }

        // Check for overlap or adjacency with the same stage type
        if (
          lastEvent.stage_type === currentEvent.stage_type &&
          (isBefore(
            parseISO(currentEvent.start_time),
            parseISO(lastEvent.end_time)
          ) ||
            isSameMinute(
              parseISO(currentEvent.start_time),
              parseISO(lastEvent.end_time)
            ))
        ) {
          // Merge events
          const mergedStart = parseISO(lastEvent.start_time);
          const mergedEnd = isAfter(
            parseISO(currentEvent.end_time),
            parseISO(lastEvent.end_time)
          )
            ? parseISO(currentEvent.end_time)
            : parseISO(lastEvent.end_time);

          const duration = differenceInMinutes(mergedEnd, mergedStart) * 60;

          acc[acc.length - 1] = {
            ...lastEvent,
            end_time: mergedEnd.toISOString(),
            duration_in_seconds: duration,
          };
        } else {
          acc.push(currentEvent);
        }
        return acc;
      }, []);

    setStageEvents(consolidatedEvents); // Update local state with consolidated events

    if (onStageEventsPreviewChange) {
      onStageEventsPreviewChange(consolidatedEvents);
    }
  }, [onStageEventsPreviewChange, stageEvents]);

  useEffect(() => {
    const handleGlobalMouseUp = () => {
      if (isDragging) {
        handleMouseUp();
      }
    };
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => {
      window.removeEventListener('mouseup', handleGlobalMouseUp);
    };
  }, [isDragging, handleMouseUp]);

  return (
    <div className="sleep-timeline-editor border p-4 rounded-lg my-4">
      {entryDetails && (
        <div className="mb-4 text-sm text-gray-600 grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4">
          {isEditing ? (
            <>
              <div>
                <Label id="edit-bedtime-label">
                  {t('sleepTimelineEditor.bedtime', 'Bedtime')}
                </Label>
                <TimeInput
                  id="edit-bedtime"
                  aria-labelledby="edit-bedtime-label"
                  value={editableBedtime}
                  onChange={(value) => {
                    setEditableBedtime(value);
                    if (onTimeChange) onTimeChange(value, editableWakeTime);
                  }}
                />
              </div>
              <div>
                <Label id="edit-wakeTime-label">
                  {t('sleepTimelineEditor.wakeTime', 'Wake Time')}
                </Label>
                <TimeInput
                  id="edit-wakeTime"
                  aria-labelledby="edit-wakeTime-label"
                  value={editableWakeTime}
                  onChange={(value) => {
                    setEditableWakeTime(value);
                    if (onTimeChange) onTimeChange(editableBedtime, value);
                  }}
                />
              </div>
            </>
          ) : (
            <>
              <p>
                <b>{t('sleepTimelineEditor.bedtime2', 'Bedtime:')}</b>{' '}
                {entryDetails.bedtime}
              </p>
              <p>
                <b>{t('sleepTimelineEditor.wakeTime2', 'Wake Time:')}</b>{' '}
                {entryDetails.wakeTime}
              </p>
            </>
          )}
          <p>
            <b>{t('sleepTimelineEditor.duration2', 'Duration:')}</b>{' '}
            {entryDetails.duration}
          </p>
          {entryDetails.timeAsleep && (
            <p>
              <b>{t('sleepTimelineEditor.timeAsleep2', 'Time Asleep:')}</b>{' '}
              {entryDetails.timeAsleep}
            </p>
          )}
          {!!entryDetails.sleepScore && (
            <p>
              <b>
                {entryDetails.sleepScoreLabel ??
                  t('sleepTimelineEditor.sleepScore2', 'Sleep Score:')}
              </b>{' '}
              {entryDetails.sleepScore}
            </p>
          )}
          {entryDetails.source && (
            <p>
              <b>{t('sleepTimelineEditor.source2', 'Source:')}</b>{' '}
              {entryDetails.source}
            </p>
          )}
          {/* Stage breakdown */}
          {entryDetails.deepSleepSeconds !== undefined &&
            entryDetails.deepSleepSeconds !== null && (
              <p>
                <b>{t('sleepTimelineEditor.deep2', 'Deep:')}</b>{' '}
                {formatSecondsToHHMM(entryDetails.deepSleepSeconds)}
              </p>
            )}
          {entryDetails.lightSleepSeconds !== undefined &&
            entryDetails.lightSleepSeconds !== null && (
              <p>
                <b>{t('sleepTimelineEditor.light2', 'Light:')}</b>{' '}
                {formatSecondsToHHMM(entryDetails.lightSleepSeconds)}
              </p>
            )}
          {entryDetails.remSleepSeconds !== undefined &&
            entryDetails.remSleepSeconds !== null && (
              <p>
                <b>{t('sleepTimelineEditor.rem2', 'REM:')}</b>{' '}
                {formatSecondsToHHMM(entryDetails.remSleepSeconds)}
              </p>
            )}
          {entryDetails.awakeSleepSeconds !== undefined &&
            entryDetails.awakeSleepSeconds !== null && (
              <p>
                <b>{t('sleepTimelineEditor.awake2', 'Awake:')}</b>{' '}
                {formatSecondsToHHMM(entryDetails.awakeSleepSeconds)}
              </p>
            )}

          {/* Health metrics */}
          {entryDetails.averageSpo2Value !== undefined &&
            entryDetails.averageSpo2Value !== null && (
              <p>
                <b>{t('sleepTimelineEditor.avgSpO2', 'Avg SpO2:')}</b>{' '}
                {entryDetails.averageSpo2Value.toFixed(1)}%
              </p>
            )}
          {entryDetails.avgOvernightHrv !== undefined &&
            entryDetails.avgOvernightHrv !== null && (
              <p>
                <b>{t('sleepTimelineEditor.avgHRV', 'Avg HRV:')}</b>{' '}
                {entryDetails.avgOvernightHrv.toFixed(1)} ms
              </p>
            )}
          {entryDetails.avgSleepStress !== undefined &&
            entryDetails.avgSleepStress !== null && (
              <p>
                <b>{t('sleepTimelineEditor.avgStress', 'Avg Stress:')}</b>{' '}
                {entryDetails.avgSleepStress.toFixed(1)}
              </p>
            )}
          {entryDetails.restingHeartRate !== undefined &&
            entryDetails.restingHeartRate !== null && (
              <p>
                <b>{t('sleepTimelineEditor.restingHR', 'Resting HR:')}</b>{' '}
                {entryDetails.restingHeartRate} bpm
              </p>
            )}
        </div>
      )}

      <h4 className="text-md font-semibold mb-2">
        {t('sleepTimelineEditor.sleepTimeline', 'Sleep Timeline')}
      </h4>

      {isEditing && ( // Conditionally render buttons for editing mode
        <div className="flex flex-wrap gap-2 mb-4">
          {(['awake', 'rem', 'light', 'deep', 'asleep'] as const).map(
            (stageType) => (
              <Button
                key={stageType}
                type="button"
                variant="outline"
                onClick={() => setSelectedStageType(stageType)}
                style={{
                  backgroundColor:
                    selectedStageType === stageType
                      ? SLEEP_STAGE_COLORS[stageType]
                      : undefined,
                }}
                // The stage colours are light, so the chosen button needs dark
                // text in both themes; the others follow the theme.
                className={
                  selectedStageType === stageType
                    ? 'text-black hover:text-black'
                    : undefined
                }
              >
                {stageType === 'asleep'
                  ? t('sleepAnalyticsCharts.asleep', 'Asleep (unspecified)')
                  : t(
                      `sleepTimelineEditor.${stageType}`,
                      stageType.charAt(0).toUpperCase() + stageType.slice(1)
                    )}
              </Button>
            )
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setStageEvents([]); // Clear all stage events
              setSelectedStageType(null); // Set to clear mode
              if (onStageEventsPreviewChange) {
                onStageEventsPreviewChange([]); // Notify parent of cleared events
              }
            }}
            className={
              selectedStageType === null
                ? 'bg-gray-400 text-black hover:bg-gray-400 hover:text-black'
                : undefined
            }
          >
            {t('sleepTimelineEditor.clear', 'Clear')}
          </Button>
        </div>
      )}

      {/* Sleep Stage Color Legend */}
      <div className="flex flex-wrap gap-2 mb-4 text-sm">
        {Object.entries(SLEEP_STAGE_COLORS).map(([stage, color]) => (
          <div key={stage} className="flex items-center">
            <span
              className="w-4 h-4 rounded-full mr-1"
              style={{ backgroundColor: color }}
            ></span>
            <span>
              {stage === 'asleep'
                ? t('sleepAnalyticsCharts.asleep', 'Asleep (unspecified)')
                : t(
                    `sleepTimelineEditor.${stage}`,
                    stage.charAt(0).toUpperCase() + stage.slice(1)
                  )}
            </span>
          </div>
        ))}
      </div>

      <div
        ref={timelineRef}
        className={`relative h-12 bg-muted rounded-md ${isEditing ? 'cursor-crosshair' : ''}`}
        onMouseDown={isEditing ? handleMouseDown : undefined}
        onMouseMove={isEditing ? handleMouseMove : undefined}
        onMouseUp={isEditing ? handleMouseUp : undefined}
        onMouseLeave={isEditing ? handleMouseUp : undefined}
      >
        {/* Time Axis - hourly markers */}
        <div className="absolute inset-0 flex text-xs ">
          {Array.from({ length: totalDurationMinutes / 60 + 1 }).map((_, i) => {
            const hourTime = addMinutes(parsedBedtime, i * 60);
            const left = ((i * 60) / (totalDurationMinutes || 1)) * 100;
            return (
              <span
                key={`hour-${i}`}
                className="absolute"
                style={{ left: `${left}%` }}
              >
                {formatTimeWithPreference(hourTime, timeFormat)}
              </span>
            );
          })}
        </div>

        {/* Render existing stage events */}
        {stageEvents.filter(Boolean).map((event, index) => {
          if (!event || !event.start_time || !event.end_time) {
            console.warn('Invalid sleep stage event found:', event);
            return null;
          }
          const { left, width } = getPositionAndWidth(
            event.start_time,
            event.end_time
          );
          return (
            <div
              key={event.id || index}
              className="absolute h-full rounded-md opacity-75"
              style={{
                left: `${left}%`,
                width: `${width}%`,
                backgroundColor: SLEEP_STAGE_COLORS[event.stage_type],
              }}
              title={t('sleepTimelineEditor.stageTimeRange', {
                defaultValue: '{{stage}}: {{start}}–{{end}}',
                stage:
                  event.stage_type === 'asleep'
                    ? t('sleepAnalyticsCharts.asleep', 'Asleep (unspecified)')
                    : t(
                        `sleepEntrySection.${
                          event.stage_type === 'deep'
                            ? 'deepSleep'
                            : event.stage_type === 'light'
                              ? 'lightSleep'
                              : event.stage_type === 'rem'
                                ? 'remSleep'
                                : 'awake'
                        }`,
                        event.stage_type
                      ),
                start: formatTimeWithPreference(
                  parseISO(event.start_time),
                  timeFormat
                ),
                end: formatTimeWithPreference(
                  parseISO(event.end_time),
                  timeFormat
                ),
              })}
            />
          );
        })}
      </div>
      {/* The main save button in SleepEntrySection now handles saving.
          The internal save/discard buttons have been removed to avoid confusion. */}
    </div>
  );
};

export default SleepTimelineEditor;
