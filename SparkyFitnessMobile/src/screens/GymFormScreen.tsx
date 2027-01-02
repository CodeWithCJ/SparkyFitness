import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  GYM_EQUIPMENT,
  GYM_FEATURES,
  GYM_MAX_DUMBBELL_KG,
  GYM_NAME_MAX,
  GYM_STARTING_SETS,
  gymStartingSet,
  type GymEquipment,
  type GymFeature,
  type GymResponse,
  type GymStartingSet,
} from '@workspace/shared';

import FormInput from '../components/FormInput';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { useGymMutations, useGyms } from '../hooks/useGyms';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { addLog } from '../services/LogService';
import { formatLocalizedNumber } from '../localization/i18n';
import { parseDecimalInput } from '../utils/numericInput';
import { weightFromKg, weightToKg } from '../utils/unitConversions';
import {
  gymEquipmentLabel,
  gymFeatureLabel,
  gymStartingSetLabel,
} from '../utils/gyms';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'GymForm'>;

const FieldLabel: React.FC<{ title: string }> = ({ title }) => (
  <Text className="text-base font-semibold text-text-primary mb-2">
    {title}
  </Text>
);

const ToggleRow: React.FC<{
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}> = ({ label, value, onValueChange }) => (
  <View className="flex-row items-center justify-between py-1.5">
    <Text className="text-base text-text-primary flex-1 pr-3">{label}</Text>
    <Switch
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={label}
    />
  </View>
);

const toggled = <T,>(list: T[], item: T, on: boolean): T[] =>
  on ? [...list, item] : list.filter((entry) => entry !== item);

