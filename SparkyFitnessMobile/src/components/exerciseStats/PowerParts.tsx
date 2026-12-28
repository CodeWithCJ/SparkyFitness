import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { formatLocalizedNumber } from '../../localization';
import {
  useSavePowerThreshold,
  type PowerThresholdField,
} from '../../hooks/useSavePowerThreshold';
import Button from '../ui/Button';
import FormInput from '../FormInput';

/** The pieces the running and cycling power cards share. */

export const PowerStat: React.FC<{
  label: string;
  value: string;
  testID: string;
}> = ({ label, value, testID }) => (
  <View className="w-1/2 py-1.5" testID={testID}>
    <Text className="text-text-secondary text-xs">{label}</Text>
    <Text className="text-text-primary text-base font-semibold">{value}</Text>
  </View>
);

interface ZoneListProps {
  seconds: readonly number[];
  /** Lowest watts of each zone, lined up with `seconds`. */
  floors: readonly number[];
  colors: readonly string[];
}

export const PowerZoneList: React.FC<ZoneListProps> = ({
  seconds,
  floors,
  colors,
}) => {
  const { t } = useTranslation();
  const total = seconds.reduce((sum, s) => sum + s, 0);
  return (
    <>
      {seconds.map((value, index) => {
        const minutes = Math.round(value / 60);
        return (
          <View key={index} className="mb-2.5">
            <View className="flex-row justify-between mb-1">
              <Text className="text-text-primary text-sm">
                {t('exerciseStatistics.cardio.zone', {
                  defaultValue: 'Zone {{zone}}',
                  zone: index + 1,
                })}
                <Text className="text-text-muted text-xs">
                  {'  '}
                  {t('exerciseStatistics.runPower.zoneFrom', {
                    value: formatLocalizedNumber(floors[index] ?? 0),
                    defaultValue: 'from {{value}} W',
                  })}
                </Text>
              </Text>
              <Text className="text-text-secondary text-sm">
                {value > 0 && value < 60
                  ? t('exerciseStatistics.cardio.underOneMinute', {
                      defaultValue: '<1 min',
                    })
                  : t('exerciseStatistics.cardio.minutes', {
                      count: minutes,
                      formattedCount: formatLocalizedNumber(minutes),
                      defaultValue: '{{formattedCount}} min',
                      defaultValue_one: '{{formattedCount}} min',
                      defaultValue_other: '{{formattedCount}} min',
                    })}
              </Text>
            </View>
            <View className="h-2 rounded-full bg-progress-track overflow-hidden">
              <View
                className="h-2 rounded-full"
                style={{
                  width: `${total > 0 ? Math.round((value / total) * 100) : 0}%`,
                  backgroundColor: colors[index],
                }}
              />
            </View>
          </View>
        );
      })}
    </>
  );
};

interface EditorProps {
  field: PowerThresholdField;
  /** Base of the `testID`s. */
  testID: string;
  setWatts: number | null;
  min: number;
  max: number;
  inputLabel: string;
  setLabel: string;
  changeLabel: string;
  failureMessage: string;
}

/** Sets, changes or clears one of the person's own threshold powers. */
export const PowerThresholdEditor: React.FC<EditorProps> = ({
  field,
  testID,
  setWatts,
  min,
  max,
  inputLabel,
  setLabel,
  changeLabel,
  failureMessage,
}) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const save = useSavePowerThreshold({
    field,
    failureMessage,
    onSaved: () => setEditing(false),
  });
  const parsed = Number(draft);
  const draftValid = Number.isInteger(parsed) && parsed >= min && parsed <= max;

  return (
    <View className="mt-3" testID={testID}>
      {editing ? (
        <View>
          <FormInput
            testID={`${testID}-input`}
            keyboardType="number-pad"
            value={draft}
            onChangeText={setDraft}
            placeholder={t(
              'exerciseStatistics.runPower.criticalPowerPlaceholder',
              { min, max, defaultValue: 'Watts, {{min}} to {{max}}' }
            )}
            accessibilityLabel={inputLabel}
          />
          <View className="flex-row mt-2">
            <Button
              variant="link"
              testID={`${testID}-save`}
              disabled={!draftValid || save.isPending}
              loading={save.isPending}
              onPress={() => save.mutate(parsed)}
            >
              {t('common.save', { defaultValue: 'Save' })}
            </Button>
            {setWatts !== null ? (
              <Button
                variant="link"
                testID={`${testID}-clear`}
                disabled={save.isPending}
                onPress={() => save.mutate(null)}
              >
                {t('exerciseStatistics.runPower.useEstimate', {
                  defaultValue: 'Use the estimate',
                })}
              </Button>
            ) : null}
            <Button variant="link" onPress={() => setEditing(false)}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
          </View>
        </View>
      ) : (
        <Button
          variant="link"
          testID={`${testID}-edit`}
          onPress={() => {
            setDraft(setWatts !== null ? String(setWatts) : '');
            setEditing(true);
          }}
        >
          {setWatts !== null ? changeLabel : setLabel}
        </Button>
      )}
    </View>
  );
};
