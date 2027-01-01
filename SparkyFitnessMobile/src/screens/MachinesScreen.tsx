import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  gymMachineTitle,
  machineStackSpan,
  splitGymMachines,
  type GymMachineResponse,
} from '@workspace/shared';

import FoodThumbnail from '../components/FoodThumbnail';
import LibrarySearchBar from '../components/LibrarySearchBar';
import { useFoodImageSourceContext } from '../components/FoodImageSourceProvider';
import StatusView from '../components/StatusView';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useGymMachines } from '../hooks/useGymMachines';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { formatLocalizedNumber } from '../localization';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Machines'>;

/** Case-insensitive match on number, name, brand and settings. */
function matchesSearch(machine: GymMachineResponse, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [machine.label, machine.name, machine.brand, machine.notes].some(
    (value) => value?.toLowerCase().includes(needle)
  );
}

/**
 * The gym machines a person trains on (#3990). A gym can have dozens, so
 * this is a searchable list like the library screens, not a card each.
 */
const MachinesScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { machines: saved, isLoading, isError, refetch } = useGymMachines();
  // Fixed weights share the list but have their own screen.
  const machines = useMemo(() => splitGymMachines(saved).machines, [saved]);
  const getImageSource = useFoodImageSourceContext();
  const [searchText, setSearchText] = useState('');
  // One form push at a time, even on a double tap during the transition.
  const { runNavigationAction } = useNavigationActionGuard(navigation);
  const openForm = (machineId?: string) =>
    runNavigationAction(() =>
      navigation.navigate('MachineForm', machineId ? { machineId } : {})
    );

  const filtered = useMemo(
    () => machines.filter((machine) => matchesSearch(machine, searchText)),
    [machines, searchText]
  );

  const header = useScreenHeader({
    title: t('machines.title', { defaultValue: 'Machines' }),
    left: { kind: 'back' },
    right: [
      {
        kind: 'primary',
        label: t('machines.add', { defaultValue: 'Add' }),
        onPress: () => openForm(),
      },
    ],
  });

  const renderRow = ({
    item,
    index,
  }: {
    item: GymMachineResponse;
    index: number;
  }) => {
    const title = gymMachineTitle(item);
    const subtitle = [item.brand, item.notes].filter(Boolean).join(' · ');
    // The weight stack's span (#3990), so machines still missing one show.
    const span = machineStackSpan(item.weight_stack);
    const formatWeight = (value: number) =>
      formatLocalizedNumber(value, { maximumFractionDigits: 3 });
    return (
      <TouchableOpacity
        className={`px-4 py-3 flex-row items-center gap-3 ${index < filtered.length - 1 ? 'border-b border-border-subtle' : ''}`}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={() => openForm(item.id)}
      >
        <FoodThumbnail
          image={item.image_url}
          getImageSource={getImageSource}
          size={44}
          showFallback={false}
          testID={`machine-photo-${item.id}`}
        />
        <View className="min-w-0 flex-1">
          <Text
            className="text-text-primary text-base font-medium"
            numberOfLines={1}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              className="text-sm mt-0.5 text-text-secondary"
              numberOfLines={2}
            >
              {subtitle}
            </Text>
          ) : null}
          {span ? (
            <Text
              className="text-sm mt-0.5 text-text-secondary"
              numberOfLines={1}
              testID={`machine-stack-${item.id}`}
            >
              {t('machines.stack.span', {
                defaultValue: 'Stack {{lightest}}–{{heaviest}} {{unit}}',
                lightest: formatWeight(span.lightest),
                heaviest: formatWeight(span.heaviest),
                unit:
                  span.unit === 'kg'
                    ? t('plates.unitKg', { defaultValue: 'kg' })
                    : t('plates.unitLb', { defaultValue: 'lb' }),
              })}
            </Text>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  const renderContent = () => {
    if (isError) {
      return (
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
      );
    }
    if (isLoading) return <StatusView loading />;
    if (machines.length === 0) {
      return (
        <StatusView
          icon="exercise-weights"
          title={t('machines.empty', { defaultValue: 'No machines yet' })}
          subtitle={t('machines.emptyHint', {
            defaultValue:
              'Add the machines from your gym with their number and your settings, then pick one for an exercise in a workout preset.',
          })}
          action={{
            label: t('machines.addMachine', { defaultValue: 'Add machine' }),
            onPress: () => openForm(),
          }}
        />
      );
    }
    return (
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        renderItem={renderRow}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <StatusView
            icon="search"
            title={t('machines.noMatches', {
              defaultValue: 'No machines match your search',
            })}
          />
        }
        contentContainerStyle={{
          paddingBottom: insets.bottom + activeWorkoutBarPadding + 16,
          flexGrow: 1,
        }}
      />
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      {machines.length > 0 && !isError ? (
        <LibrarySearchBar
          value={searchText}
          onChangeText={setSearchText}
          placeholder={t('machines.search', {
            defaultValue: 'Search machines...',
          })}
        />
      ) : null}
      {renderContent()}
    </View>
  );
};

export default MachinesScreen;
