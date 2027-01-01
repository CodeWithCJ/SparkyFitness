import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { machineStackSpan, splitGymMachines } from '@workspace/shared';

import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useGymMachines } from '../hooks/useGymMachines';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { formatLocalizedNumber } from '../localization';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'FixedWeights'>;

/**
 * The dumbbells, kettlebells and fixed barbells a gym has, as named sets.
 * They are gym machines of another kind, so presets pick them the same way.
 */
const FixedWeightsScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { machines, isLoading, isError, refetch } = useGymMachines();
  const items = splitGymMachines(machines).fixedWeights;
  // One form push at a time, even on a double tap during the transition.
  const { runNavigationAction } = useNavigationActionGuard(navigation);
  const openForm = (itemId?: string) =>
    runNavigationAction(() =>
      navigation.navigate('FixedWeightForm', itemId ? { itemId } : {})
    );

  const header = useScreenHeader({
    title: t('fixedWeights.title', { defaultValue: 'Fixed weights' }),
    left: { kind: 'back' },
    right: [
      {
        kind: 'primary',
        label: t('machines.add', { defaultValue: 'Add' }),
        onPress: () => openForm(),
      },
    ],
  });

  const formatWeight = (value: number) =>
    formatLocalizedNumber(value, { maximumFractionDigits: 3 });
  const spanText = (item: (typeof items)[number]) => {
    const span = machineStackSpan(item.weight_stack);
    return span == null
      ? undefined
      : t('fixedWeights.span', {
          defaultValue: '{{lightest}}–{{heaviest}} {{unit}}',
          lightest: formatWeight(span.lightest),
          heaviest: formatWeight(span.heaviest),
          unit:
            span.unit === 'kg'
              ? t('plates.unitKg', { defaultValue: 'kg' })
              : t('plates.unitLb', { defaultValue: 'lb' }),
        });
  };

  const renderContent = () => {
    if (isError) {
      return (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={t('fixedWeights.loadFailed', {
            defaultValue: 'Could not load your fixed weights.',
          })}
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
          }}
        />
      );
    }
    if (isLoading) return <StatusView loading />;
    if (items.length === 0) {
      return (
        <StatusView
          icon="exercise-weights"
          title={t('fixedWeights.empty', {
            defaultValue: 'No fixed weights yet',
          })}
          subtitle={t('fixedWeights.description', {
            defaultValue:
              'Dumbbells, kettlebells and barbells whose weight never changes. Bars you load with plates belong under Plates & bars.',
          })}
          action={{
            label: t('fixedWeights.add', { defaultValue: 'Add fixed weights' }),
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
          {items.map((item) => (
            <SettingsRow
              key={item.id}
              icon="exercise-weights"
              title={item.name}
              subtitle={spanText(item)}
              onPress={() => openForm(item.id)}
              testID={`fixed-weight-${item.id}`}
            />
          ))}
        </SettingsRowGroup>
        <Text className="mt-3 px-2 text-sm text-text-secondary">
          {t('fixedWeights.description', {
            defaultValue:
              'Dumbbells, kettlebells and barbells whose weight never changes. Bars you load with plates belong under Plates & bars.',
          })}
        </Text>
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

export default FixedWeightsScreen;
