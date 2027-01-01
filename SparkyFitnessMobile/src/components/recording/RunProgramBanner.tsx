import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  planMinutes,
  programRunForDate,
  gapSettledDay,
  suggestFromBreak,
  suggestFromLoad,
  suggestFromReadiness,
  type ExerciseSessionResponse,
  type FitnessFatigueResponse,
} from '@workspace/shared';
import Icon from '../Icon';
import Button from '../ui/Button';
import {
  adjustProgramRunning,
  completeProgramWorkout,
  useRunProgram,
} from '../../services/runProgramService';
import {
  useGarminLinked,
  useSendRunWeekToGarmin,
  useSendRunWorkoutToGarmin,
} from '../../hooks/useGarminWorkoutPush';
import { useGarminProgramSentThrough } from '../../hooks/useGarminProgramSent';
import { useTrainingLoad } from '../../hooks/useTrainingLoad';
import { useFitnessFatigue } from '../../hooks/useFitnessFatigue';
import { useRefetchOnFocus } from '../../hooks/useRefetchOnFocus';
import { useNowMs } from '../../hooks/useDeviceClock';
import { addLog } from '../../services/LogService';
import { toLocalDateString } from '../../utils/dateUtils';
import { formatSleepDuration } from '../../utils/sleepDay';
import { findLoggedRun } from '../../utils/loggedRun';
import { customWorkoutTitle, programTitle } from './RunProgramCard';
import ZoneCheckNote from './ZoneCheckNote';

type Readiness = FitnessFatigueResponse['readiness'];

/** Hours as "8h", or "7h 30m" when there are minutes. */
const sleepHoursLabel = (hours: number, t: TFunction): string => {
  const seconds = Math.round(hours * 60) * 60;
  return seconds % 3600 === 0
    ? `${seconds / 3600}${t('time.hoursShort', { defaultValue: 'h' })}`
    : formatSleepDuration(seconds, t);
};

/** Why readiness is down, from its weakest factor, as part of a sentence. */
function readinessReason(readiness: Readiness, t: TFunction): string {
  const { sleep, vitals } = readiness;
  switch (readiness.weakest) {
    case 'sleep':
      return sleep
        ? t('runPrograms.banner.easeReadiness.reason.sleep', {
            slept: sleepHoursLabel(sleep.hours, t),
            need: sleepHoursLabel(sleep.needHours, t),
            defaultValue:
              'your recent sleep averaged {{slept}}, under your {{need}}',
          })
        : t('runPrograms.banner.easeReadiness.reason.sleepShort', {
            defaultValue: 'your recent sleep was short',
          });
    case 'hrv':
      return vitals?.hrv
        ? t('runPrograms.banner.easeReadiness.reason.hrv', {
            current: Math.round(vitals.hrv.current),
            baseline: Math.round(vitals.hrv.baseline),
            defaultValue:
              'your HRV is {{current}} ms against your usual {{baseline}} ms',
          })
        : t('runPrograms.banner.easeReadiness.reason.hrvLow', {
            defaultValue: 'your HRV is below your usual',
          });
    case 'restingHeartRate':
      return vitals?.restingHeartRate
        ? t('runPrograms.banner.easeReadiness.reason.restingHeartRate', {
            current: Math.round(vitals.restingHeartRate.current),
            baseline: Math.round(vitals.restingHeartRate.baseline),
            defaultValue:
              'your resting heart rate is {{current}} bpm against your usual {{baseline}} bpm',
          })
        : t('runPrograms.banner.easeReadiness.reason.restingHeartRateHigh', {
            defaultValue: 'your resting heart rate is above your usual',
          });
    default:
      return t('runPrograms.banner.easeReadiness.reason.form', {
        defaultValue: 'your training form is low',
      });
  }
}

/**
 * The Diary's card for the training program's workout, in the style of a
 * scheduled workout plan: on a run day (or any day, when no days are chosen)
 * it offers the workout with a Start button, and on days still to come it
 * shows what is scheduled. If a run was already logged today some other way, it
 * offers to count that run as the workout instead.
 */
