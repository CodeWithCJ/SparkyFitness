import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { GymResponse } from '@workspace/shared';

import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useGyms, useRefreshGymsOnFocus } from '../hooks/useGyms';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { gymEquipmentLabel, gymFeatureLabel } from '../utils/gyms';
import { GYM_EQUIPMENT, GYM_FEATURES } from '@workspace/shared';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Gyms'>;

/** The places the person trains, each with what it has. */
const GymsScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { gyms, isLoading, isError, refetch } = useGyms();
  useRefreshGymsOnFocus(refetch);
  const { runNavigationAction } = useNavigationActionGuard(navigation);
  const openForm = (gymId?: string) =>
    runNavigationAction(() =>
      navigation.navigate('GymForm', gymId ? { gymId } : {})
    );

  const header = useScreenHeader({
    title: t('gyms.title', { defaultValue: 'Gyms' }),
    left: { kind: 'back' },
    right: [
      {
        kind: 'primary',
        label: t('gyms.add', { defaultValue: 'Add' }),
        onPress: () => openForm(),
      },
    ],
  });

  const describe = (gym: GymResponse) => {
    const has = [
      ...GYM_EQUIPMENT.filter((item) => gym.equipment.includes(item)).map(
        (item) => gymEquipmentLabel(t, item)
      ),
      ...GYM_FEATURES.filter((item) => gym.features.includes(item)).map(
        (item) => gymFeatureLabel(t, item)
      ),
    ];
    const list = has.length
      ? has.join(', ')
      : t('gyms.startingSets.bodyweight', { defaultValue: 'Bodyweight only' });
    return gym.is_default
      ? `${t('gyms.useAsDefault', { defaultValue: 'Default gym' })} · ${list}`
      : list;
  };

  const renderContent = () => {
    if (isError) {
      return (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('gyms.failedToLoad', {
            defaultValue: 'Failed to load gyms.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
          }}
        />
      );
    }
    if (isLoading) return <StatusView loading />;
    if (gyms.length === 0) {
      return (
        <StatusView
          icon="location"
          title={t('gyms.emptyTitle', { defaultValue: 'No gyms yet' })}
          subtitle={t('gyms.empty', {
            defaultValue:
              'No gyms yet. Add the places you train to see which exercises fit each one.',
          })}
          action={{
            label: t('gyms.addGym', { defaultValue: 'Add gym' }),
            onPress: () => openForm(),
          }}
        />
      );
    }
    return (
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24 + activeWorkoutBarPadding,
        }}
      >
        <SettingsRowGroup>
          {gyms.map((gym) => (
            <SettingsRow
              key={gym.id}
              icon="location"
              title={gym.name}
              subtitle={describe(gym)}
              onPress={() => openForm(gym.id)}
              testID={`gym-${gym.id}`}
            />
          ))}
        </SettingsRowGroup>
      </ScrollView>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      {renderContent()}
    </View>
  );
};

export default GymsScreen;
