import React, { useMemo, useRef, useState } from 'react';
import { ROUTINE_UNIT } from '@workspace/shared';
import { Pressable, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import BottomSheetPicker from '../components/BottomSheetPicker';
import FormInput from '../components/FormInput';
import Icon from '../components/Icon';
import Switch from '../components/ui/Switch';
import { FooterSaveBar } from '../components/FormScreenChrome';
import StatusView from '../components/StatusView';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import {
  useCreateCustomCategory,
  useCustomCategories,
  useUpdateCustomCategory,
} from '../hooks/useCustomMeasurements';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppLocale } from '../localization';
import { getCalendarWeekdayShortNames } from '../utils/calendarLocalization';
import { getTodayDate } from '../utils/dateUtils';
import { useToday } from '../hooks/useDeviceClock';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import type {
  CustomCategory,
  CustomCategoryDataType,
  CustomCategoryFrequency,
  RoutineScheduleType,
  SaveCustomCategoryPayload,
} from '../types/customMeasurements';
import type { RootStackScreenProps } from '../types/navigation';

type CustomCategoryEditScreenProps = RootStackScreenProps<'CustomCategoryEdit'>;

const NAME_MAX = 50;
const DISPLAY_NAME_MAX = 100;
const UNIT_MAX = 50;
const ROUTINE_GROUP_MAX = 40;
const ROUTINE_NOTES_MAX = 500;
const MAX_ROUTINE_REMINDERS = 3;

// Same quick-pick units as the web category manager; standard units let the
// charts pick sensible precision.
const COMMON_UNITS = [
  'kcal',
  'mmHg',
  'bpm',
  'g',
  'km',
  'miles',
  '%',
  '°C',
  '°F',
];

interface FormState {
  name: string;
  displayName: string;
  unit: string;
  frequency: CustomCategoryFrequency;
  dataType: CustomCategoryDataType;
  isRoutine: boolean;
  routineGroup: string;
  routineNotes: string;
  scheduleType: RoutineScheduleType;
  daysOfWeek: number[];
  intervalDays: string;
  startDate: string;
  reminderTimes: string[];
}

function emptyForm(): FormState {
  return {
    name: '',
    displayName: '',
    unit: '',
    frequency: 'Daily',
    dataType: 'numeric',
    isRoutine: false,
    routineGroup: '',
    routineNotes: '',
    scheduleType: 'daily',
    daysOfWeek: [],
    intervalDays: '',
    startDate: getTodayDate(),
    reminderTimes: [],
  };
}

function toFrequency(value: string): CustomCategoryFrequency {
  return value === 'All' || value === 'Hourly' ? value : 'Daily';
}

function toDataType(value: string | null | undefined): CustomCategoryDataType {
  if (value === 'text') return 'text';
  if (value === 'boolean') return 'boolean';
  return 'numeric';
}

function toScheduleType(value: string | null | undefined): RoutineScheduleType {
  if (value === 'specific_days' || value === 'every_n_days') return value;
  return 'daily';
}

function formStateFromCategory(
  category: CustomCategory | undefined
): FormState {
  if (!category) return emptyForm();
  return {
    name: category.name,
    displayName: category.display_name ?? '',
    unit: category.measurement_type,
    frequency: toFrequency(category.frequency),
    dataType: toDataType(category.data_type),
    isRoutine: category.is_routine === true,
    routineGroup: category.routine_group ?? '',
    routineNotes: category.notes ?? '',
    scheduleType: toScheduleType(category.schedule_type),
    daysOfWeek: category.schedule_days_of_week ?? [],
    intervalDays:
      category.schedule_interval_days != null
        ? String(category.schedule_interval_days)
        : '',
    startDate: category.schedule_start_date ?? getTodayDate(),
    reminderTimes: category.reminder_times ?? [],
  };
}

