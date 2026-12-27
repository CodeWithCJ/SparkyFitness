import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  GYM_MACHINE_BRAND_MAX,
  GYM_MACHINE_LABEL_MAX,
  GYM_MACHINE_NAME_MAX,
  GYM_MACHINE_NOTES_MAX,
  machineStackFromDraft,
  machineStackToDraft,
  type CreateGymMachineBody,
  type GymMachineResponse,
  type MachineStackDraft,
} from '@workspace/shared';

import FormInput from '../components/FormInput';
import GymPicker from '../components/GymPicker';
import { useGyms } from '../hooks/useGyms';
import FoodImagePicker from '../components/FoodImagePicker';
import MachineWeightStackEditor from '../components/MachineWeightStackEditor';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useGymMachineMutations,
  useGymMachines,
} from '../hooks/useGymMachines';
import { addLog } from '../services/LogService';
import { toSavedImages, type PickerImage } from '../utils/pickerImages';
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
  const {
    createMutation,
    updateMutation,
    deleteMutation,
    setImageMutation,
    removeImageMutation,
  } = useGymMachineMutations();

  // handleSave goes on after Back is pressed; it must not leave the screen a
  // second time (that would pop the Machines list too).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [name, setName] = useState(machine?.name ?? '');
  const [label, setLabel] = useState(machine?.label ?? '');
  const [brand, setBrand] = useState(machine?.brand ?? '');
  const [notes, setNotes] = useState(machine?.notes ?? '');
  const { gyms } = useGyms();
  // Undefined until touched: an untouched machine keeps what it has, and a
  // server without gyms is never sent the field.
  const [pickedGym, setPickedGym] = useState<string | null | undefined>();
  const gymId = pickedGym !== undefined ? pickedGym : (machine?.gym_id ?? null);
  // One photo per machine; a picked photo is uploaded when the form is saved.
  const [photos, setPhotos] = useState<PickerImage[]>(() =>
    toSavedImages(machine?.image_url ? [machine.image_url] : [])
  );
  // The weight stack (#3990), as typed; a new one starts in the lifter's
  // unit. Until the stack is edited, it follows the preference, which can
  // arrive after the form opened; once anything is typed or picked, the unit
  // stays as shown, so typed numbers never change meaning. A saved stack
  // keeps its own unit.
  const { preferences } = usePreferences();
  const preferredUnit: MachineStackDraft['unit'] =
    preferences?.default_weight_unit === 'lbs' ? 'lbs' : 'kg';
  const [typedStackDraft, setStackDraft] = useState<MachineStackDraft>(() =>
    machineStackToDraft(machine?.weight_stack, preferredUnit)
  );
  const [stackEdited, setStackEdited] = useState(machine?.weight_stack != null);
  const stackDraft = stackEdited
    ? typedStackDraft
    : { ...typedStackDraft, unit: preferredUnit };
  const handleStackChange = (next: MachineStackDraft) => {
    setStackEdited(true);
    setStackDraft(next);
  };
  const {
    stack,
    issue: stackIssue,
    rangeEnd: stackRangeEnd,
    rangeOverlap: stackRangeOverlap,
  } = machineStackFromDraft(stackDraft);

  const nameMissing = name.trim() === '';
  const isSaving =
    createMutation.isPending ||
    updateMutation.isPending ||
    setImageMutation.isPending ||
    removeImageMutation.isPending;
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

  // Applies the photo change after the machine itself is saved: a new photo
  // is uploaded, a removed one is deleted, an unchanged one is left alone.
  const applyPhoto = async (id: string) => {
    const photo = photos[0];
    if (photo?.kind === 'new') {
      await setImageMutation.mutateAsync({ id, uri: photo.uri });
    } else if (!photo && machine?.image_url) {
      await removeImageMutation.mutateAsync(id);
    }
  };

  const handleSave = async () => {
    if (nameMissing || stackIssue != null || isBusy) return;
    const data: CreateGymMachineBody = {
      name: name.trim(),
      label: optionalText(label),
      brand: optionalText(brand),
      notes: optionalText(notes),
      weight_stack: stack,
      ...(gyms.length > 0 ? { gym_id: gymId } : {}),
    };
    let savedId: string;
    try {
      const saved = machine
        ? await updateMutation.mutateAsync({ id: machine.id, data })
        : await createMutation.mutateAsync(data);
      savedId = saved.id;
    } catch (error) {
      handleError(error);
      return;
    }
    try {
      await applyPhoto(savedId);
    } catch (error) {
      // The machine is saved; only its photo failed. Leave the form rather
      // than keep it open, where saving again would add the machine twice.
      addLog('Failed to save gym machine photo', 'ERROR', [String(error)]);
      Toast.show({
        type: 'error',
        text1: t('machines.photoSaveFailed', {
          defaultValue: 'Could not save the photo',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
    if (mountedRef.current) onDone();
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
        {gyms.length > 0 && (
          <View className="mt-4">
            <FieldLabel title={t('machines.gym', { defaultValue: 'Gym' })} />
            <GymPicker gyms={gyms} gymId={gymId} onSelect={setPickedGym} />
          </View>
        )}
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
        <View className="mt-4">
          <FoodImagePicker
            items={photos}
            onItemsChange={setPhotos}
            label={t('machines.photo', { defaultValue: 'Photo' })}
            maxImages={1}
            disabled={isBusy}
          />
        </View>
      </View>

      <MachineWeightStackEditor
        draft={stackDraft}
        onChange={handleStackChange}
        stack={stack}
        issue={stackIssue}
        rangeEnd={stackRangeEnd}
        rangeOverlap={stackRangeOverlap}
      />

      <Button
        variant="primary"
        onPress={() => void handleSave()}
        loading={isSaving}
        disabled={nameMissing || stackIssue != null || isBusy}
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
