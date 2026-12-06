import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { gymMachineTitle, type GymMachineResponse } from '@workspace/shared';

import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useGymMachines } from '../hooks/useGymMachines';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Machines'>;

const MachineCard: React.FC<{
  machine: GymMachineResponse;
  onPress: () => void;
}> = ({ machine, onPress }) => {
  const { t } = useTranslation();
  const title = gymMachineTitle(machine);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <Text className="text-base font-semibold text-text-primary">{title}</Text>
      {machine.brand ? (
        <Text className="text-sm text-text-secondary" numberOfLines={1}>
          {machine.brand}
        </Text>
      ) : null}
      {machine.notes ? (
        <Text className="text-sm text-text-primary mt-2">{machine.notes}</Text>
      ) : null}
      <Text className="text-xs text-text-secondary mt-2">
        {t('machines.presetCount', {
          count: machine.preset_count,
          defaultValue: 'Used in {{count}} workout presets',
          defaultValue_one: 'Used in {{count}} workout preset',
          defaultValue_other: 'Used in {{count}} workout presets',
        })}
      </Text>
    </Pressable>
  );
};

/** The gym machines a person trains on (#3990). */
const MachinesScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { machines, isLoading, isError, refetch } = useGymMachines();

  const header = useScreenHeader({
    title: t('machines.title', { defaultValue: 'Machines' }),
    left: { kind: 'back' },
    right: [
      {
        kind: 'primary',
        label: t('machines.add', { defaultValue: 'Add' }),
        onPress: () => navigation.navigate('MachineForm', {}),
      },
    ],
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      {isError ? (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('machines.loadFailed', {
            defaultValue: 'Could not load your machines.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
          }}
        />
      ) : isLoading ? (
        <StatusView loading />
      ) : machines.length === 0 ? (
        <StatusView
          icon="exercise-weights"
          title={t('machines.empty', { defaultValue: 'No machines yet' })}
          subtitle={t('machines.emptyHint', {
            defaultValue:
              'Add the machines from your gym with their number and your settings, then pick one for an exercise in a workout preset.',
          })}
          action={{
            label: t('machines.addMachine', { defaultValue: 'Add machine' }),
            onPress: () => navigation.navigate('MachineForm', {}),
          }}
        />
      ) : (
        <ScrollView
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 24 + activeWorkoutBarPadding,
          }}
        >
          {machines.map((machine) => (
            <MachineCard
              key={machine.id}
              machine={machine}
              onPress={() =>
                navigation.navigate('MachineForm', { machineId: machine.id })
              }
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
};

export default MachinesScreen;