const CustomCategoryEditScreen: React.FC<CustomCategoryEditScreenProps> = ({
  navigation,
  route,
}) => {
  const { t } = useTranslation();
  // Today read through the hook: the React Compiler would freeze a plain call.
  const today = useToday();
  const appLocale = useAppLocale();
  const insets = useSafeAreaInsets();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const categoryId = route.params?.categoryId;
  const isEditing = categoryId !== undefined;
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const routinesFeatureOn = isFeatureOn('routines');
  const { preferences } = usePreferences();
  const firstDayOfWeek =
    typeof preferences?.first_day_of_week === 'number' &&
    preferences.first_day_of_week >= 0 &&
    preferences.first_day_of_week <= 6
      ? preferences.first_day_of_week
      : 0;
  const weekdayNames = useMemo(
    () => getCalendarWeekdayShortNames(appLocale),
    [appLocale]
  );

  const { data: categories = [], isLoading: isCategoriesLoading } =
    useCustomCategories();
  const existingCategory = useMemo(
    () => categories.find((c) => c.id === categoryId),
    [categories, categoryId]
  );
  const routineGroups = useMemo(() => {
    const names = new Set<string>();
    for (const category of categories) {
      if (category.is_routine && category.routine_group?.trim()) {
        names.add(category.routine_group.trim());
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [categories]);

  // `asRoutine` (the routine setup links) starts the usual new-category form
  // with Yes / No and Show as a routine already chosen.
  const [form, setForm] = useState<FormState>(() =>
    route.params?.asRoutine === true
      ? {
          ...emptyForm(),
          unit: ROUTINE_UNIT,
          dataType: 'boolean',
          isRoutine: true,
        }
      : formStateFromCategory(existingCategory)
  );
  // The category list may still be loading on first render (deep link, cold
  // start); re-seed once when it arrives, during render so there is no blank
  // frame, as WaterContainerEditScreen does.
  const [seededCategoryId, setSeededCategoryId] = useState<string | null>(
    existingCategory?.id ?? null
  );
  if (existingCategory && seededCategoryId !== existingCategory.id) {
    setSeededCategoryId(existingCategory.id);
    setForm(formStateFromCategory(existingCategory));
  }

  const { mutateAsync: createCategory, isPending: isCreating } =
    useCreateCustomCategory();
  const { mutateAsync: updateCategory, isPending: isUpdating } =
    useUpdateCustomCategory();
  const isSaving = isCreating || isUpdating;

  const timeSheetRef = useRef<TimeSheetRef>(null);
  const [editingReminderIndex, setEditingReminderIndex] = useState<
    number | null
  >(null);

  const updateField = <K extends keyof FormState>(
    key: K,
    value: FormState[K]
  ) => setForm((current) => ({ ...current, [key]: value }));

  const toggleDay = (day: number) =>
    setForm((current) => ({
      ...current,
      daysOfWeek: current.daysOfWeek.includes(day)
        ? current.daysOfWeek.filter((value) => value !== day)
        : [...current.daysOfWeek, day].sort((a, b) => a - b),
    }));

  const addReminder = () => {
    if (form.reminderTimes.length >= MAX_ROUTINE_REMINDERS) return;
    let newTime = '08:00';
    for (let hour = 8; hour < 8 + 24; hour += 1) {
      const candidate = `${String(hour % 24).padStart(2, '0')}:00`;
      if (!form.reminderTimes.includes(candidate)) {
        newTime = candidate;
        break;
      }
    }
    const next = [...form.reminderTimes, newTime].sort();
    updateField('reminderTimes', next);
    setEditingReminderIndex(next.indexOf(newTime));
    timeSheetRef.current?.present(newTime);
  };

  const showError = (title: string, message: string) =>
    Toast.show({ type: 'error', text1: title, text2: message });

  const save = async () => {
    if (isEditing && !existingCategory) {
      Toast.show({
        type: 'error',
        text1: t('customCategoryEdit.saveFailed', {
          defaultValue: 'Failed to save category',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
      return;
    }

    const name = form.name.trim();
    const unit = form.unit.trim();
    if (!name || !unit) {
      Toast.show({
        type: 'error',
        text1: t('customCategoryEdit.errors.title', {
          defaultValue: 'Check the form',
        }),
        text2: t('customCategoryEdit.errors.required', {
          defaultValue: 'Name and measurement type are required.',
        }),
      });
      return;
    }

    const payload: SaveCustomCategoryPayload = {
      name,
      display_name: form.displayName.trim() || null,
      measurement_type: unit,
      frequency: form.frequency,
      data_type: form.dataType,
    };

    const isBoolean = form.dataType === 'boolean';
    if (routinesFeatureOn && isBoolean) {
      payload.is_routine = form.isRoutine;
      if (form.isRoutine) {
        payload.routine_group = form.routineGroup.trim() || null;
        payload.notes = form.routineNotes.trim() || null;
        payload.schedule_type = form.scheduleType;
        payload.reminder_times = form.reminderTimes;
        if (form.scheduleType === 'specific_days') {
          if (form.daysOfWeek.length === 0) {
            showError(
              t('customCategoryEdit.routine.errors.title', {
                defaultValue: 'Check the routine',
              }),
              t('customCategoryEdit.routine.errors.days', {
                defaultValue: 'Pick at least one weekday.',
              })
            );
            return;
          }
          payload.schedule_days_of_week = form.daysOfWeek;
          payload.schedule_interval_days = null;
          payload.schedule_start_date = null;
        } else if (form.scheduleType === 'every_n_days') {
          const interval = Number(form.intervalDays);
          if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
            showError(
              t('customCategoryEdit.routine.errors.title', {
                defaultValue: 'Check the routine',
              }),
              t('customCategoryEdit.routine.errors.interval', {
                defaultValue: 'Enter a number of days from 1 to 365.',
              })
            );
            return;
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(form.startDate.trim())) {
            showError(
              t('customCategoryEdit.routine.errors.title', {
                defaultValue: 'Check the routine',
              }),
              t('customCategoryEdit.routine.errors.startDate', {
                defaultValue: 'Enter the start date as YYYY-MM-DD.',
              })
            );
            return;
          }
          payload.schedule_days_of_week = null;
          payload.schedule_interval_days = interval;
          payload.schedule_start_date = form.startDate.trim();
        } else {
          payload.schedule_days_of_week = null;
          payload.schedule_interval_days = null;
          payload.schedule_start_date = null;
        }
      } else {
        payload.routine_group = null;
        payload.notes = null;
        payload.schedule_type = null;
        payload.schedule_days_of_week = null;
        payload.schedule_interval_days = null;
        payload.schedule_start_date = null;
        payload.reminder_times = null;
      }
    } else if (!isBoolean && existingCategory?.is_routine) {
      // Leaving yes/no ends the routine even while Routines is turned off:
      // the server refuses a non-yes/no category that is still a routine.
      payload.is_routine = false;
      payload.routine_group = null;
      payload.notes = null;
      payload.schedule_type = null;
      payload.schedule_days_of_week = null;
      payload.schedule_interval_days = null;
      payload.schedule_start_date = null;
      payload.reminder_times = null;
    }

    try {
      if (isEditing && categoryId !== undefined) {
        await updateCategory({ id: categoryId, payload });
      } else {
        await createCategory(payload);
      }
      Toast.show({
        type: 'success',
        text1: t('customCategoryEdit.saveSuccess', {
          defaultValue: 'Category saved',
        }),
      });
      navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('customCategoryEdit.saveFailed', {
          defaultValue: 'Failed to save category',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    }
  };

  const header = useScreenHeader({
    title: isEditing
      ? t('customCategoryEdit.editTitle', { defaultValue: 'Edit category' })
      : t('customCategoryEdit.createTitle', { defaultValue: 'Add category' }),
    left: { kind: 'back', disabled: isSaving },
    right: {
      kind: 'primary',
      placement: 'native-only',
      busy: isSaving,
      disabled: isSaving,
      onPress: () => void save(),
    },
  });

  if (isEditing && isCategoriesLoading) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          loading
          title={t('customCategoryEdit.loading', {
            defaultValue: 'Loading category...',
          })}
        />
      </View>
    );
  }

  const dataTypeOptions = [
    {
      label: t('customCategoryEdit.dataTypeNumeric', {
        defaultValue: 'Numeric',
      }),
      value: 'numeric',
    },
    {
      label: t('customCategoryEdit.dataTypeText', { defaultValue: 'Text' }),
      value: 'text',
    },
    {
      label: t('customCategoryEdit.dataTypeBoolean', {
        defaultValue: 'Yes / No',
      }),
      value: 'boolean',
    },
  ];

  const frequencyOptions = [
    {
      label: t('customCategoryEdit.frequencyAll', {
        defaultValue: 'All (unlimited entries)',
      }),
      value: 'All',
    },
    {
      label: t('customCategoryEdit.frequencyDaily', {
        defaultValue: 'Daily (one per day)',
      }),
      value: 'Daily',
    },
    {
      label: t('customCategoryEdit.frequencyHourly', {
        defaultValue: 'Hourly (one per hour)',
      }),
      value: 'Hourly',
    },
  ];

  const scheduleTypeOptions = [
    {
      label: t('customCategoryEdit.routine.scheduleDaily', {
        defaultValue: 'Every day',
      }),
      value: 'daily',
    },
    {
      label: t('customCategoryEdit.routine.scheduleSpecificDays', {
        defaultValue: 'Specific days',
      }),
      value: 'specific_days',
    },
    {
      label: t('customCategoryEdit.routine.scheduleEveryNDays', {
        defaultValue: 'Every N days',
      }),
      value: 'every_n_days',
    },
  ];

  const weekdayOrder = Array.from(
    { length: 7 },
    (_, offset) => (firstDayOfWeek + offset) % 7
  );

  const showRoutinesSection = routinesFeatureOn && form.dataType === 'boolean';

  return (
    <View className="flex-1 bg-background">
      {header}
      <KeyboardAwareScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 96,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="text-sm font-semibold text-text-secondary mb-1.5">
          {t('customCategoryEdit.name', { defaultValue: 'Name' })}
        </Text>
        <FormInput
          value={form.name}
          maxLength={NAME_MAX}
          placeholder={t('customCategoryEdit.namePlaceholder', {
            defaultValue: 'e.g. Blood Sugar',
          })}
          onChangeText={(value) => updateField('name', value)}
        />
        <Text className="text-xs text-text-muted mt-1">
          {t('customCategoryEdit.nameHelp', {
            defaultValue: 'Internal identifier used for syncing',
          })}
        </Text>

        <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
          {t('customCategoryEdit.displayName', {
            defaultValue: 'Display name (optional)',
          })}
        </Text>
        <FormInput
          value={form.displayName}
          maxLength={DISPLAY_NAME_MAX}
          placeholder={t('customCategoryEdit.displayNamePlaceholder', {
            defaultValue: 'e.g. Morning Blood Sugar Level',
          })}
          onChangeText={(value) => updateField('displayName', value)}
        />
        <Text className="text-xs text-text-muted mt-1">
          {t('customCategoryEdit.displayNameHelp', {
            defaultValue: 'Optional custom name shown in the app',
          })}
        </Text>

        <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
          {t('customCategoryEdit.measurementType', {
            defaultValue: 'Measurement type',
          })}
        </Text>
        <FormInput
          value={form.unit}
          maxLength={UNIT_MAX}
          placeholder={t('customCategoryEdit.measurementTypePlaceholder', {
            defaultValue: 'e.g. mg/dL',
          })}
          onChangeText={(value) => updateField('unit', value)}
        />
        <View className="flex-row flex-wrap gap-2 mt-2">
          {COMMON_UNITS.map((unit) => (
            <Pressable
              key={unit}
              accessibilityRole="button"
              className="bg-surface rounded-full px-3 py-1.5 shadow-sm"
              style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
              onPress={() => updateField('unit', unit)}
            >
              <Text className="text-sm text-text-primary">{unit}</Text>
            </Pressable>
          ))}
        </View>
        <Text className="text-xs text-text-muted mt-2">
          {t('customCategoryEdit.unitPrecisionNote', {
            defaultValue:
              'Using standard units (like kcal, mmHg, bpm) automatically optimizes chart precision.',
          })}
        </Text>

        <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
          {t('customCategoryEdit.dataType', { defaultValue: 'Data type' })}
        </Text>
        <BottomSheetPicker
          value={form.dataType}
          options={dataTypeOptions}
          onSelect={(value) =>
            updateField('dataType', value as CustomCategoryDataType)
          }
          title={t('customCategoryEdit.dataType', {
            defaultValue: 'Data type',
          })}
        />

        <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
          {t('customCategoryEdit.frequency', { defaultValue: 'Frequency' })}
        </Text>
        <BottomSheetPicker
          value={form.frequency}
          options={frequencyOptions}
          onSelect={(value) =>
            updateField('frequency', value as CustomCategoryFrequency)
          }
          title={t('customCategoryEdit.frequency', {
            defaultValue: 'Frequency',
          })}
        />

        {showRoutinesSection ? (
          <View className="mt-6 pt-4 border-t border-border-subtle">
            <View className="flex-row items-center justify-between">
              <View className="flex-1 pr-3">
                <Text className="text-sm font-semibold text-text-secondary">
                  {t('customCategoryEdit.routine.sectionTitle', {
                    defaultValue: 'Routine',
                  })}
                </Text>
                <Text className="text-xs text-text-muted mt-0.5">
                  {t('customCategoryEdit.routine.showAsRoutine', {
                    defaultValue: 'Show as a routine',
                  })}
                </Text>
              </View>
              <Switch
                accessibilityLabel={t(
                  'customCategoryEdit.routine.showAsRoutine',
                  { defaultValue: 'Show as a routine' }
                )}
                value={form.isRoutine}
                onValueChange={(value) => updateField('isRoutine', value)}
                testID="routine-switch"
              />
            </View>

            {form.isRoutine ? (
              <>
                <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                  {t('customCategoryEdit.routine.group', {
                    defaultValue: 'Group (optional)',
                  })}
                </Text>
                <FormInput
                  value={form.routineGroup}
                  maxLength={ROUTINE_GROUP_MAX}
                  placeholder={t(
                    'customCategoryEdit.routine.groupPlaceholder',
                    {
                      defaultValue: 'e.g. Care',
                    }
                  )}
                  onChangeText={(value) => updateField('routineGroup', value)}
                  testID="routine-group-input"
                />
                {routineGroups.length > 0 ? (
                  <View className="flex-row flex-wrap gap-2 mt-2">
                    {routineGroups.map((group) => (
                      <Pressable
                        key={group}
                        accessibilityRole="button"
                        accessibilityLabel={group}
                        className="bg-surface rounded-full px-3 py-1.5 shadow-sm"
                        style={({ pressed }) =>
                          pressed ? { opacity: 0.7 } : null
                        }
                        onPress={() => updateField('routineGroup', group)}
                      >
                        <Text className="text-sm text-text-primary">
                          {group}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                  {t('customCategoryEdit.routine.notes', {
                    defaultValue: 'Notes (optional)',
                  })}
                </Text>
                <FormInput
                  value={form.routineNotes}
                  maxLength={ROUTINE_NOTES_MAX}
                  multiline
                  numberOfLines={3}
                  placeholder={t(
                    'customCategoryEdit.routine.notesPlaceholder',
                    {
                      defaultValue: 'Anything to remember about this routine',
                    }
                  )}
                  onChangeText={(value) => updateField('routineNotes', value)}
                  testID="routine-notes-input"
                  style={{ minHeight: 72, textAlignVertical: 'top' }}
                />

                <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                  {t('customCategoryEdit.routine.schedule', {
                    defaultValue: 'Schedule',
                  })}
                </Text>
                <BottomSheetPicker
                  value={form.scheduleType}
                  options={scheduleTypeOptions}
                  onSelect={(value) =>
                    updateField('scheduleType', value as RoutineScheduleType)
                  }
                  title={t('customCategoryEdit.routine.schedule', {
                    defaultValue: 'Schedule',
                  })}
                />

                {form.scheduleType === 'specific_days' ? (
                  <>
                    <Text className="text-xs text-text-muted mt-3 mb-2">
                      {t('customCategoryEdit.routine.daysHint', {
                        defaultValue: 'Pick the days it is due.',
                      })}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      {weekdayOrder.map((day) => {
                        const selected = form.daysOfWeek.includes(day);
                        return (
                          <Pressable
                            key={day}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            accessibilityLabel={
                              weekdayNames[day] ?? String(day)
                            }
                            onPress={() => toggleDay(day)}
                            testID={`routine-day-${day}`}
                            className={`px-3 py-2 rounded-full border ${
                              selected
                                ? 'bg-accent-primary border-accent-primary'
                                : 'bg-surface border-border'
                            }`}
                          >
                            <Text
                              className={`text-sm ${
                                selected
                                  ? 'text-white font-semibold'
                                  : 'text-text-primary'
                              }`}
                            >
                              {weekdayNames[day] ?? String(day)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                {form.scheduleType === 'every_n_days' ? (
                  <>
                    <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                      {t('customCategoryEdit.routine.intervalDays', {
                        defaultValue: 'Every how many days?',
                      })}
                    </Text>
                    <FormInput
                      value={form.intervalDays}
                      keyboardType="number-pad"
                      maxLength={3}
                      placeholder="3"
                      accessibilityLabel={t(
                        'customCategoryEdit.routine.intervalDays',
                        { defaultValue: 'Every how many days?' }
                      )}
                      onChangeText={(value) =>
                        updateField('intervalDays', value)
                      }
                      testID="routine-interval-input"
                    />
                    <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                      {t('customCategoryEdit.routine.startDate', {
                        defaultValue: 'Start date (YYYY-MM-DD)',
                      })}
                    </Text>
                    <FormInput
                      value={form.startDate}
                      maxLength={10}
                      placeholder={today}
                      accessibilityLabel={t(
                        'customCategoryEdit.routine.startDate',
                        { defaultValue: 'Start date (YYYY-MM-DD)' }
                      )}
                      onChangeText={(value) => updateField('startDate', value)}
                      testID="routine-start-date-input"
                    />
                  </>
                ) : null}

                <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
                  {t('customCategoryEdit.routine.reminders', {
                    defaultValue: 'Reminder times (optional)',
                  })}
                </Text>
                <Text className="text-xs text-text-muted mb-2">
                  {t('customCategoryEdit.routine.remindersHint', {
                    defaultValue:
                      'Reminders are sent by the mobile app, up to 3 a day.',
                  })}
                </Text>
                {form.reminderTimes.map((time, index) => (
                  <View
                    key={`${time}-${index}`}
                    className="flex-row items-center justify-between bg-surface rounded-lg px-3 py-2.5 mb-2"
                  >
                    <Pressable
                      accessibilityRole="button"
                      className="flex-1"
                      onPress={() => {
                        setEditingReminderIndex(index);
                        timeSheetRef.current?.present(time);
                      }}
                      testID={`routine-reminder-${index}`}
                    >
                      <Text className="text-sm text-text-primary">
                        {formatTimeLabel(time, preferences?.time_format) ??
                          time}
                      </Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t(
                        'customCategoryEdit.routine.removeReminder',
                        {
                          defaultValue: 'Remove reminder {{number}}',
                          number: index + 1,
                        }
                      )}
                      hitSlop={10}
                      onPress={() =>
                        updateField(
                          'reminderTimes',
                          form.reminderTimes.filter((_, i) => i !== index)
                        )
                      }
                    >
                      <Icon name="close" size={18} color="#6b7280" />
                    </Pressable>
                  </View>
                ))}
                {form.reminderTimes.length < MAX_ROUTINE_REMINDERS ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={addReminder}
                    testID="routine-add-reminder"
                    className="flex-row items-center gap-1 py-1"
                  >
                    <Icon name="add" size={18} color="#2563eb" />
                    <Text className="text-sm text-accent-primary">
                      {t('customCategoryEdit.routine.addReminder', {
                        defaultValue: 'Add reminder',
                      })}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </View>
        ) : null}
      </KeyboardAwareScrollView>
      {!usesNativeHeader ? (
        <FooterSaveBar
          onPress={() => void save()}
          busy={isSaving}
          disabled={isSaving}
        />
      ) : null}
      <TimeSheet
        ref={timeSheetRef}
        value={
          editingReminderIndex !== null
            ? (form.reminderTimes[editingReminderIndex] ?? '')
            : ''
        }
        onSelectTime={(time) => {
          if (editingReminderIndex === null) return;
          const takenElsewhere = form.reminderTimes.some(
            (existing, index) =>
              index !== editingReminderIndex && existing === time
          );
          if (takenElsewhere) {
            Toast.show({
              type: 'error',
              text1: t('customCategoryEdit.routine.duplicateReminder', {
                defaultValue: 'That reminder time is already set',
              }),
            });
            return;
          }
          setForm((current) => {
            const next = [...current.reminderTimes];
            next[editingReminderIndex] = time;
            return { ...current, reminderTimes: next.sort() };
          });
        }}
        commitOn="done"
      />
    </View>
  );
};

export default CustomCategoryEditScreen;
