import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Text, TouchableOpacity, View } from 'react-native';
import {
  addMonths,
  BREASTFEEDING_KCAL_OVERRIDE_MAX,
  energyFromKcal,
  energyToKcal,
  type BreastfeedingMode,
  type EnergyUnit,
  type LactationEnergy,
} from '@workspace/shared';
import CalendarSheet, { type CalendarSheetRef } from './CalendarSheet';
import FormInput from './FormInput';
import SegmentedControl from './SegmentedControl';
import Switch from './ui/Switch';
import { getAppLocale } from '../localization';
import { formatDate } from '../utils/dateUtils';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import type { UserPreferences } from '../types/preferences';

interface BreastfeedingCardProps {
  mode: BreastfeedingMode;
  birthDate: string | null;
  overrideKcal: number | null;
  /** Today's extra as the server worked it out; absent while off or loading. */
  today: LactationEnergy | undefined;
  todayDay: string;
  energyUnit: EnergyUnit;
  onSave: (data: Partial<UserPreferences>) => void;
}

/** Extra calories while breastfeeding (#1929). */
const BreastfeedingCard: React.FC<BreastfeedingCardProps> = ({
  mode,
  birthDate,
  overrideKcal,
  today,
  todayDay,
  energyUnit,
  onSave,
}) => {
  const { t } = useTranslation();
  const calendarRef = useRef<CalendarSheetRef>(null);
  // Turning the switch on waits for the date, so both are saved together.
  const [turningOn, setTurningOn] = useState(false);
  const [howShown, setHowShown] = useState(false);
  const toText = (kcal: number | null) =>
    kcal === null ? '' : String(Math.round(energyFromKcal(kcal, energyUnit)));
  const [overrideText, setOverrideText] = useState(() => toText(overrideKcal));
  const syncKey = `${overrideKcal}:${energyUnit}`;
  const [syncedKey, setSyncedKey] = useState(syncKey);
  if (syncedKey !== syncKey) {
    setSyncedKey(syncKey);
    setOverrideText(toText(overrideKcal));
  }

  const on = mode !== 'off';
  const unit = energyUnitLabel(energyUnit, t);

  const handleToggle = (value: boolean) => {
    if (!value) {
      // Also covers a date sheet closed without a pick: the switch showed on
      // but nothing was saved, so turning it off just clears that wait.
      setTurningOn(false);
      if (on) onSave({ breastfeeding_mode: 'off' });
    } else if (birthDate) {
      onSave({ breastfeeding_mode: 'exclusive' });
    } else {
      setTurningOn(true);
      calendarRef.current?.present();
    }
  };

  const handleDate = (day: string) => {
    onSave({
      ...(turningOn || !on ? { breastfeeding_mode: 'exclusive' } : {}),
      breastfeeding_baby_birth_date: day,
    });
    setTurningOn(false);
  };

  const handleOverrideBlur = () => {
    if (overrideText === toText(overrideKcal)) return;
    if (overrideText.trim() === '') {
      onSave({ breastfeeding_kcal_override: null });
      return;
    }
    const kcal = Math.round(energyToKcal(Number(overrideText), energyUnit));
    if (kcal >= 0 && kcal <= BREASTFEEDING_KCAL_OVERRIDE_MAX) {
      onSave({ breastfeeding_kcal_override: kcal });
    } else {
      setOverrideText(toText(overrideKcal));
    }
  };

  // Android's back button hides the keyboard without blurring the field, so a
  // number typed and left that way would never be saved.
  useEffect(() => {
    const subscription = Keyboard.addListener(
      'keyboardDidHide',
      handleOverrideBlur
    );
    return () => subscription.remove();
  });

  // The number typed in the own-number box counts as soon as it is a valid
  // amount, before it is saved on blur, so the line below never lags the box.
  const draftOverrideKcal = (): number | null => {
    if (overrideText.trim() === '') return null;
    const kcal = Math.round(energyToKcal(Number(overrideText), energyUnit));
    return Number.isFinite(kcal) &&
      kcal >= 0 &&
      kcal <= BREASTFEEDING_KCAL_OVERRIDE_MAX
      ? kcal
      : null;
  };

  const statusText = () => {
    switch (today?.status) {
      case 'included_in_measured':
        return t('calorieSettings.breastfeeding.includedInMeasured', {
          defaultValue: 'Already included in your measured expenditure',
        });
      case 'ended':
        return t('calorieSettings.breastfeeding.ended', {
          defaultValue:
            'No extra calories are worked out from 12 months. Use your own number if you still need one.',
        });
      case 'needs_birth_date':
        return t('calorieSettings.breastfeeding.needsBirthDate', {
          defaultValue:
            "Enter your baby's date of birth to work out the extra calories.",
        });
      case 'added':
        return t('calorieSettings.breastfeeding.extraCalories', {
          defaultValue: 'Extra calories: +{{amount}} {{unit}}/day',
          amount: formatEnergyNumber(
            draftOverrideKcal() ?? today.addedKcal,
            energyUnit
          ),
          unit,
        });
      default:
        return null;
    }
  };
  const status = statusText();

  return (
    <View>
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-base font-semibold text-text-primary">
          {t('calorieSettings.breastfeeding.title', {
            defaultValue: 'Breastfeeding',
          })}
        </Text>
        <Switch
          value={on || turningOn}
          onValueChange={handleToggle}
          accessibilityLabel={t('calorieSettings.breastfeeding.title', {
            defaultValue: 'Breastfeeding',
          })}
        />
      </View>
      <Text className="text-sm text-text-secondary mt-1">
        {t('calorieSettings.breastfeeding.switch', {
          defaultValue: 'Add calories while breastfeeding',
        })}
      </Text>

      {on && (
        <View className="mt-3 gap-3">
          <TouchableOpacity
            className="flex-row items-center justify-between"
            accessibilityRole="button"
            onPress={() => calendarRef.current?.present()}
          >
            <Text className="text-base text-text-primary">
              {t('calorieSettings.breastfeeding.babyBirthDate', {
                defaultValue: "Baby's date of birth",
              })}
            </Text>
            <Text className="text-base text-accent-primary">
              {birthDate
                ? formatDate(birthDate, getAppLocale())
                : t('calorieSettings.breastfeeding.selectDate', {
                    defaultValue: 'Select',
                  })}
            </Text>
          </TouchableOpacity>
          <SegmentedControl<'exclusive' | 'partial'>
            segments={[
              {
                key: 'exclusive',
                label: t('calorieSettings.breastfeeding.feedingExclusive', {
                  defaultValue: 'Only breast milk',
                }),
              },
              {
                key: 'partial',
                label: t('calorieSettings.breastfeeding.feedingPartial', {
                  defaultValue: 'Mixed feeding',
                }),
              },
            ]}
            activeKey={mode === 'partial' ? 'partial' : 'exclusive'}
            onSelect={(next) => {
              if (next !== mode) onSave({ breastfeeding_mode: next });
            }}
          />
          {status ? (
            <Text className="text-sm font-semibold text-text-primary">
              {status}
            </Text>
          ) : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={{ expanded: howShown }}
            onPress={() => setHowShown((shown) => !shown)}
          >
            <Text className="text-sm text-accent-primary">
              {t('calorieSettings.breastfeeding.howTitle', {
                defaultValue: 'How this is worked out',
              })}
            </Text>
          </TouchableOpacity>
          {howShown && (
            <Text className="text-sm text-text-secondary">
              {t('calorieSettings.breastfeeding.howText', {
                defaultValue:
                  'Milk takes about 500 kcal a day in the first 6 months and about 400 from 6 to 12 months; half that with other food or formula. Weight loss is not subtracted, because your weight goal already covers it. When your goal comes from measured expenditure, milk is already counted. An estimate, not medical advice. Ask your midwife or doctor.',
              })}
            </Text>
          )}
          <View>
            <Text className="text-sm text-text-secondary mb-1">
              {t('calorieSettings.breastfeeding.override', {
                defaultValue: 'Use my own number ({{unit}} per day)',
                unit,
              })}
            </Text>
            <FormInput
              value={overrideText}
              onChangeText={setOverrideText}
              onBlur={handleOverrideBlur}
              keyboardType="number-pad"
              maxLength={5}
              returnKeyType="done"
              accessibilityLabel={t('calorieSettings.breastfeeding.override', {
                defaultValue: 'Use my own number ({{unit}} per day)',
                unit,
              })}
            />
            <Text className="text-xs text-text-muted mt-1">
              {t('calorieSettings.breastfeeding.overrideHint', {
                defaultValue:
                  'Leave empty to use the worked-out value. Up to 1500 kcal.',
              })}
            </Text>
          </View>
        </View>
      )}

      <CalendarSheet
        ref={calendarRef}
        selectedDate={birthDate ?? todayDay}
        onSelectDate={handleDate}
        minDate={addMonths(todayDay, -36)}
        maxDate={todayDay}
      />
    </View>
  );
};

export default BreastfeedingCard;