const GymForm: React.FC<{ gym: GymResponse | null; onDone: () => void }> = ({
  gym,
  onDone,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  const { createMutation, updateMutation, deleteMutation } = useGymMutations();
  const { preferences } = usePreferences();
  const unit = preferences?.default_weight_unit === 'lbs' ? 'lbs' : 'kg';

  const [name, setName] = useState(gym?.name ?? '');
  const [startingSet, setStartingSet] = useState<GymStartingSet>('bodyweight');
  const [equipment, setEquipment] = useState<GymEquipment[]>(() =>
    GYM_EQUIPMENT.filter((item) => gym?.equipment.includes(item))
  );
  const [features, setFeatures] = useState<GymFeature[]>(() =>
    GYM_FEATURES.filter((item) => gym?.features.includes(item))
  );
  const [isDefault, setIsDefault] = useState(gym?.is_default ?? false);
  // Null until typed, so an unchanged limit is saved exactly as it was.
  const [typedLimit, setTypedLimit] = useState<string | null>(null);
  // The unit the limit was typed in: preferences can load after the typing.
  const [typedUnit, setTypedUnit] = useState<'kg' | 'lbs'>(unit);
  const savedLimit =
    gym?.max_dumbbell_kg == null
      ? ''
      : formatLocalizedNumber(
          Math.round(weightFromKg(gym.max_dumbbell_kg, unit) * 10) / 10,
          {
            useGrouping: false,
            maximumFractionDigits: 1,
            // Latin digits, so the text can be edited and parsed again.
            numberingSystem: 'latn',
          }
        );
  const limitText = typedLimit ?? savedLimit;
  // Stops a second press that lands before the first save has shown as busy.
  const saveStarted = useRef(false);

  const typedKg =
    typedLimit == null || typedLimit.trim() === ''
      ? null
      : weightToKg(parseDecimalInput(typedLimit), typedUnit);
  const limitInvalid =
    typedKg != null && !(typedKg > 0 && typedKg <= GYM_MAX_DUMBBELL_KG);
  const nameMissing = name.trim() === '';
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || deleteMutation.isPending;

  const handleStartingSet = (set: GymStartingSet) => {
    setStartingSet(set);
    const start = gymStartingSet(set);
    setEquipment(start.equipment);
    setFeatures(start.features);
  };

  const showError = (message: string) => (error: unknown) => {
    addLog(message, 'ERROR', [String(error)]);
    Toast.show({
      type: 'error',
      text1:
        message === 'Failed to delete gym'
          ? t('gyms.failedToDelete', { defaultValue: 'Failed to delete gym.' })
          : t('gyms.failedToSave', { defaultValue: 'Failed to save gym.' }),
      text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
    });
  };

  const handleSave = () => {
    if (nameMissing || limitInvalid || isBusy || saveStarted.current) return;
    saveStarted.current = true;
    const data = {
      name: name.trim(),
      equipment,
      features,
      ...(typedLimit != null ? { max_dumbbell_kg: typedKg } : {}),
    };
    const options = {
      onSuccess: onDone,
      onError: showError('Failed to save gym'),
      // A failed save stays retryable.
      onSettled: () => {
        saveStarted.current = false;
      },
    };
    if (gym) {
      updateMutation.mutate(
        {
          id: gym.id,
          data: {
            ...data,
            ...(isDefault && !gym.is_default
              ? { is_default: true as const }
              : {}),
          },
        },
        options
      );
    } else {
      createMutation.mutate(
        { ...data, ...(isDefault ? { is_default: true } : {}) },
        options
      );
    }
  };

  const handleDelete = () => {
    if (!gym || isBusy) return;
    Alert.alert(
      t('gyms.deleteTitle', { defaultValue: 'Delete this gym?' }),
      t('gyms.deleteDescription', {
        defaultValue:
          'Past workouts and machines are kept; they will no longer be linked to this gym.',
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
            deleteMutation.mutate(gym.id, {
              onSuccess: onDone,
              onError: showError('Failed to delete gym'),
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
        <FieldLabel title={t('gyms.name', { defaultValue: 'Name' })} />
        <FormInput
          value={name}
          onChangeText={setName}
          maxLength={GYM_NAME_MAX}
          placeholder={t('gyms.namePlaceholder', {
            defaultValue: 'e.g. Home',
          })}
          accessibilityLabel={t('gyms.name', { defaultValue: 'Name' })}
        />
        {!gym && (
          <View className="mt-4">
            <FieldLabel
              title={t('gyms.startWith', { defaultValue: 'Start with' })}
            />
            <View className="flex-row flex-wrap gap-2">
              {GYM_STARTING_SETS.map((set) => {
                const selected = set === startingSet;
                return (
                  <TouchableOpacity
                    key={set}
                    onPress={() => handleStartingSet(set)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={`rounded-full px-4 py-2 ${selected ? 'bg-accent-fill' : 'bg-raised'}`}
                  >
                    <Text
                      className={`text-sm font-semibold ${selected ? 'text-white' : 'text-text-primary'}`}
                    >
                      {gymStartingSetLabel(t, set)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
      </View>

      <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
        <FieldLabel
          title={t('gyms.equipment', { defaultValue: 'Equipment' })}
        />
        <Text className="text-sm text-text-secondary mb-1">
          {t('gyms.bodyweightAlways', {
            defaultValue: 'Bodyweight is always available.',
          })}
        </Text>
        {GYM_EQUIPMENT.map((item) => (
          <ToggleRow
            key={item}
            label={gymEquipmentLabel(t, item)}
            value={equipment.includes(item)}
            onValueChange={(on) =>
              setEquipment((list) => toggled(list, item, on))
            }
          />
        ))}
        <View className="mt-3">
          <FieldLabel title={t('gyms.alsoHas', { defaultValue: 'Also has' })} />
          {GYM_FEATURES.map((item) => (
            <ToggleRow
              key={item}
              label={gymFeatureLabel(t, item)}
              value={features.includes(item)}
              onValueChange={(on) =>
                setFeatures((list) => toggled(list, item, on))
              }
            />
          ))}
        </View>
      </View>

      <View className="bg-surface rounded-xl p-4 mb-4 shadow-sm">
        <FieldLabel
          title={t('gyms.heaviestDumbbell', {
            defaultValue: 'Heaviest dumbbell ({{unit}})',
            unit:
              unit === 'kg'
                ? t('plates.unitKg', { defaultValue: 'kg' })
                : t('plates.unitLb', { defaultValue: 'lb' }),
          })}
        />
        <FormInput
          value={limitText}
          onChangeText={(text) => {
            setTypedLimit(text);
            setTypedUnit(unit);
          }}
          keyboardType="decimal-pad"
          placeholder={t('gyms.optional', { defaultValue: 'Optional' })}
          accessibilityLabel={t('gyms.heaviestDumbbell', {
            defaultValue: 'Heaviest dumbbell ({{unit}})',
            unit:
              unit === 'kg'
                ? t('plates.unitKg', { defaultValue: 'kg' })
                : t('plates.unitLb', { defaultValue: 'lb' }),
          })}
        />
        <View className="mt-3">
          <ToggleRow
            label={t('gyms.useAsDefault', { defaultValue: 'Default gym' })}
            value={isDefault}
            // The default is moved by choosing another gym, not switched off.
            onValueChange={(on) => setIsDefault(on || gym?.is_default === true)}
          />
        </View>
      </View>

      <Button
        variant="primary"
        onPress={handleSave}
        loading={isSaving}
        disabled={nameMissing || limitInvalid || isBusy}
      >
        {t('common.save', { defaultValue: 'Save' })}
      </Button>

      {gym && (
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

const GymFormScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const gymId = route.params?.gymId;
  const { gyms, isLoading, refetch } = useGyms();
  const gym = gymId ? (gyms.find((item) => item.id === gymId) ?? null) : null;

  const title = gymId
    ? t('gyms.editGym', { defaultValue: 'Edit gym' })
    : t('gyms.addGym', { defaultValue: 'Add gym' });
  const header = useScreenHeader({
    title,
    nativeTitle: title,
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      {!gymId || gym ? (
        <GymForm
          key={gym?.id ?? 'new-gym'}
          gym={gym}
          onDone={() => navigation.goBack()}
        />
      ) : isLoading ? (
        <StatusView loading />
      ) : (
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
      )}
    </View>
  );
};

export default GymFormScreen;
