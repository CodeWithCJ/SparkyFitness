import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  GYM_MACHINE_BRAND_MAX,
  GYM_MACHINE_LABEL_MAX,
  GYM_MACHINE_NAME_MAX,
  GYM_MACHINE_NOTES_MAX,
  type CreateGymMachineBody,
  type GymMachineResponse,
} from '@workspace/shared';

import FormInput from '../components/FormInput';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useGymMachineMutations,
  useGymMachines,
} from '../hooks/useGymMachines';
import { addLog } from '../services/LogService';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'MachineForm'>;

const FieldLabel: React.FC<{ title: string }> = ({ title }) => (
  <Text className="text-base font-semibold text-text-primary mb-2">
    {title}
  </Text>
);

const optionalText = (value: string) => value.trim() || null;

const MachineForm: React.FC<{
  machine: GymMachineResponse | null;
  onDone: () => void;
}> = ({ machine, onDone }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { createMutation, updateMutation, deleteMutation } =
    useGymMachineMutations();

  const [name, setName] = useState(machine?.name ?? '');
  const [label, setLabel] = useState(machine?.label ?? '');
  const [brand, setBrand] = useState(machine?.brand ?? '');
  const [notes, setNotes] = useState(machine?.notes ?? '');

  const nameMissing = name.trim() === '';
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || deleteMutation.isPending;

  const handleError = (error: unknown) => {
    addLog('Failed to save gym machine', 'ERROR', [String(error)]);
    Toast.show({
      type: 'error',
      text1: t('machines.saveFailed', {
        defaultValue: 'Failed to save machine',
      }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };

  const handleSave = () => {
    if (nameMissing || isBusy) return;
    const data: CreateGymMachineBody = {
      name: name.trim(),
      label: optionalText(label),
      brand: optionalText(brand),
      notes: optionalText(notes),
    };
    if (machine) {
      updateMutation.mutate(
        { id: machine.id, data },
        { onSuccess: onDone, onError: handleError }
      );
    } else {
      createMutation.mutate(data, { onSuccess: onDone, onError: handleError });
    }
  };

  const handleDelete = () => {
    if (!machine || isBusy) return;
    Alert.alert(
      t('machines.deleteTitle', { defaultValue: 'Delete this machine?' }),
      t('machines.deleteDescription', {
        defaultValue:
          'Workout presets that use this machine stay as they are; their exercises are just no longer linked to a machine.',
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
            deleteMutation.mutate(machine.id, {
              onSuccess: onDone,
              onError: handleError,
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
        <FieldLabel title={t('machines.name', { defaultValue: 'Name' })} />
        <FormInput
          value={name}
          onChangeText={setName}
          maxLength={GYM_MACHINE_NAME_MAX}
          returnKeyType="next"
          placeholder={t('machines.namePlaceholder', {
            defaultValue: 'e.g. Chest press',
          })}
          accessibilityLabel={t('machines.name', { defaultValue: 'Name' })}
        />
        {nameMissing && (
          <Text className="text-sm text-icon-danger mt-1">
            {t('machines.nameRequired', { defaultValue: 'Enter a name.' })}
          </Text>
        )}
        <View className="mt-4">
          <FieldLabel title={t('machines.label', { defaultValue: 'Number' })} />
          <FormInput
            value={label}
            onChangeText={setLabel}
            maxLength={GYM_MACHINE_LABEL_MAX}
            autoCapitalize="characters"
            placeholder={t('machines.labelPlaceholder', {
              defaultValue: 'e.g. R04',
            })}
            accessibilityLabel={t('machines.label', { defaultValue: 'Number' })}
          />
        </View>
        <View className="mt-4">
          <FieldLabel title={t('machines.brand', { defaultValue: 'Brand' })} />
          <FormInput
            value={brand}
            onChangeText={setBrand}
            maxLength={GYM_MACHINE_BRAND_MAX}
            accessibilityLabel={t('machines.brand', { defaultValue: 'Brand' })}
          />
        </View>
        <View className="mt-4">
          <FieldLabel
            title={t('machines.notes', { defaultValue: 'Settings & notes' })}
          />
          <FormInput
            value={notes}
            onChangeText={setNotes}
            maxLength={GYM_MACHINE_NOTES_MAX}
            multiline
            textAlignVertical="top"
            style={{ minHeight: 96 }}
            placeholder={t('machines.notesPlaceholder', {
              defaultValue: 'e.g. Seat 4, back pad 2, low grip',
            })}
            accessibilityLabel={t('machines.notes', {
              defaultValue: 'Settings & notes',
            })}
          />
        </View>
      </View>

      <Button
        variant="primary"
        onPress={handleSave}
        loading={isSaving}
        disabled={nameMissing || isBusy}
      >
        {t('common.save', { defaultValue: 'Save' })}
      </Button>

      {machine && (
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

const MachineFormScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const machineId = route.params?.machineId;
  const { machines, isLoading, isError, refetch } = useGymMachines();
  const machine = machineId
    ? (machines.find((m) => m.id === machineId) ?? null)
    : null;

  const title = machineId
    ? t('machines.editMachine', { defaultValue: 'Edit machine' })
    : t('machines.addMachine', { defaultValue: 'Add machine' });
  const header = useScreenHeader({
    title,
    nativeTitle: title,
    left: { kind: 'back' },
  });

  // Mount the form once the machine is known, so its fields start from the
  // saved values; keep it mounted when a later background refetch fails, so
  // typed changes are not lost.
  const ready = !machineId || machine !== null;

  return (
    <View className="flex-1 bg-background">
      {header}
      {ready ? (
        <MachineForm
          key={machine?.id ?? 'new-machine'}
          machine={machine}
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
              ? t('machines.loadFailed', {
                  defaultValue: 'Could not load your machines.',
                })
              : t('machines.notFound', { defaultValue: 'Machine not found.' })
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

export default MachineFormScreen;
