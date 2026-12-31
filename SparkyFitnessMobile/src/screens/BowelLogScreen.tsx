import React, { useRef, useState } from 'react';
import { useDeviceTimezone } from '../hooks/useDeviceClock';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  BOWEL_AMOUNTS,
  BOWEL_COLOURS,
  BOWEL_COLOUR_SWATCHES,
  BOWEL_MAX_DURATION_SECONDS,
  BOWEL_MAX_PAIN,
  BOWEL_STRAINING_LEVELS,
  BOWEL_URGENCY_LEVELS,
  BRISTOL_TYPES,
  fillMinutesSeconds,
  filledSeconds,
  formatRaceTime,
  needsBowelWarning,
  todayInZone,
  utcToLocalDateTimeInput,
  type BowelAmount,
  type BowelColour,
} from '@workspace/shared';
import FeatureOffView from '../components/FeatureOffView';
import { BowelWarning } from '../components/bowel/BowelWarning';
import { AmountDot, LevelBars } from '../components/bowel/BowelGlyphs';
import Icon, { type IconName } from '../components/Icon';
import { useCSSVariable } from 'uniwind';
import { BristolPicker } from '../components/bowel/BristolPicker';
import { FooterSaveBar } from '../components/FormScreenChrome';
import FormInput from '../components/FormInput';
import SettingsRow, { SettingsRowGroup } from '../components/SettingsRow';
import TimeSheet, { type TimeSheetRef } from '../components/TimeSheet';
import Switch from '../components/ui/Switch';
import { useBowelMutations } from '../hooks/useBowelTracking';
import { useSetMobileFeatureChoice } from '../hooks/useFeatureChoices';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import type { RootStackScreenProps } from '../types/navigation';
import {
  amountLabel,
  bowelDateTime,
  colourLabel,
  strainingLabel,
  urgencyLabel,
} from '../utils/bowel';
import { nowTimeOfDay } from '../utils/dateUtils';
import { formatLocalizedTimeOfDay } from '../utils/medicationScheduleLocalization';
import { formatLocalizedNumber } from '../localization';

type Props = RootStackScreenProps<'BowelLog'>;

const PAIN_VALUES = Array.from({ length: BOWEL_MAX_PAIN + 1 }, (_, i) => i);
const FLAGS = ['incomplete', 'blood', 'mucus'] as const;
type Flag = (typeof FLAGS)[number];

const FieldTitle: React.FC<{
  icon: IconName;
  title: string;
  className: string;
}> = ({ icon, title, className }) => {
  const [colour] = useCSSVariable(['--color-text-secondary']) as [string];
  return (
    <View className={`flex-row items-center gap-1.5 ${className}`}>
      <Icon name={icon} size={16} color={colour} />
      <Text className="text-text-secondary text-xs font-semibold uppercase">
        {title}
      </Text>
    </View>
  );
};

const FLAG_ICONS: Record<Flag, IconName> = {
  incomplete: 'radio-button-off',
  blood: 'water',
  mucus: 'water',
};

interface ChipsProps<T extends string | number> {
  title: string;
  options: readonly T[];
  value: T | null;
  labelOf: (option: T) => string;
  icon: IconName;
  /** Drawn before the label: a colour, a size or a level. */
  glyphOf?: (option: T) => React.ReactNode;
  /** Picking the chosen one again sends null. */
  onChange: (value: T | null) => void;
}

