import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  buildStockUpdate,
  getStockStatus,
  isStockCountedByDoseAmount,
  parseStockNumber,
  STOP_STOCK_TRACKING,
  stockDraftFrom,
  type MedicationDetail,
  type StockDraft,
  type StockFields,
  type UpdateMedicationStockInput,
} from '@workspace/shared';

import FormInput from '../FormInput';
import Button from '../ui/Button';
import StockBadge from './StockBadge';
import { useUpdateMedicationStock } from '../../hooks/useMedications';
import { useDeviceTimezone, useToday } from '../../hooks/useDeviceClock';
import { formatLocalizedNumber } from '../../localization';
import { addLog } from '../../services/LogService';

/** What is on hand, with refill and editing in place. */
const StockCard: React.FC<{ medication: MedicationDetail }> = ({
  medication,
}) => {
  const { t } = useTranslation();
  const today = useToday();
  const timezone = useDeviceTimezone();
  const save = useUpdateMedicationStock();
  const [draft, setDraft] = useState<StockDraft | null>(null);
  const [refill, setRefill] = useState<string | null>(null);

  const status = getStockStatus(medication, today, timezone);
  const counted = isStockCountedByDoseAmount(medication);
  const unit = medication.is_supplement
    ? t('medications.stock.servings', { defaultValue: 'servings' })
    : counted && medication.dose_unit
      ? medication.dose_unit
      : t('medications.stock.units', { defaultValue: 'units' });

  const update = draft ? buildStockUpdate(medication, draft) : null;
  const added = refill === null ? null : parseStockNumber(refill);

  const submit = (body: UpdateMedicationStockInput) =>
    save.mutate(
      { id: medication.id, body },
      {
        onSuccess: () => {
          setDraft(null);
          setRefill(null);
        },
        onError: (error) => {
          addLog(`Failed to update stock: ${error.message}`, 'ERROR');
          Toast.show({
            type: 'error',
            text1: t('medications.stock.saveFailed', {
              defaultValue: 'Failed to update stock',
            }),
          });
        },
      }
    );

  const field = (key: keyof StockFields, label: string) => (
    <View className="gap-1.5 mb-3">
      <Text className="text-text-secondary text-sm font-medium">{label}</Text>
      <FormInput
        value={draft?.[key] ?? ''}
        onChangeText={(value) => setDraft((d) => d && { ...d, [key]: value })}
        keyboardType="decimal-pad"
        accessibilityLabel={label}
      />
    </View>
  );

  return (
    <View className="bg-surface rounded-xl p-4 mb-3 shadow-sm">
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-sm font-semibold text-text-secondary">
          {t('medications.stock.title', { defaultValue: 'Stock' })}
        </Text>
        {status && <StockBadge level={status.level} />}
      </View>

      {draft ? (
        <>
          {field(
            'quantity',
            t('medications.stock.onHand', {
              defaultValue: 'On hand ({{unit}})',
              unit,
            })
          )}
          {!counted &&
            field(
              'unitsPerDose',
              t('medications.stock.unitsPerDose', {
                defaultValue: 'Used per dose',
              })
            )}
          {field(
            'lowThreshold',
            t('medications.stock.lowThreshold', {
              defaultValue: 'Low at or below ({{unit}})',
              unit,
            })
          )}
          {field(
            'lowDays',
            t('medications.stock.lowDays', {
              defaultValue: 'Low when days left reach',
            })
          )}
          <Button
            variant="primary"
            disabled={!update}
            loading={save.isPending}
            onPress={() => update && submit(update)}
          >
            {t('common.save', { defaultValue: 'Save' })}
          </Button>
          <Button variant="ghost" onPress={() => setDraft(null)}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          {status && (
            <Button
              variant="ghost"
              disabled={save.isPending}
              onPress={() => submit(STOP_STOCK_TRACKING)}
            >
              {t('medications.stock.stop', { defaultValue: 'Stop tracking' })}
            </Button>
          )}
        </>
      ) : (
        <>
          {status ? (
            <View className="mb-3">
              <Text className="text-2xl font-bold text-text-primary">
                {formatLocalizedNumber(status.remaining)} {unit}
              </Text>
              {status.daysLeft !== null && (
                <Text className="text-sm text-text-muted mt-0.5">
                  {t('medications.stock.daysLeft', {
                    defaultValue: 'About {{count}} days left',
                    defaultValue_one: 'About {{count}} day left',
                    count: status.daysLeft,
                  })}
                </Text>
              )}
            </View>
          ) : (
            <Text className="text-sm text-text-muted mb-3">
              {t('medications.stock.notTracked', {
                defaultValue:
                  'Count what you have and Sparky subtracts each dose you log as taken.',
              })}
            </Text>
          )}

          {refill !== null && (
            <View className="gap-1.5 mb-3">
              <Text className="text-text-secondary text-sm font-medium">
                {t('medications.stock.added', {
                  defaultValue: 'Amount added ({{unit}})',
                  unit,
                })}
              </Text>
              <FormInput
                value={refill}
                onChangeText={setRefill}
                keyboardType="decimal-pad"
                autoFocus
              />
              <Button
                variant="primary"
                disabled={!added}
                loading={save.isPending}
                onPress={() => added && submit({ add: added })}
              >
                {t('common.save', { defaultValue: 'Save' })}
              </Button>
            </View>
          )}

          <View className="flex-row gap-2">
            {status && (
              <Button
                variant="secondary"
                className="flex-1"
                onPress={() => setRefill(refill === null ? '' : null)}
              >
                {t('medications.stock.refill', { defaultValue: 'Refill' })}
              </Button>
            )}
            <Button
              variant="secondary"
              className="flex-1"
              onPress={() => {
                setRefill(null);
                setDraft(stockDraftFrom(medication));
              }}
            >
              {status
                ? t('medications.stock.edit', { defaultValue: 'Edit stock' })
                : t('medications.stock.track', {
                    defaultValue: 'Track stock',
                  })}
            </Button>
          </View>
        </>
      )}
    </View>
  );
};

export default StockCard;
