import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import { useScreenHeader } from '../hooks/useScreenHeader';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Equipment'>;

/**
 * Hub for the gear a person tracks: shoes, bikes, gym machines, fixed weights
 * and plates & bars; a new kind is another `SettingsRow` here plus its own screen.
 */
const EquipmentScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');

  const header = useScreenHeader({
    title: t('equipmentHub.title', { defaultValue: 'Equipment' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24 + activeWorkoutBarPadding,
        }}
      >
        <SettingsRowGroup>
          <SettingsRow
            icon="exercise-running"
            title={t('shoes.title', { defaultValue: 'Shoes' })}
            subtitle={t('equipmentHub.shoesSubtitle', {
              defaultValue: 'Running shoes and their mileage',
            })}
            onPress={() => navigation.navigate('Shoes')}
            testID="equipment-shoes"
          />
          <SettingsRow
            icon="exercise-cycling"
            title={t('bikes.title', { defaultValue: 'Bikes' })}
            subtitle={t('equipmentHub.bikesSubtitle', {
              defaultValue: 'Bikes, their distance and component wear',
            })}
            onPress={() => navigation.navigate('Bikes')}
            testID="equipment-bikes"
          />
          <SettingsRow
            icon="wrench"
            title={t('machines.title', { defaultValue: 'Machines' })}
            subtitle={t('equipmentHub.machinesSubtitle', {
              defaultValue: 'Gym machines and your settings',
            })}
            onPress={() => navigation.navigate('Machines')}
            testID="equipment-machines"
          />
          <SettingsRow
            icon="exercise-weights"
            title={t('fixedWeights.title', { defaultValue: 'Fixed weights' })}
            subtitle={t('equipmentHub.fixedWeightsSubtitle', {
              defaultValue: 'Dumbbells, kettlebells and fixed barbells',
            })}
            onPress={() => navigation.navigate('FixedWeights')}
            testID="equipment-fixed-weights"
          />
          <SettingsRow
            icon="exercise-weights"
            title={t('plates.title', { defaultValue: 'Plates & bars' })}
            subtitle={t('equipmentHub.platesSubtitle', {
              defaultValue:
                'The bars and plates you own, for the plate calculator',
            })}
            onPress={() => navigation.navigate('PlateInventory')}
            testID="equipment-plates"
          />
        </SettingsRowGroup>
      </ScrollView>
    </View>
  );
};

export default EquipmentScreen;
