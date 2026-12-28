import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  addDays,
  hasRoutineNamed,
  QUICK_LOG_NAME_MAX,
  QUICK_LOG_SUGGESTIONS,
  quickLogRoutinePayload,
  type QuickLogSuggestion,
} from '@workspace/shared';

import FormInput from '../FormInput';
import { createCustomCategory } from '../../services/api/measurementsApi';
import { addLog } from '../../services/LogService';
import {
  customCategoriesQueryKey,
  routinesQueryKeyRoot,
} from '../../hooks/queryKeys';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import { useRoutinesForDay, useSetRoutineDone } from '../../hooks/useRoutines';
import { useToday } from '../../hooks/useDeviceClock';

/** Yes or no for the day's routines, and a way to start tracking a new thing. */
const CompareQuickLog: React.FC = () => {
  const { isEnabled } = useMobileFeatures();
  return isEnabled('routines') ? <QuickLog /> : null;
};

function QuickLog() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const today = useToday();
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const [name, setName] = useState('');
  const date = day === 'today' ? today : addDays(today, -1);
  const { data } = useRoutinesForDay(date);
  const setDone = useSetRoutineDone();
  const add = useMutation({
    mutationFn: (label: string) =>
      createCustomCategory(quickLogRoutinePayload(label)),
    onSuccess: () => {
      setName('');
      void queryClient.invalidateQueries({
        queryKey: customCategoriesQueryKey,
      });
      void queryClient.invalidateQueries({ queryKey: routinesQueryKeyRoot });
    },
    onError: (error: Error) => {
      addLog(`Failed to add a quick log routine: ${error.message}`, 'ERROR');
      Toast.show({
        type: 'error',
        text1: t('common.error', { defaultValue: 'Error' }),
        text2: t('compareReport.insights.quickLog.addError', {
          defaultValue: 'Could not add it. The name may already be in use.',
        }),
      });
    },
  });

  if (!data) return null;

  const suggestionLabels: Record<QuickLogSuggestion, string> = {
    lateMeal: t('compareReport.insights.quickLog.lateMeal', {
      defaultValue: 'Late meal',
    }),
    screenInBed: t('compareReport.insights.quickLog.screenInBed', {
      defaultValue: 'Screen in bed',
    }),
    nap: t('compareReport.insights.quickLog.nap', { defaultValue: 'Nap' }),
  };
  const suggestions = QUICK_LOG_SUGGESTIONS.map(
    (key) => suggestionLabels[key]
  ).filter((label) => !hasRoutineNamed(data.routines, label));

  const track = (label: string) => {
    if (label.trim() && !add.isPending) add.mutate(label);
  };

  const chip = (
    label: string,
    selected: boolean,
    onPress: () => void,
    accessibilityLabel?: string
  ) => (
    <TouchableOpacity
      key={label}
      className={`rounded-lg px-3 py-1.5 ${selected ? 'bg-accent-primary' : 'bg-raised'}`}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
    >
      <Text
        className={`text-sm ${selected ? 'text-white' : 'text-text-primary'}`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );

  const answers = [
    { done: true, label: t('common.yes', { defaultValue: 'Yes' }) },
    { done: false, label: t('common.no', { defaultValue: 'No' }) },
  ];

  return (
    <View testID="compare-quick-log" className="mt-4">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold text-text-primary">
          {t('compareReport.insights.quickLog.title', {
            defaultValue: 'Quick log',
          })}
        </Text>
        <View className="flex-row gap-2">
          {chip(
            t('compareReport.insights.quickLog.today', {
              defaultValue: 'Today',
            }),
            day === 'today',
            () => setDay('today')
          )}
          {chip(
            t('compareReport.insights.quickLog.yesterday', {
              defaultValue: 'Yesterday',
            }),
            day === 'yesterday',
            () => setDay('yesterday')
          )}
        </View>
      </View>

      {data.routines
        .filter((routine) => routine.due)
        .map((routine) => {
          const label = routine.display_name || routine.name;
          return (
            <View
              key={routine.id}
              className="flex-row items-center justify-between mt-2"
            >
              <Text className="text-sm text-text-primary flex-1 mr-2">
                {label}
              </Text>
              <View className="flex-row gap-2">
                {answers.map((answer) =>
                  chip(
                    answer.label,
                    routine.done === answer.done,
                    () => {
                      // One answer at a time, so a slow earlier write cannot land last.
                      if (setDone.isPending) return;
                      setDone.mutate({
                        routineId: routine.id,
                        date,
                        done: answer.done,
                      });
                    },
                    `${label}: ${answer.label}`
                  )
                )}
              </View>
            </View>
          );
        })}

      <View className="flex-row items-center gap-2 mt-3">
        <View className="flex-1">
          <FormInput
            value={name}
            maxLength={QUICK_LOG_NAME_MAX}
            onChangeText={setName}
            onSubmitEditing={() => track(name)}
            returnKeyType="done"
            accessibilityLabel={t('compareReport.insights.quickLog.name', {
              defaultValue: 'Something to track',
            })}
            placeholder={t('compareReport.insights.quickLog.name', {
              defaultValue: 'Something to track',
            })}
          />
        </View>
        {chip(
          t('compareReport.insights.quickLog.add', { defaultValue: 'Track' }),
          false,
          () => track(name)
        )}
      </View>
      {suggestions.length > 0 ? (
        <View className="flex-row flex-wrap gap-2 mt-2">
          {suggestions.map((label) =>
            chip(`+ ${label}`, false, () => track(label))
          )}
        </View>
      ) : null}
    </View>
  );
}

export default CompareQuickLog;
