import type { TFunction } from 'i18next';
import {
  nearestRaceMarker,
  raceCourseMeters,
  racePacerStatus,
  type RaceMarkerFix,
  type RacePacePlan,
  type RacePacerStatus,
} from '@workspace/shared';
import { formatClock } from './gpsRecording';
import { cueUnitMeters, spokenDuration, type CueUnit } from './recordingCues';

/** A race followed by a GPS recording: its plan and how it is going. */
export interface RecordingPacer {
  plan: RacePacePlan;
  raceName: string;
  /** The last course marker the runner confirmed. */
  marker?: RaceMarkerFix;
  /** Race time when the race distance was covered. */
  doneSeconds?: number;
}

/**
 * Seconds since Start, stops included: a race clock never pauses, unlike the
 * recording's own clock.
 */
export function raceClockSeconds(
  session: { startedAt: number; finishedAt: number | null },
  now: number
): number {
  return Math.max(0, ((session.finishedAt ?? now) - session.startedAt) / 1000);
}

export interface RacePacerReading {
  status: RacePacerStatus;
  /** The marker the runner may be passing, or null. */
  nextMarker: number | null;
}

export function readRacePacer(
  session: {
    startedAt: number;
    finishedAt: number | null;
    pacer?: RecordingPacer;
  },
  recordedMeters: number,
  now: number
): RacePacerReading | null {
  const { pacer } = session;
  if (!pacer) return null;
  const { plan, marker, doneSeconds } = pacer;
  if (doneSeconds !== undefined) {
    return {
      status: racePacerStatus(plan, plan.distanceMeters, doneSeconds),
      nextMarker: null,
    };
  }
  const course = raceCourseMeters(recordedMeters, marker);
  return {
    status: racePacerStatus(plan, course, raceClockSeconds(session, now)),
    nextMarker: session.finishedAt
      ? null
      : nearestRaceMarker(plan, course, marker),
  };
}

/** "0:12 ahead", "0:40 behind" or "On pace". */
export function pacerStateText(t: TFunction, status: RacePacerStatus): string {
  const time = formatClock(Math.abs(status.aheadSeconds));
  switch (status.state) {
    case 'ahead':
      return t('recordActivity.pacer.ahead', {
        time,
        defaultValue: '{{time}} ahead',
      });
    case 'behind':
      return t('recordActivity.pacer.behind', {
        time,
        defaultValue: '{{time}} behind',
      });
    default:
      return t('recordActivity.pacer.onPace', { defaultValue: 'On pace' });
  }
}

/** "12 seconds ahead of goal.", said after a split or at a marker. */
export function pacerStateCue(t: TFunction, status: RacePacerStatus): string {
  const time = spokenDuration(t, Math.abs(status.aheadSeconds));
  switch (status.state) {
    case 'ahead':
      return t('recordActivity.pacer.cueAhead', {
        time,
        defaultValue: '{{time}} ahead of goal.',
      });
    case 'behind':
      return t('recordActivity.pacer.cueBehind', {
        time,
        defaultValue: '{{time}} behind goal.',
      });
    default:
      return t('recordActivity.pacer.cueOnPace', {
        defaultValue: 'On goal pace.',
      });
  }
}

/** Where the runner stands and the pace to run now. */
export function pacerSplitCue(
  t: TFunction,
  status: RacePacerStatus,
  unit: CueUnit
): string {
  const pace = spokenDuration(
    t,
    Math.round((status.targetSecondsPerKm * cueUnitMeters(unit)) / 1000)
  );
  const target =
    unit === 'miles'
      ? t('recordActivity.pacer.cueTargetMile', {
          pace,
          defaultValue: 'Goal pace {{pace}} per mile.',
        })
      : t('recordActivity.pacer.cueTargetKm', {
          pace,
          defaultValue: 'Goal pace {{pace}} per kilometer.',
        });
  return `${pacerStateCue(t, status)} ${target}`;
}

/** Said once when the race distance is covered. */
export function pacerDoneCue(
  t: TFunction,
  seconds: number,
  status: RacePacerStatus
): string {
  return `${t('recordActivity.pacer.cueDone', {
    time: spokenDuration(t, Math.round(seconds)),
    defaultValue: 'Race distance done in {{time}}.',
  })} ${pacerStateCue(t, status)}`;
}
