import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GARMIN_PERSONAL_PROVIDER_TYPE } from '@workspace/shared';
import { garminKeys } from '@/api/keys/integrations';
import {
  pushRunWeekToGarmin,
  pushRunWorkoutToGarmin,
  pushStrengthPlanToGarmin,
  pushStrengthWorkoutToGarmin,
} from '@/api/Integrations/integrations';
import { fetchGarminStatus } from '@/api/Settings/externalProviderService';
import { useToast } from '@/hooks/use-toast';
import { rememberProgramSentToGarmin } from './useGarminProgramSent';

/**
 * Whether workouts can be sent to Garmin Connect: a Garmin account linked by
 * sign-in. A Personal API key connection is read-only, so it cannot (shares
 * the status query's cache).
 */
export const useGarminLinked = (enabled: boolean): boolean => {
  const { data } = useQuery({
    queryKey: garminKeys.status,
    queryFn: fetchGarminStatus,
    enabled,
  });
  return (
    Boolean(data?.isLinked) &&
    data?.providerType !== GARMIN_PERSONAL_PROVIDER_TYPE
  );
};

/** Sends the next run program workout to Garmin Connect and says how it went. */
export const usePushRunWorkoutToGarminMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ date, indoor }: { date: string; indoor?: boolean }) =>
      pushRunWorkoutToGarmin(date, indoor),
    onSuccess: (result) => {
      if (result.status === 'pushed') {
        toast({
          title: t(
            'trainingPrograms.banner.garminSent',
            'Sent to Garmin Connect'
          ),
          description: t(
            'trainingPrograms.banner.garminSentHint',
            '{{name}} will reach your watch with its next sync, under Training → Workouts.',
            { name: result.name }
          ),
        });
      } else {
        toast({
          title: t(
            'trainingPrograms.banner.garminNothing',
            'No workout to send'
          ),
        });
      }
    },
    meta: {
      errorMessage: t(
        'trainingPrograms.banner.garminError',
        'Could not send the workout to Garmin Connect.'
      ),
    },
  });
};

/**
 * Sends the coming week of run program workouts to Garmin Connect, or with
 * `scope: 'program'` every workout the program has left.
 */
export const usePushRunWeekToGarminMutation = (
  scope: 'week' | 'program' = 'week'
) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (indoor: boolean) => pushRunWeekToGarmin(indoor, scope),
    onSuccess: (result) => {
      if (scope === 'program' && result.status === 'pushed') {
        const lastDay = result.workouts
          .map((w) => w.date)
          .reduce((a, b) => (a > b ? a : b), '');
        if (lastDay) rememberProgramSentToGarmin(lastDay);
      }
      if (result.status === 'pushed') {
        toast({
          title: t(
            'trainingPrograms.banner.garminWeekSent',
            'Sent to Garmin Connect'
          ),
          description: t(
            'trainingPrograms.banner.garminWeekSentHint',
            '{{count}} workouts are on your Garmin calendar and will reach your watch with its next sync.',
            { count: result.workouts.length }
          ),
        });
      } else {
        toast({
          title: t(
            'trainingPrograms.banner.garminNothing',
            'No workout to send'
          ),
        });
      }
    },
    meta: {
      errorMessage: t(
        'trainingPrograms.banner.garminError',
        'Could not send the workout to Garmin Connect.'
      ),
    },
  });
};

/** Sends a saved strength workout to Garmin Connect and says how it went. */
export const usePushStrengthWorkoutToGarminMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({
      presetId,
      date,
    }: {
      presetId: string | number;
      date: string;
    }) => pushStrengthWorkoutToGarmin(presetId, date),
    onSuccess: (result) => {
      toast({
        title: t('workoutPresetsManager.garminSent', 'Sent to Garmin Connect'),
        description:
          result.unmatched.length > 0
            ? t(
                'workoutPresetsManager.garminSentUnmatched',
                '{{name}} will reach your watch with its next sync. Garmin has no exact match for: {{exercises}}. They are sent as generic steps with their names as notes.',
                { name: result.name, exercises: result.unmatched.join(', ') }
              )
            : t(
                'workoutPresetsManager.garminSentHint',
                '{{name}} will reach your watch with its next sync, under Training → Workouts.',
                { name: result.name }
              ),
      });
    },
    meta: {
      errorMessage: t(
        'workoutPresetsManager.garminError',
        'Could not send the workout to Garmin Connect.'
      ),
    },
  });
};

/** Sends a weekly workout plan to Garmin Connect and says how it went. */
export const usePushStrengthPlanToGarminMutation = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({
      planId,
      weeks,
    }: {
      planId: string | number;
      weeks?: number;
    }) => pushStrengthPlanToGarmin(planId, weeks),
    onSuccess: (result) => {
      if (result.status === 'pushed') {
        const days = result.workouts.reduce((sum, w) => sum + w.days, 0);
        const unmatched = [
          ...new Set(result.workouts.flatMap((w) => w.unmatched)),
        ];
        toast({
          title: t('workoutPlansManager.garminSent', 'Sent to Garmin Connect'),
          description:
            unmatched.length > 0
              ? t(
                  'workoutPlansManager.garminSentUnmatched',
                  '{{days}} workouts from {{from}} to {{to}} are on your Garmin calendar. Garmin has no exact match for: {{exercises}}. They are sent as generic steps with their names as notes.',
                  {
                    days,
                    from: result.from,
                    to: result.to,
                    exercises: unmatched.join(', '),
                  }
                )
              : t(
                  'workoutPlansManager.garminSentHint',
                  '{{days}} workouts from {{from}} to {{to}} are on your Garmin calendar and will reach your watch with its next sync.',
                  { days, from: result.from, to: result.to }
                ),
        });
      } else {
        toast({
          title: t('workoutPlansManager.garminNothing', 'No workout to send'),
        });
      }
    },
    meta: {
      errorMessage: t(
        'workoutPlansManager.garminError',
        'Could not send the plan to Garmin Connect.'
      ),
    },
  });
};
