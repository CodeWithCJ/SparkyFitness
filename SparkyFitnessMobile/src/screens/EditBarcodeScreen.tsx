import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, View } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { normalizeBarcodeValue, parseBarcode } from '@workspace/shared';
import { useCSSVariable } from 'uniwind';
import FormInput from '../components/FormInput';
import Button from '../components/ui/Button';
import { addLog } from '../services/LogService';
import { updateFood } from '../services/api/foodsApi';
import { lookupBarcodeV2 } from '../services/api/externalFoodSearchApi';
import { foodsQueryKey } from '../hooks/queryKeys';
import type { RootStackScreenProps } from '../types/navigation';
import { useScreenHeader, SAVE_LABEL } from '../hooks/useScreenHeader';

type EditBarcodeScreenProps = RootStackScreenProps<'EditBarcode'>;

const EditBarcodeScreen: React.FC<EditBarcodeScreenProps> = ({
  navigation,
  route,
}) => {
  const {
    foodId,
    foodName,
    currentBarcode,
    returnKey,
    pendingScannedBarcode,
    scannedBarcodeNonce,
  } = route.params;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const textSecondary = useCSSVariable('--color-text-secondary') as string;

  const [value, setValue] = useState(currentBarcode ?? '');

  // Apply a barcode handed back from the FoodScan capture-barcode flow.
  useEffect(() => {
    if (scannedBarcodeNonce == null || pendingScannedBarcode == null) return;
    // Consume a one-shot navigation param: guarded by the nonce and paired with
    // clearing the param via setParams, so it can't move to a render-time derive.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValue(pendingScannedBarcode);
    navigation.setParams({
      pendingScannedBarcode: undefined,
      scannedBarcodeNonce: undefined,
    });
  }, [scannedBarcodeNonce, pendingScannedBarcode, navigation]);

  const invalidateCaches = () => {
    queryClient.invalidateQueries({
      queryKey: foodsQueryKey,
      refetchType: 'all',
    });
    queryClient.invalidateQueries({
      queryKey: ['foodsLibrary'],
      refetchType: 'all',
    });
    queryClient.invalidateQueries({
      queryKey: ['foodSearch'],
      refetchType: 'all',
    });
  };

  const mutation = useMutation({
    mutationFn: (barcode: string | null) => updateFood(foodId, { barcode }),
  });

  const dispatchUpdate = (barcode: string | null) => {
    navigation.dispatch({
      ...CommonActions.setParams({ updatedBarcode: barcode }),
      source: returnKey,
    });
  };

  const trimmed = value.trim();
  const isUnchanged = (() => {
    if (trimmed === '' && currentBarcode == null) return true;
    if (trimmed === '' || currentBarcode == null) return false;
    // The server stores the normalised form (12-digit UPC-A padded, letters
    // uppercased), so compare against that to skip a save that changes nothing.
    return (
      normalizeBarcodeValue(trimmed) === normalizeBarcodeValue(currentBarcode)
    );
  })();
  const isValidFormat = trimmed === '' || parseBarcode(trimmed) !== null;
  const saveDisabled =
    mutation.isPending || trimmed === '' || isUnchanged || !isValidFormat;

  const handleSave = async () => {
    const barcode = trimmed;
    if (!parseBarcode(barcode)) {
      Toast.show({
        type: 'error',
        text1: t('editBarcode.errors.invalid', {
          defaultValue: 'Invalid barcode',
        }),
        text2: t('editBarcode.errors.formatInvalid', {
          defaultValue: 'Use 8 to 14 digits, or 4 to 48 letters and digits.',
        }),
      });
      return;
    }
    if (isUnchanged) {
      navigation.goBack();
      return;
    }

    // Conflict pre-check — fail open if lookup itself errors.
    try {
      const lookup = await lookupBarcodeV2(barcode);
      if (
        lookup.source === 'local' &&
        lookup.food?.id &&
        lookup.food.id !== foodId
      ) {
        const otherName = lookup.food.name || 'another food';
        const proceed = await new Promise<boolean>((resolve) => {
          Alert.alert(
            t('editBarcode.confirm.inUseTitle', {
              defaultValue: 'Barcode already in use',
            }),
            t('editBarcode.confirm.inUseMessage', {
              defaultValue:
                'This barcode is already attached to \"{{otherName}}\". Attach it to \"{{foodName}}\" anyway?',
              otherName,
              foodName,
            }),
            [
              {
                text: t('common.cancel', { defaultValue: 'Cancel' }),
                style: 'cancel',
                onPress: () => resolve(false),
              },
              {
                text: t('editBarcode.actions.attach', {
                  defaultValue: 'Attach',
                }),
                style: 'default',
                onPress: () => resolve(true),
              },
            ],
            { cancelable: true, onDismiss: () => resolve(false) }
          );
        });
        if (!proceed) return;
      }
    } catch (error) {
      addLog(
        '[EditBarcode] Pre-check lookup failed; proceeding anyway',
        'WARNING',
        [
          `foodId: ${foodId}`,
          `barcode: ${barcode}`,
          `error: ${error instanceof Error ? error.message : String(error)}`,
        ]
      );
    }

    try {
      const updated = await mutation.mutateAsync(barcode);
      const stored = updated?.barcode ?? null;
      dispatchUpdate(stored);
      invalidateCaches();
      Toast.show({
        type: 'success',
        text1: t('editBarcode.success.saved', {
          defaultValue: 'Barcode saved',
        }),
      });
      navigation.goBack();
    } catch (error) {
      addLog('[EditBarcode] Failed to save barcode', 'ERROR', [
        `foodId: ${foodId}`,
        `error: ${error instanceof Error ? error.message : String(error)}`,
      ]);
      Toast.show({
        type: 'error',
        text1: t('editBarcode.errors.saveFailed', {
          defaultValue: 'Could not save barcode',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  };

  const handleRemove = () => {
    Alert.alert(
      t('editBarcode.confirm.removeTitle', { defaultValue: 'Remove barcode' }),
      t('editBarcode.confirm.removeMessage', {
        defaultValue: 'Remove the barcode from \"{{foodName}}\"?',
        foodName,
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('editBarcode.actions.remove', { defaultValue: 'Remove' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await mutation.mutateAsync(null);
              dispatchUpdate(null);
              invalidateCaches();
              Toast.show({
                type: 'success',
                text1: t('editBarcode.success.removed', {
                  defaultValue: 'Barcode removed',
                }),
              });
              navigation.goBack();
            } catch (error) {
              addLog('[EditBarcode] Failed to remove barcode', 'ERROR', [
                `foodId: ${foodId}`,
                `error: ${error instanceof Error ? error.message : String(error)}`,
              ]);
              Toast.show({
                type: 'error',
                text1: t('editBarcode.errors.removeFailed', {
                  defaultValue: 'Could not remove barcode',
                }),
                text2: t('common.tryAgain', {
                  defaultValue: 'Please try again.',
                }),
              });
            }
          },
        },
      ]
    );
  };

  // Diary/Food drill-in, so the left slot stays a back chevron (not a modal X).
  const header = useScreenHeader({
    title: t('editBarcode.title', { defaultValue: 'Barcode' }),
    left: { kind: 'back' },
    right: {
      kind: 'primary',
      label: SAVE_LABEL,
      disabled: saveDisabled,
      onPress: () => void handleSave(),
      accessibilityLabel: t('editBarcode.accessibility.save', {
        defaultValue: 'Save barcode',
      }),
      identifier: 'edit-barcode-save',
    },
  });

  return (
    <View className="flex-1 bg-background">
      {header}

      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-2">
          <Text className="text-sm text-text-secondary">
            {t('editBarcode.labels.forFood', {
              defaultValue: 'For {{foodName}}',
              foodName,
            })}
          </Text>
          <FormInput
            placeholder="012345678905"
            autoCapitalize="characters"
            value={value}
            onChangeText={setValue}
            maxLength={48}
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (!saveDisabled) void handleSave();
            }}
          />
          {!isValidFormat ? (
            <Text className="text-sm" style={{ color: '#dc2626' }}>
              {t('editBarcode.errors.formatInvalid', {
                defaultValue:
                  'Use 8 to 14 digits, or 4 to 48 letters and digits.',
              })}
            </Text>
          ) : (
            <Text className="text-xs" style={{ color: textSecondary }}>
              {t('editBarcode.help.standardFormatLabels', {
                defaultValue:
                  'Product barcodes are 8 to 14 digits; store labels such as Amazon codes can also have letters.',
              })}
            </Text>
          )}
        </View>

        <Button
          variant="ghost"
          onPress={() =>
            navigation.navigate('FoodScan', {
              mode: 'capture-barcode',
              returnKey: route.key,
            })
          }
        >
          {t('editBarcode.actions.scanWithCamera', {
            defaultValue: 'Scan with camera',
          })}
        </Button>

        {currentBarcode != null ? (
          <Button
            variant="destructive"
            onPress={handleRemove}
            disabled={mutation.isPending}
          >
            {t('editBarcode.actions.removeBarcode', {
              defaultValue: 'Remove barcode',
            })}
          </Button>
        ) : null}
      </ScrollView>
    </View>
  );
};

export default EditBarcodeScreen;
