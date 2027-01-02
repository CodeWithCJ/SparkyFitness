import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  GYM_MACHINE_NAME_MAX,
  isFixedWeight,
  machineStackFromDraft,
  machineStackToDraft,
  type GymMachineResponse,
  type MachineStackDraft,
} from '@workspace/shared';

import FormInput from '../components/FormInput';
import MachineWeightStackEditor from '../components/MachineWeightStackEditor';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useGymMachineMutations,
  useGymMachines,
} from '../hooks/useGymMachines';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { addLog } from '../services/LogService';
import { createInFlightGuard } from '../utils/duplicatePress';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'FixedWeightForm'>;

const FixedWeightForm: React.FC<{
  item: GymMachineResponse | null;
  onDone: () => void;
}> = ({ item, onDone }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { createMutation, updateMutation, deleteMutation } =
    useGymMachineMutations();
  const { preferences } = usePreferences();

  // A save goes on after Back is pressed; it must not leave a second screen.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [name, setName] = useState(item?.name ?? '');
  // Until something is typed, a new set follows the lifter's unit, which can
  // arrive after the form opened. It starts with one empty range, since it
  // needs weights to save.
  const [typedDraft, setTypedDraft] = useState<MachineStackDraft | null>(() =>
    item?.weight_stack ? machineStackToDraft(item.weight_stack, 'kg') : null
  );
  const draft = typedDraft ?? {
    unit: preferences?.default_weight_unit === 'lbs' ? 'lbs' : 'kg',
    ranges: [{ from: '', step: '', to: '' }],
    addOns: [],
  };
  const { stack, issue, rangeEnd, rangeOverlap } = machineStackFromDraft(draft);

  // Blocks a second tap that lands before the pending state renders.
  const saveGuard = useRef(createInFlightGuard()).current;
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || deleteMutation.isPending;
  const cannotSave = name.trim() === '' || stack == null;

  const handleError = (error: unknown) => {
    addLog('Failed to save fixed weights', 'ERROR', [String(error)]);
    Toast.show({
      type: 'error',
      text1: t('fixedWeights.saveFailed', {
        defaultValue: 'Failed to save the fixed weights',
      }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };

  const handleDeleteError = (error: unknown) => {
    addLog('Failed to delete fixed weights', 'ERROR', [String(error)]);
    Toast.show({
      type: 'error',
      text1: t('fixedWeights.deleteFailed', {
        defaultValue: 'Failed to delete the fixed weights',
      }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };

  const handleSave = async () => {
    if (cannotSave || isBusy || !saveGuard.tryEnter()) return;
    const data = { name: name.trim(), weight_stack: stack };
    try {
      if (item) {
        await updateMutation.mutateAsync({ id: item.id, data });
      } else {
        await createMutation.mutateAsync({ ...data, kind: 'fixed_weight' });
      }
    } catch (error) {
      handleError(error);
      return;
    } finally {
      saveGuard.leave();
    }
    if (mountedRef.current) onDone();
  };

  const handleDelete = () => {
    if (!item || isBusy) return;
    Alert.alert(
      t('fixedWeights.deleteTitle', {
        defaultValue: 'Delete these fixed weights?',
      }),
      t('fixedWeights.deleteDescription', {
        defaultValue:
          'Workout presets that use them stay as they are; their exercises just no longer have equipment picked.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            deleteMutation.mutate(item.id, {
              onSuccess: onDone,
              onError: handleDeleteError,
            }),
        },
      ]
    );
  };

  return (
    <ScrollView
      contentContainerStyle={{
        padding: 16,
        paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
        <Text className="text-sm font-medium text-text-secondary mb-2">
          {t('fixedWeights.name', { defaultValue: 'Name' })}
        </Text>
        <FormInput
          value={name}
          onChangeText={setName}
          maxLength={GYM_MACHINE_NAME_MAX}
          placeholder={t('fixedWeights.namePlaceholder', {
            defaultValue: 'e.g. Dumbbells rack 1',
          })}
          accessibilityLabel={t('fixedWeights.name', { defaultValue: 'Name' })}
        />
        <Text className="text-xs text-text-muted mt-2">
          {t('fixedWeights.description', {
            defaultValue:
              'Dumbbells, kettlebells and barbells whose weight never changes. Bars you load with plates belong under Plates & bars.',
          })}
        </Text>
      </View>

      <MachineWeightStackEditor
        fixedWeights
        draft={draft}
        onChange={setTypedDraft}
        stack={stack}
        issue={issue}
        rangeEnd={rangeEnd}
        rangeOverlap={rangeOverlap}
      />

      <Button
        variant="primary"
        onPress={() => void handleSave()}
        loading={isSaving}
        disabled={cannotSave || isBusy}
      >
        {t('common.save', { defaultValue: 'Save' })}
      </Button>
      {item && (
        <View className="mt-3">
          <Button
            variant="destructive"
            onPress={handleDelete}
            disabled={isBusy}
          >
            {t('common.delete', { defaultValue: 'Delete' })}
          </Button>
        </View>
      )}
    </ScrollView>
  );
};

const FixedWeightFormScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const itemId = route.params?.itemId;
  const { machines, isLoading, isError, refetch } = useGymMachines();
  const item = itemId
    ? (machines.find((m) => m.id === itemId && isFixedWeight(m)) ?? null)
    : null;

  const title = itemId
    ? t('fixedWeights.edit', { defaultValue: 'Edit fixed weights' })
    : t('fixedWeights.add', { defaultValue: 'Add fixed weights' });
  const header = useScreenHeader({
    title,
    nativeTitle: title,
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      {!itemId || item !== null ? (
        <FixedWeightForm
          key={item?.id ?? 'new-fixed-weight'}
          item={item}
          onDone={() => navigation.goBack()}
        />
      ) : isLoading ? (
        <StatusView loading />
      ) : (
        <StatusView
          icon="alert-circle"
          iconTone="danger"
          title={
            isError
              ? t('fixedWeights.loadFailed', {
                  defaultValue: 'Could not load your fixed weights.',
                })
              : t('fixedWeights.notFound', {
                  defaultValue: 'Fixed weights not found.',
                })
          }
          action={{
            label: t('common.retry', { defaultValue: 'Retry' }),
            onPress: () => void refetch(),
          }}
        />
      )}
    </View>
  );
};

export default FixedWeightFormScreen;