function Chips<T extends string | number>({
  title,
  options,
  value,
  labelOf,
  icon,
  glyphOf,
  onChange,
}: ChipsProps<T>) {
  return (
    <View className="mb-4">
      <FieldTitle icon={icon} title={title} className="mb-2" />
      <View className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = value === option;
          return (
            <Pressable
              key={option}
              onPress={() => onChange(selected ? null : option)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${title}, ${labelOf(option)}`}
              className={`min-w-9 flex-row justify-center items-center gap-1.5 px-3 py-1.5 rounded-xl border ${
                selected
                  ? 'bg-accent-primary/20 border-accent-primary'
                  : 'bg-surface border-border-subtle'
              }`}
            >
              {glyphOf?.(option)}
              <Text
                className={`text-xs ${
                  selected
                    ? 'text-accent-primary font-bold'
                    : 'text-text-secondary font-medium'
                }`}
              >
                {labelOf(option)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const BowelLogForm: React.FC<Props> = ({ route, navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { preferences } = usePreferences();
  // Pinned at open, so the seeded time and the zone it is saved in agree.
  const deviceTimezone = useDeviceTimezone();
  const [timezone] = useState(deviceTimezone);

  const entry = route.params?.entry ?? null;
  const [date] = useState(
    () =>
      entry?.entry_date ??
      route.params?.date ??
      // A widget link carries no day: it means today, not the diary's day.
      todayInZone(timezone)
  );
  const [initialTime] = useState(() => {
    if (entry) {
      return utcToLocalDateTimeInput(entry.occurred_at, timezone).slice(11, 16);
    }
    return date === todayInZone(timezone) ? nowTimeOfDay(timezone) : '12:00';
  });
  const [time, setTime] = useState(initialTime);
  // The widget's link can carry anything, so only a real type is taken.
  const [type, setType] = useState<number | null>(
    () =>
      entry?.bristol_type ??
      BRISTOL_TYPES.find((t) => t === route.params?.bristolType) ??
      null
  );
  const [amount, setAmount] = useState<BowelAmount | null>(
    entry?.amount ?? null
  );
  const [colour, setColour] = useState<BowelColour | null>(
    entry?.colour ?? null
  );
  const [urgency, setUrgency] = useState<number | null>(entry?.urgency ?? null);
  const [pain, setPain] = useState<number | null>(entry?.pain ?? null);
  const [straining, setStraining] = useState(entry?.straining ?? 0);
  const [flags, setFlags] = useState<Record<Flag, boolean>>({
    incomplete: entry?.incomplete ?? false,
    blood: entry?.blood ?? false,
    mucus: entry?.mucus ?? false,
  });
  const [durationText, setDurationText] = useState(
    entry?.duration_seconds != null
      ? formatRaceTime(entry.duration_seconds)
      : ''
  );
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const { logMovement, updateMovement } = useBowelMutations();

  // The widget's link reaches here even while the feature is off.
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const featureChoice = useSetMobileFeatureChoice();
  const isOff = !isFeatureOn('bowelTracking');

  const duration = filledSeconds(durationText) || null;
  const durationTooLong = (duration ?? 0) > BOWEL_MAX_DURATION_SECONDS;
  const canSave = !isOff && !durationTooLong && !isSubmitting;

  const flagLabels: Record<Flag, string> = {
    incomplete: t('bowel.fields.incomplete', { defaultValue: 'Incomplete' }),
    blood: t('bowel.fields.blood', { defaultValue: 'Blood' }),
    mucus: t('bowel.fields.mucus', { defaultValue: 'Mucus' }),
  };

  const handleSubmit = async () => {
    if (!canSave) return;
    const details = {
      bristol_type: type,
      amount,
      colour,
      urgency,
      pain,
      straining,
      duration_seconds: duration,
      notes: notes.trim() || null,
      ...flags,
    };
    setIsSubmitting(true);
    try {
      if (entry) {
        await updateMovement(entry, {
          ...details,
          // An untouched time keeps its seconds.
          ...(time !== initialTime && {
            // The time shown is on the movement's own date here, which travel
            // can leave a day away from the day it is filed under.
            occurred_at: bowelDateTime(
              utcToLocalDateTimeInput(entry.occurred_at, timezone).slice(0, 10),
              time,
              timezone
            ),
          }),
        });
      } else {
        await logMovement({
          ...details,
          entry_date: date,
          occurred_at: bowelDateTime(date, time, timezone),
        });
      }
      if (navigation.isFocused()) navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('bowel.errors.save', {
          defaultValue: 'Could not save the entry.',
        }),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const title = entry
    ? t('bowel.dialog.editTitle', { defaultValue: 'Edit entry' })
    : t('bowel.dialog.createTitle', { defaultValue: 'Log a bowel movement' });

  const header = useScreenHeader({
    topInset: 'android-only',
    title,
    nativeTitle: title,
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      disabled: isSubmitting,
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: [
      {
        kind: 'primary',
        label: t('common.save', { defaultValue: 'Save' }),
        onPress: handleSubmit,
        busy: isSubmitting,
        disabled: !canSave,
        placement: 'native-only',
        identifier: 'bowel-log-save',
      },
    ],
  });

  if (isOff) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <FeatureOffView
          title={t('featureSettings.off.title', {
            defaultValue: '{{name}} is turned off',
            name: t('bowel.title', { defaultValue: 'Bowel movements' }),
          })}
          turnOnDisabled={
            featureChoice.state !== 'ready' || featureChoice.isPending
          }
          onTurnOn={() => featureChoice.setFeatureOn('bowelTracking', true)}
          onOpenFeatures={() => navigation.navigate('FeatureSettings')}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      {header}

      <KeyboardAwareScrollView
        contentContainerClassName="px-4 pt-4"
        contentContainerStyle={{
          paddingBottom: usesNativeHeader ? insets.bottom + 24 : 24,
        }}
        bottomOffset={80}
        keyboardShouldPersistTaps="handled"
      >
        <FieldTitle
          icon="shapes"
          title={t('bowel.fields.type', { defaultValue: 'Type' })}
          className="mb-2"
        />
        <View className="mb-3">
          <BristolPicker
            value={type}
            onPick={(picked) => setType(type === picked ? null : picked)}
          />
        </View>

        <SettingsRowGroup>
          <SettingsRow
            title={t('bowel.fields.time', { defaultValue: 'Time' })}
            onPress={() => timeSheetRef.current?.present()}
            rightAccessory={
              <Text className="text-base text-text-secondary">
                {formatLocalizedTimeOfDay(
                  time,
                  undefined,
                  preferences?.time_format
                )}
              </Text>
            }
          />
        </SettingsRowGroup>

        <Chips
          icon="scale"
          glyphOf={(option) => (
            <AmountDot step={BOWEL_AMOUNTS.indexOf(option)} />
          )}
          title={t('bowel.fields.amount', { defaultValue: 'Amount' })}
          options={BOWEL_AMOUNTS}
          value={amount}
          labelOf={(option) => amountLabel(option, t)}
          onChange={setAmount}
        />
        <Chips
          icon="shapes"
          title={t('bowel.fields.colour', { defaultValue: 'Colour' })}
          options={BOWEL_COLOURS}
          value={colour}
          labelOf={(option) => colourLabel(option, t)}
          glyphOf={(option) => (
            <View
              className="w-4 h-4 rounded-full border border-text-secondary"
              style={{ backgroundColor: BOWEL_COLOUR_SWATCHES[option] }}
            />
          )}
          onChange={setColour}
        />
        <Chips<number>
          icon="timer"
          glyphOf={(option) => <LevelBars level={option} max={3} />}
          title={t('bowel.fields.urgency', { defaultValue: 'Urgency' })}
          options={BOWEL_URGENCY_LEVELS}
          value={urgency}
          labelOf={(option) => urgencyLabel(option, t)}
          onChange={setUrgency}
        />
        <Chips<number>
          icon="exercise-weights"
          glyphOf={(option) => <LevelBars level={option} max={2} />}
          title={t('bowel.fields.straining', { defaultValue: 'Straining' })}
          options={BOWEL_STRAINING_LEVELS}
          value={straining}
          labelOf={(option) => strainingLabel(option, t)}
          onChange={(value) => setStraining(value ?? 0)}
        />
        <Chips<number>
          icon="alert-circle"
          title={t('bowel.fields.pain', { defaultValue: 'Pain (0-10)' })}
          options={PAIN_VALUES}
          value={pain}
          labelOf={(option) => formatLocalizedNumber(option)}
          onChange={setPain}
        />

        <SettingsRowGroup>
          {FLAGS.map((flag) => (
            <SettingsRow
              key={flag}
              title={flagLabels[flag]}
              icon={FLAG_ICONS[flag]}
              rightAccessory={
                <Switch
                  value={flags[flag]}
                  onValueChange={(value) =>
                    setFlags((current) => ({ ...current, [flag]: value }))
                  }
                  accessibilityLabel={flagLabels[flag]}
                />
              }
            />
          ))}
        </SettingsRowGroup>

        {needsBowelWarning({ blood: flags.blood, colour }) && (
          <View className="mb-4">
            <BowelWarning />
          </View>
        )}

        <FieldTitle
          icon="clock"
          title={t('bowel.fields.duration', {
            defaultValue: 'Time spent (m:ss)',
          })}
          className="mb-1"
        />
        <FormInput
          value={durationText}
          onChangeText={(text) => setDurationText(fillMinutesSeconds(text))}
          keyboardType="number-pad"
          placeholder="0:00"
          accessibilityLabel={t('bowel.fields.duration', {
            defaultValue: 'Time spent (m:ss)',
          })}
        />
        {durationTooLong && (
          <Text className="text-xs text-danger mt-1">
            {t('bowel.durationTooLong', { defaultValue: 'At most 4 hours.' })}
          </Text>
        )}

        <FieldTitle
          icon="document-text"
          title={t('bowel.fields.notes', { defaultValue: 'Notes' })}
          className="mt-3 mb-1"
        />
        <FormInput
          value={notes}
          onChangeText={setNotes}
          maxLength={2000}
          multiline
          numberOfLines={3}
          accessibilityLabel={t('bowel.fields.notes', {
            defaultValue: 'Notes',
          })}
        />
      </KeyboardAwareScrollView>

      {!usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSubmit}
          busy={isSubmitting}
          disabled={!canSave}
        />
      )}

      <TimeSheet ref={timeSheetRef} value={time} onSelectTime={setTime} />
    </View>
  );
};

/**
 * Logs a movement with its details, or edits one. Every detail is optional.
 * A widget link can reach the screen while it is already open, which only
 * swaps the params, so a different entry, day or type starts a fresh form.
 */
const BowelLogScreen: React.FC<Props> = (props) => {
  const params = props.route.params;
  return (
    <BowelLogForm
      key={[params?.entry?.id, params?.date, params?.bristolType].join('|')}
      {...props}
    />
  );
};

export default BowelLogScreen;
