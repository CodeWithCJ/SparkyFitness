import React, { useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  INJURY_AREAS,
  INJURY_LIMITS,
  INJURY_SIDES,
  injuryAreaHasSide,
  type InjuryArea,
  type InjurySide,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import InjurySafetyNote from '../components/InjurySafetyNote';
import { useToday } from '../hooks/useDeviceClock';
import { useSaveInjury } from '../hooks/useInjuries';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { accountGeneration } from '../offline/accountGeneration';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { formatDateLabel } from '../utils/dateUtils';
import { areaLabel, sideLabel } from '../utils/injuryLabels';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'InjuryForm'>;

const INPUT_CLASS =
  'bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary';
const SIDED = INJURY_SIDES.filter((side) => side !== 'none');

/** Add an injury, or edit the one passed as `injury`. */
const InjuryFormScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const injury = route.params?.injury ?? null;
  const save = useSaveInjury();
  const today = useToday();
  const dateRef = useRef<CalendarSheetRef>(null);
  // The account this form was opened under; a draft never moves to another.
  const openedUnder = useRef(accountGeneration());

  const [area, setArea] = useState<InjuryArea>(injury?.area ?? 'calf');
  const [side, setSide] = useState<InjurySide>(
    injury && injury.side !== 'none' ? injury.side : 'left'
  );
  const [startedOn, setStartedOn] = useState(injury?.started_on ?? today);
  const [feeling, setFeeling] = useState(injury?.feeling ?? '');
  const [advice, setAdvice] = useState(injury?.advice ?? '');
  const [note, setNote] = useState(injury?.note ?? '');

  const handleSave = async () => {
    if (save.isPending) return;
    if (openedUnder.current !== accountGeneration()) {
      navigation.goBack();
      return;
    }
    try {
      await save.mutateAsync({
        id: injury?.id,
        body: {
          area,
          side: injuryAreaHasSide(area) ? side : 'none',
          started_on: startedOn,
          feeling: feeling.trim() || null,
          advice: advice.trim() || null,
          note: note.trim() || null,
        },
      });
      navigation.goBack();
    } catch {
      Toast.show({
        type: 'error',
        text1: t('injuries.saveFailed', { defaultValue: 'Could not save' }),
      });
    }
  };

  const header = useScreenHeader({
    title: injury
      ? t('injuries.edit', { defaultValue: 'Edit injury' })
      : t('injuries.add', { defaultValue: 'Add injury' }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: [
      {
        kind: 'primary',
        label: t('common.save', { defaultValue: 'Save' }),
        onPress: handleSave,
        busy: save.isPending,
        placement: 'native-only',
        identifier: 'injury-save',
      },
    ],
  });

  const label = (text: string) => (
    <Text className="text-text-secondary text-sm font-medium">{text}</Text>
  );

  const chips = <T extends string>(
    options: readonly T[],
    selected: T,
    text: (option: T) => string,
    onSelect: (option: T) => void
  ) => (
    <View className="flex-row flex-wrap gap-2">
      {options.map((option) => (
        <Pressable
          key={option}
          onPress={() => onSelect(option)}
          className={`rounded-lg border px-3 py-2 ${
            option === selected
              ? 'border-accent-primary bg-raised'
              : 'border-border'
          }`}
          accessibilityRole="button"
          accessibilityState={{ selected: option === selected }}
        >
          <Text className="text-sm text-text-primary">{text(option)}</Text>
        </Pressable>
      ))}
    </View>
  );

  const input = (
    text: string,
    value: string,
    onChangeText: (next: string) => void,
    maxLength: number
  ) => (
    <View className="gap-1.5">
      {label(text)}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={textMuted}
        maxLength={maxLength}
        multiline
        textAlignVertical="top"
        className={INPUT_CLASS}
        accessibilityLabel={text}
      />
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 px-4 py-3"
        contentContainerClassName="gap-4 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        <InjurySafetyNote />
        <View className="gap-1.5">
          {label(t('injuries.fields.area', { defaultValue: 'Area' }))}
          {chips(INJURY_AREAS, area, (option) => areaLabel(t, option), setArea)}
        </View>
        {injuryAreaHasSide(area) ? (
          <View className="gap-1.5">
            {label(t('injuries.fields.side', { defaultValue: 'Side' }))}
            {chips(SIDED, side, (option) => sideLabel(t, option), setSide)}
          </View>
        ) : null}
        <View className="gap-1.5">
          {label(t('injuries.fields.started', { defaultValue: 'Started on' }))}
          <TouchableOpacity
            onPress={() => dateRef.current?.present()}
            className={INPUT_CLASS}
            accessibilityRole="button"
          >
            <Text className="text-base text-text-primary">
              {formatDateLabel(
                startedOn,
                t,
                i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US'
              )}
            </Text>
          </TouchableOpacity>
        </View>
        {input(
          t('injuries.fields.feeling', {
            defaultValue: 'What it feels like (optional)',
          }),
          feeling,
          setFeeling,
          INJURY_LIMITS.feeling
        )}
        {input(
          t('injuries.fields.advice', {
            defaultValue: 'Advice from a professional (optional)',
          }),
          advice,
          setAdvice,
          INJURY_LIMITS.advice
        )}
        {input(
          t('injuries.fields.note', { defaultValue: 'Note (optional)' }),
          note,
          setNote,
          INJURY_LIMITS.note
        )}
      </ScrollView>
      {!usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSave}
          busy={save.isPending}
          disabled={save.isPending}
        />
      )}
      <CalendarSheet
        ref={dateRef}
        selectedDate={startedOn}
        maxDate={today}
        onSelectDate={(day) => {
          setStartedOn(day);
          dateRef.current?.dismiss();
        }}
      />
    </View>
  );
};

export default InjuryFormScreen;
