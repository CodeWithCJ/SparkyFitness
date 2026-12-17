import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  fetchGarminLinked,
  pushRunWeekToGarmin,
  pushRunWorkoutToGarmin,
  pushStrengthPlanToGarmin,
  pushStrengthWorkoutToGarmin,
} from '../services/api/garminApi';
import { addLog } from '../services/LogService';
import { garminLinkedQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { formatDateWithYear } from '../utils/dayLabel';
import { rememberProgramSentToGarmin } from './useGarminProgramSent';

/**
 * Whether Garmin Connect is linked on the server. A server that cannot say
 * (offline, or older than the route) reads as not linked, so the buttons that
 * need it simply stay out of the way.
 */
export function useGarminLinked(): boolean {
  const query = useQuery({
    queryKey: garminLinkedQueryKey,
    queryFn: fetchGarminLinked,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  // Linking Garmin elsewhere (the web) should show here when the person returns.
  useRefetchOnFocus(query.refetch, true);
  return query.data === true;
}

function useSendFailedToast() {
  const { t } = useTranslation();
  return (error: unknown) => {
    addLog(`[Garmin] Could not send the workout: ${error}`, 'WARNING');
    Toast.show({
      type: 'error',
      text1: t('garminPush.error', {
        defaultValue: 'Could not send the workout to Garmin Connect',
      }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };
}

/** Sends the run program's next workout to Garmin Connect and says how it went. */
export function useSendRunWorkoutToGarmin() {
  const { t } = useTranslation();
  const failed = useSendFailedToast();
  return useMutation({
    mutationFn: ({ date, indoor }: { date: string; indoor?: boolean }) =>
      pushRunWorkoutToGarmin(date, indoor),
    onSuccess: (result) => {
      Toast.show({
        type: 'success',
        text1:
          result.status === 'pushed'
            ? t('garminPush.sent', { defaultValue: 'Sent to Garmin Connect' })
            : t('garminPush.nothing', {
                defaultValue: 'No workout to send',
              }),
        text2:
          result.status === 'pushed'
            ? t('garminPush.sentHint', {
                name: result.name,
                defaultValue:
                  '{{name}} will reach your watch with its next sync, under Training → Workouts.',
              })
            : undefined,
      });
    },
    onError: failed,
  });
}

/** Sends the coming week of run program workouts to Garmin Connect. */
export function useSendRunWeekToGarmin(scope: 'week' | 'program' = 'week') {
  const { t } = useTranslation();
  const failed = useSendFailedToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (indoor: boolean) => pushRunWeekToGarmin(indoor, scope),
    onSuccess: (result) => {
      if (scope === 'program' && result.status === 'pushed') {
        const lastDay = result.workouts
          .map((w) => w.date)
          .reduce((a, b) => (a > b ? a : b), '');
        if (lastDay) {
          rememberProgramSentToGarmin(queryClient, lastDay).catch((error) =>
            addLog(
              `[Garmin] Could not remember the sent program: ${error}`,
              'WARNING'
            )
          );
        }
      }
      Toast.show({
        type: 'success',
        text1:
          result.status === 'pushed'
            ? t('garminPush.sent', { defaultValue: 'Sent to Garmin Connect' })
            : t('garminPush.nothing', { defaultValue: 'No workout to send' }),
        text2:
          result.status === 'pushed'
            ? t('garminPush.weekSentHint', {
                count: result.workouts.length,
                defaultValue:
                  '{{count}} workouts are on your Garmin calendar and will reach your watch with its next sync.',
              })
            : undefined,
      });
    },
    onError: failed,
  });
}

/** Sends a saved strength workout to Garmin Connect and says how it went. */
export function useSendPresetToGarmin() {
  const { t } = useTranslation();
  const failed = useSendFailedToast();
  return useMutation({
    mutationFn: ({ presetId, date }: { presetId: string; date: string }) =>
      pushStrengthWorkoutToGarmin(presetId, date),
    onSuccess: (result) => {
      Toast.show({
        type: 'success',
        text1: t('garminPush.sent', { defaultValue: 'Sent to Garmin Connect' }),
        text2:
          result.unmatched.length > 0
            ? t('garminPush.sentUnmatched', {
                name: result.name,
                exercises: result.unmatched.join(', '),
                defaultValue:
                  '{{name}} will reach your watch with its next sync. Garmin has no exact match for: {{exercises}}. They are sent as generic steps with their names as notes.',
              })
            : t('garminPush.sentHint', {
                name: result.name,
                defaultValue:
                  '{{name}} will reach your watch with its next sync, under Training → Workouts.',
              }),
      });
    },
    onError: failed,
  });
}

/** Sends a weekly workout plan to Garmin Connect and says how it went. */
export function useSendStrengthPlanToGarmin() {
  const { t } = useTranslation();
  const failed = useSendFailedToast();
  return useMutation({
    mutationFn: (planId: string) => pushStrengthPlanToGarmin(planId),
    onSuccess: (result) => {
      if (result.status !== 'pushed') {
        Toast.show({
          type: 'success',
          text1: t('garminPush.nothing', {
            defaultValue: 'No workout to send',
          }),
        });
        return;
      }
      const unmatched = [
        ...new Set(result.workouts.flatMap((w) => w.unmatched)),
      ];
      const days = result.workouts.reduce((sum, w) => sum + w.days, 0);
      Toast.show({
        type: 'success',
        text1: t('garminPush.sent', { defaultValue: 'Sent to Garmin Connect' }),
        text2:
          unmatched.length > 0
            ? t('garminPush.planSentUnmatched', {
                count: days,
                from: formatDateWithYear(result.from),
                to: formatDateWithYear(result.to),
                exercises: unmatched.join(', '),
                defaultValue_one:
                  '{{count}} workout from {{from}} to {{to}} is on your Garmin calendar. Garmin has no exact match for: {{exercises}}. They are sent as generic steps with their names as notes.',
                defaultValue_other:
                  '{{count}} workouts from {{from}} to {{to}} are on your Garmin calendar. Garmin has no exact match for: {{exercises}}. They are sent as generic steps with their names as notes.',
              })
            : t('garminPush.planSentHint', {
                count: days,
                from: formatDateWithYear(result.from),
                to: formatDateWithYear(result.to),
                defaultValue_one:
                  '{{count}} workout from {{from}} to {{to}} is on your Garmin calendar and will reach your watch with its next sync.',
                defaultValue_other:
                  '{{count}} workouts from {{from}} to {{to}} are on your Garmin calendar and will reach your watch with its next sync.',
              }),
      });
    },
    onError: failed,
  });
}
