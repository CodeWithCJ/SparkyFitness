import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { usePregnancyMutations } from '../hooks/usePregnancy';
import { useCycleSettings } from '../hooks/useCycleSettings';
import { serverOnScreen } from '../hooks/serverOnScreen';
import { accountGeneration } from '../offline/accountGeneration';
import Button from '../components/ui/Button';
import StepperInput, { useStepperDraft } from '../components/StepperInput';
import SettingsRow from '../components/SettingsRow';
import PregnancyDueDateForm, {
  usePregnancyDueDateForm,
} from '../components/wellness/pregnancy/PregnancyDueDateForm';
import { PREGNANCY_SETTING_LIMITS } from '../utils/cycleDisplayUtils';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'PregnancySetup'>;

const PregnancySetupScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const existing = route.params?.pregnancy;
  const isEdit = !!existing?.id;

  const form = usePregnancyDueDateForm(existing, route.params?.prefill);
  const { updateSettingsAsync, isUpdating: isSavingSettings } =
    useCycleSettings();
  const queryClient = useQueryClient();
  // Set once the pregnancy is saved, so a retry updates it instead.
  // It belongs to the account signed in then, which can change before a retry.
  const createdRef = useRef<{ id: string; account: number } | null>(null);
  const [fetusCount, setFetusCount] = useState(existing?.fetus_count ?? 1);

  const fetusCountProps = useStepperDraft({
    value: fetusCount,
    ...PREGNANCY_SETTING_LIMITS.fetusCount,
    onCommit: setFetusCount,
  });

  const { createPregnancyAsync, isCreating, updatePregnancyAsync, isUpdating } =
    usePregnancyMutations();
  const isSaving = isCreating || isUpdating || isSavingSettings;

  const handleSave = async () => {
    const error = form.validate();
    if (error) {
      Toast.show({
        type: 'error',
        text1: t('pregnancySetup.checkDates', {
          defaultValue: 'Check the dates',
        }),
        text2: error,
      });
      return;
    }
    const body = {
      ...form.dates,
      fetus_count: fetusCount,
      status: 'active' as const,
    };
    try {
      if (isEdit && existing?.id) {
        await updatePregnancyAsync({ id: existing.id, body });
        Toast.show({
          type: 'success',
          text1: t('pregnancySetup.updated', {
            defaultValue: 'Pregnancy updated',
          }),
        });
      } else {
        // Both writes go to the account on screen now, whatever it is later.
        const serverConfig = serverOnScreen(queryClient);
        const target = { serverConfig: serverConfig ?? undefined };
        // Nothing more is written or reported once another account signs in.
        const stopForAccountChange = (account: number) => {
          if (account === accountGeneration()) return false;
          Toast.show({
            type: 'error',
            text1: t('pregnancySetup.accountChanged', {
              defaultValue: 'The signed-in account changed',
            }),
          });
          navigation.goBack();
          return true;
        };
        const created = createdRef.current;
        // The account this setup belongs to, checked after every write.
        const account = created?.account ?? accountGeneration();
        if (created) {
          if (stopForAccountChange(account)) return;
          await updatePregnancyAsync({ id: created.id, body, ...target });
          if (stopForAccountChange(account)) return;
        } else {
          const saved = await createPregnancyAsync({ body, ...target });
          createdRef.current = saved.id ? { id: saved.id, account } : null;
          if (stopForAccountChange(account)) return;
        }
        if (route.params?.fromPositiveTest) {
          await updateSettingsAsync({ mode: 'pregnant' }, serverConfig);
          if (stopForAccountChange(account)) return;
        }
        Toast.show({
          type: 'success',
          text1: t('pregnancySetup.created', {
            defaultValue: 'Pregnancy set up',
          }),
        });
      }
      navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('pregnancySetup.saveFailed', {
          defaultValue: 'Could not save pregnancy',
        }),
      });
    }
  };

  const header = useScreenHeader({
    topInset: 'android-only',
    title: isEdit
      ? t('pregnancySetup.editTitle', { defaultValue: 'Edit Pregnancy' })
      : t('pregnancySetup.title', { defaultValue: 'Pregnancy Setup' }),
    left: { kind: 'back' },
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 96,
        }}
      >
        <Text className="text-text-secondary text-sm mb-4">
          {t('pregnancySetup.description', {
            defaultValue:
              'Tell us how to estimate your due date. You can change this later.',
          })}
        </Text>

        <PregnancyDueDateForm form={form}>
          <SettingsRow
            title={t('pregnancySetup.numberOfBabies', {
              defaultValue: 'Number of babies',
            })}
            rightAccessory={
              <StepperInput
                {...fetusCountProps}
                keyboardType="number-pad"
                compact
              />
            }
          />
        </PregnancyDueDateForm>
      </ScrollView>

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: 16,
          paddingBottom: Math.max(insets.bottom, 16),
        }}
      >
        <Button variant="primary" disabled={isSaving} onPress={handleSave}>
          {isSaving
            ? t('common.saving', { defaultValue: 'Saving…' })
            : t('common.save', { defaultValue: 'Save' })}
        </Button>
      </View>
    </View>
  );
};

export default PregnancySetupScreen;
