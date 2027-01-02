import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { gymExerciseFit } from '@workspace/shared';

import Button from './ui/Button';
import { useGyms } from '../hooks/useGyms';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { gymMissingList } from '../utils/gyms';

interface Props {
  entryId: string;
  exerciseName: string;
  equipment?: string[] | null;
  onSwap?: () => void;
}

/**
 * Marks an exercise the workout's gym cannot do. It never removes it:
 * "Keep it" is always there.
 */
const NoticeForGym: React.FC<Props & { gymId: string }> = ({
  gymId,
  entryId,
  exerciseName,
  equipment,
  onSwap,
}) => {
  const { t } = useTranslation();
  const { gyms } = useGyms();
  const sessionId = useActiveWorkoutStore((s) => s.sessionId);
  const gym = gyms.find((item) => item.id === gymId);
  // A replaced exercise keeps its entry id, so the kept mark names it too.
  const keepKey = `${sessionId}:${entryId}:${gymId}:${exerciseName}`;
  const kept = useAppPreferencesStore((s) => s.gymKeptKeys.includes(keepKey));
  const keep = useAppPreferencesStore((s) => s.keepExerciseAtGym);

  if (!gym || kept) return null;
  const fit = gymExerciseFit({ name: exerciseName, equipment }, gym);
  if (fit.status !== 'missing') return null;

  return (
    <View
      accessibilityRole="alert"
      className="mt-2 rounded-xl border border-border-subtle bg-raised p-3"
    >
      <Text className="text-sm text-text-primary">
        {t('gyms.notAt', {
          defaultValue: 'Not at {{gym}}: needs {{missing}}',
          gym: gym.name,
          missing: gymMissingList(t, fit),
        })}
      </Text>
      <View className="mt-2 flex-row gap-2">
        {onSwap && (
          <Button
            variant="primary"
            onPress={onSwap}
            accessibilityRole="button"
            textClassName="text-sm"
          >
            {t('gyms.swapForToday', { defaultValue: 'Swap for today' })}
          </Button>
        )}
        <Button
          variant="ghost"
          onPress={() => keep(keepKey)}
          accessibilityRole="button"
          textClassName="text-sm"
        >
          {t('gyms.keepIt', { defaultValue: 'Keep it' })}
        </Button>
      </View>
    </View>
  );
};

/** Reads nothing until the workout has a gym. */
const GymFitNotice: React.FC<Props> = (props) => {
  const gymId = useActiveWorkoutStore((s) => s.session?.gym_id ?? null);
  return gymId ? <NoticeForGym {...props} gymId={gymId} /> : null;
};

export default GymFitNotice;
