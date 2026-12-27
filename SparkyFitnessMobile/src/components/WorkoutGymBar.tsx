import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';

import GymPicker from './GymPicker';
import { useGyms } from '../hooks/useGyms';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { startingGymId } from '../utils/gyms';

/**
 * "At: Home" on the live workout. A newly started workout takes the last
 * choice; nothing shows while no gym is saved.
 */
const WorkoutGymBar: React.FC = () => {
  const { t } = useTranslation();
  const { gyms } = useGyms();
  const choice = useAppPreferencesStore((s) => s.workoutGymChoice);
  const setChoice = useAppPreferencesStore((s) => s.setWorkoutGymChoice);
  const sessionId = useActiveWorkoutStore((s) => s.sessionId);
  const createdByLiveStart = useActiveWorkoutStore((s) => s.createdByLiveStart);
  const gymId = useActiveWorkoutStore((s) => s.session?.gym_id ?? null);

  useEffect(() => {
    // A resumed workout keeps the gym it was saved with.
    if (!sessionId || !createdByLiveStart || gymId || !gyms.length) return;
    const start = gyms.find((gym) => gym.id === startingGymId(choice, gyms));
    if (!start) return;
    useActiveWorkoutStore.getState().setSessionGym(start.id, start.name, null);
  }, [sessionId, createdByLiveStart, gymId, gyms, choice]);

  if (!gyms.length || !sessionId) return null;

  const handleSelect = (nextId: string | null) => {
    setChoice(nextId ?? 'none');
    const nameOf = (id: string | null) =>
      gyms.find((gym) => gym.id === id)?.name ?? null;
    useActiveWorkoutStore
      .getState()
      .setSessionGym(nextId, nameOf(nextId), nameOf(gymId));
  };

  return (
    <View className="flex-row items-center gap-2 px-4 py-1.5">
      <Text className="text-sm font-semibold text-text-secondary">
        {t('gyms.at', { defaultValue: 'At:' })}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <GymPicker gyms={gyms} gymId={gymId} onSelect={handleSelect} />
      </ScrollView>
    </View>
  );
};

export default WorkoutGymBar;