const RunProgramBanner: React.FC<{
  /** The day the Diary is showing, YYYY-MM-DD. */
  date: string;
  /** The day's logged exercise, to spot a run logged some other way. */
  exerciseEntries: readonly ExerciseSessionResponse[];
  onStart: () => void;
}> = ({ date, exerciseEntries, onStart }) => {
  const { t } = useTranslation();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  // Read each render: this card stays mounted on the Diary tab overnight.
  const today = toLocalDateString(new Date());
  // The cooldowns below end while this card stays mounted on the Diary.
  const nowMs = useNowMs();
  const [counting, setCounting] = useState(false);
  const [easing, setEasing] = useState(false);
  const [easeDismissed, setEaseDismissed] = useState(false);
  const {
    program,
    status,
    enabled,
    schedule,
    doneDay,
    lastAdjustment,
    loaded,
    refetch,
  } = useRunProgram();
  const { load } = useTrainingLoad();
  const { data: fitnessFatigue } = useFitnessFatigue(loaded && enabled);
  const garminLinked = useGarminLinked();
  const sendToGarmin = useSendRunWorkoutToGarmin();
  const sendWeekToGarmin = useSendRunWeekToGarmin();
  const sentThrough = useGarminProgramSentThrough();
  // The program may have changed on another device or through Sparky.
  useRefetchOnFocus(refetch, true);

  const run =
    loaded && status
      ? programRunForDate({
          enabled,
          total: status.total,
          next: status.done,
          schedule: {
            runDays: schedule.days,
            startDay: schedule.startDay,
            endDay: schedule.endDay,
            pauses: schedule.pauses,
          },
          doneDay,
          today,
          date,
        })
      : null;
  const workout = run && status ? status.program.workouts[run.index] : null;
  if (!run || !status || !workout) return null;

  const minutes = planMinutes(workout.plan);
  const isToday = date === today;
  // The whole program was already sent, so it is on Garmin's calendar.
  const alreadySent = sentThrough !== null && today <= sentThrough;
  // The server sends the program's next workout, so only offer it for that one.
  // Rides are never sent to Garmin.
  const offerSend =
    status.program.activity !== 'ride' &&
    isToday &&
    garminLinked &&
    !alreadySent &&
    run.index === status.done;
  // A week needs run days; without them the server would send only today's.
  const offerWeek = offerSend && schedule.days.length > 0;
  const logged = isToday
    ? findLoggedRun(exerciseEntries, minutes, status.program.activity)
    : null;

  // Time off and its way back come first: no other offer to ease shows.
  const quiet = program?.time_off_quiet === true;
  const breakOffer =
    isToday && !quiet && status.program.activity === 'run' && !easeDismissed
      ? suggestFromBreak({
          lastDoneDay: doneDay,
          today,
          next: status.done,
          total: status.total,
          lastAdjustedDay: gapSettledDay(
            program ?? {},
            lastAdjustment
              ? toLocalDateString(new Date(lastAdjustment.at))
              : null,
            today
          ),
        })
      : null;
  // Training load only speaks up when the break offer has nothing to say.
  const loadOffer =
    !breakOffer &&
    !quiet &&
    isToday &&
    status.program.activity === 'run' &&
    !easeDismissed &&
    load
      ? suggestFromLoad({
          status: load.status,
          next: status.done,
          total: status.total,
          lastAdjustedAt: lastAdjustment?.at ?? null,
          nowMs,
        })
      : null;
  // Readiness speaks last, and only about a workout due today.
  const readiness = fitnessFatigue?.readiness;
  const readinessOffer =
    !breakOffer &&
    !loadOffer &&
    !quiet &&
    isToday &&
    status.program.activity === 'run' &&
    !easeDismissed &&
    readiness
      ? suggestFromReadiness({
          readiness,
          workout,
          dueToday: run.index === status.done,
          next: status.done,
          total: status.total,
          lastAdjustedAt: lastAdjustment?.at ?? null,
          nowMs,
        })
      : null;
  const ease = breakOffer
    ? { ...breakOffer, reason: 'break' as const }
    : loadOffer
      ? { ...loadOffer, reason: 'load' as const }
      : readinessOffer && readiness
        ? { ...readinessOffer, reason: 'readiness' as const, readiness }
        : null;

  const easeBackIn = async (percent: number, count: number) => {
    setEasing(true);
    try {
      await adjustProgramRunning(percent, count);
    } catch (error) {
      addLog(`[Run Program] Could not ease back in: ${error}`, 'WARNING');
      Toast.show({
        type: 'error',
        text1: t('recordActivity.program.errors.update', {
          defaultValue: 'Could not update your program',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
      // The server may have saved the edit before the reply was lost: reload
      // the program so an applied edit is not offered, and so retried, again.
      // The offer stays disabled (easing) until that reload has finished.
      // If the reload fails too, the cached program may be out of date, so the
      // offer is withdrawn until the card is shown again.
      try {
        const reloaded = (await refetch()) as { isError?: boolean } | undefined;
        if (reloaded?.isError) setEaseDismissed(true);
      } catch {
        setEaseDismissed(true);
      }
    } finally {
      setEasing(false);
    }
  };

  const countLoggedRun = async (entryId: string) => {
    setCounting(true);
    try {
      await completeProgramWorkout(
        status.program.id,
        run.index,
        undefined,
        entryId
      );
    } catch (error) {
      addLog(`[Run Program] Could not count the run: ${error}`, 'WARNING');
      Toast.show({
        type: 'error',
        text1: t('recordActivity.program.errors.update', {
          defaultValue: 'Could not update your program',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    } finally {
      setCounting(false);
    }
  };

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-2 shadow-sm"
      testID="run-program-banner"
    >
      <View className="flex-row items-center gap-1.5 mb-2">
        <Icon name="calendar" size={14} color={accent || '#3B82F6'} />
        <Text
          className="text-xs font-semibold text-text-secondary flex-1"
          numberOfLines={1}
        >
          {programTitle(t, status.program)} •{' '}
          {run.kind === 'upNext'
            ? t('runPrograms.banner.upNext', { defaultValue: 'Up next' })
            : isToday
              ? t('runPrograms.banner.scheduledToday', {
                  defaultValue: 'Scheduled Today',
                })
              : t('runPrograms.banner.scheduled', {
                  defaultValue: 'Scheduled',
                })}
        </Text>
      </View>
      <View className="flex-row items-center justify-between">
        <Text
          className="text-base font-semibold text-text-primary flex-1 mr-3"
          numberOfLines={2}
        >
          {status.program.custom
            ? t('runPrograms.banner.titleCustom', {
                title: customWorkoutTitle(t, workout),
                minutes,
                defaultValue: '{{title}} · {{minutes}} min',
              })
            : status.program.activity === 'ride'
              ? t('runPrograms.banner.titleRide', {
                  week: workout.week + 1,
                  ride: workout.day + 1,
                  minutes,
                  defaultValue:
                    'Week {{week}}, ride {{ride}} · {{minutes}} min',
                })
              : status.program.activity === 'walk'
                ? t('runPrograms.banner.titleWalk', {
                    week: workout.week + 1,
                    walk: workout.day + 1,
                    minutes,
                    defaultValue:
                      'Week {{week}}, walk {{walk}} · {{minutes}} min',
                  })
                : t('runPrograms.banner.title', {
                    week: workout.week + 1,
                    run: workout.day + 1,
                    minutes,
                    defaultValue:
                      'Week {{week}}, run {{run}} · {{minutes}} min',
                  })}
        </Text>
        {isToday ? (
          <Button variant="primary" onPress={onStart}>
            {t('runPrograms.banner.start', { defaultValue: 'Start' })}
          </Button>
        ) : null}
      </View>
      {isToday ? (
        <ZoneCheckNote program={status.program} workout={workout} />
      ) : null}
      {offerSend ? (
        <Button
          variant="outline"
          className="mt-3"
          onPress={() => sendToGarmin.mutate({ date: today })}
          disabled={sendToGarmin.isPending}
          testID="run-program-send-to-garmin"
        >
          {sendToGarmin.isPending
            ? t('garminPush.sending', { defaultValue: 'Sending…' })
            : t('garminPush.send', { defaultValue: 'Send to Garmin' })}
        </Button>
      ) : null}
      {offerSend ? (
        <Button
          variant="outline"
          className="mt-2"
          onPress={() => sendToGarmin.mutate({ date: today, indoor: true })}
          disabled={sendToGarmin.isPending}
          testID="run-program-send-to-garmin-treadmill"
        >
          {t('garminPush.sendTreadmill', {
            defaultValue: 'Send indoor run to Garmin',
          })}
        </Button>
      ) : null}
      {offerWeek ? (
        <Button
          variant="outline"
          className="mt-2"
          onPress={() => sendWeekToGarmin.mutate(false)}
          disabled={sendWeekToGarmin.isPending}
          testID="run-program-send-week-to-garmin"
        >
          {t('garminPush.sendWeek', { defaultValue: 'Send week to Garmin' })}
        </Button>
      ) : null}
      {isToday &&
      garminLinked &&
      alreadySent &&
      status.program.activity !== 'ride' ? (
        <Text
          className="text-text-muted text-xs mt-3"
          testID="run-program-already-sent"
        >
          {t('garminPush.alreadySent', {
            defaultValue: 'This program is already on your Garmin calendar.',
          })}
        </Text>
      ) : null}
      {ease ? (
        <View className="mt-3 pt-3 border-t border-border-subtle">
          <Text className="text-text-secondary text-sm mb-2">
            {ease.reason === 'break'
              ? t('runPrograms.banner.easeBack', {
                  workouts: ease.count,
                  days: ease.daysAway,
                  percent: Math.abs(ease.percent),
                  defaultValue:
                    "It's been {{days}} days since your last workout. Ease the running in the next {{workouts}} workouts by {{percent}}% to build back safely?",
                })
              : ease.reason === 'load'
                ? t('runPrograms.banner.easeLoad', {
                    workouts: ease.count,
                    percent: Math.abs(ease.percent),
                    defaultValue:
                      'Your training jumped well above your usual this week. Ease the running in the next {{workouts}} workouts by {{percent}}% to bring it back toward your usual?',
                  })
                : ease.readiness.level === 'low'
                  ? t('runPrograms.banner.easeReadiness.low', {
                      score: ease.readiness.score ?? 0,
                      reason: readinessReason(ease.readiness, t),
                      percent: Math.abs(ease.percent),
                      defaultValue:
                        "Readiness is low today ({{score}}): {{reason}}. Make today's run {{percent}}% shorter?",
                    })
                  : t('runPrograms.banner.easeReadiness.moderate', {
                      score: ease.readiness.score ?? 0,
                      reason: readinessReason(ease.readiness, t),
                      percent: Math.abs(ease.percent),
                      defaultValue:
                        "Readiness is moderate today ({{score}}): {{reason}}. Make today's run {{percent}}% shorter?",
                    })}
          </Text>
          <View className="flex-row gap-2">
            <Button
              variant="outline"
              onPress={() => void easeBackIn(ease.percent, ease.count)}
              disabled={easing}
            >
              {ease.reason === 'readiness'
                ? t('runPrograms.banner.easeReadiness.action', {
                    defaultValue: 'Ease today',
                  })
                : t('runPrograms.banner.easeBackAction', {
                    defaultValue: 'Ease back in',
                  })}
            </Button>
            <Button variant="ghost" onPress={() => setEaseDismissed(true)}>
              {ease.reason === 'readiness'
                ? t('runPrograms.banner.easeReadiness.dismiss', {
                    defaultValue: 'Keep the plan',
                  })
                : t('runPrograms.banner.easeBackDismiss', {
                    defaultValue: 'Not now',
                  })}
            </Button>
          </View>
        </View>
      ) : null}
      {logged ? (
        <View className="mt-3 pt-3 border-t border-border-subtle flex-row items-center justify-between">
          <Text className="text-text-secondary text-sm flex-1 mr-3">
            {status.program.activity === 'ride'
              ? t('runPrograms.banner.loggedRide', {
                  defaultValue:
                    'You logged a ride today. Count it as this workout?',
                })
              : status.program.activity === 'walk'
                ? t('runPrograms.banner.loggedWalk', {
                    defaultValue:
                      'You logged a walk today. Count it as this workout?',
                  })
                : t('runPrograms.banner.loggedRun', {
                    defaultValue:
                      'You logged a run today. Count it as this workout?',
                  })}
          </Text>
          <Button
            variant="outline"
            onPress={() => void countLoggedRun(logged.id)}
            disabled={counting}
          >
            {t('runPrograms.banner.countIt', { defaultValue: 'Count it' })}
          </Button>
        </View>
      ) : null}
    </View>
  );
};

export default RunProgramBanner;
