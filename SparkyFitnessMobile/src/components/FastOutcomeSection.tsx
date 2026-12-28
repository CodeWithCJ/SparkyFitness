import { useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  FASTING_DIFFICULTY_MAX,
  FASTING_END_REASONS,
  FASTING_NOTES_MAX_LENGTH,
  FASTING_OUTCOMES,
  type FastingEndReason,
  type FastOutcomeForm,
} from '@workspace/shared';

import Icon from './Icon';
import { fastOutcomeLabels } from '../utils/fastOutcomeLabels';

interface FastOutcomeSectionProps {
  value: FastOutcomeForm;
  onChange: (next: FastOutcomeForm) => void;
  /** Open at first, for an edit that already has answers. */
  defaultOpen?: boolean;
}

const DIFFICULTY_VALUES = Array.from(
  { length: FASTING_DIFFICULTY_MAX + 1 },
  (_, i) => i
);

function Chip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      className={`px-3 py-1.5 rounded-full border ${
        selected
          ? 'bg-accent-primary border-accent-primary'
          : 'bg-background border-border'
      }`}
    >
      <Text
        className={`text-xs font-medium ${
          selected ? 'text-white' : 'text-text-primary'
        }`}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/**
 * Optional "how did it go?" answers for a fast: how it ended, why, how hard it
 * was and a note (#2521). Every answer can be left out or taken back.
 */
export default function FastOutcomeSection({
  value,
  onChange,
  defaultOpen = false,
}: FastOutcomeSectionProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const labels = fastOutcomeLabels(t);
  const set = (patch: Partial<FastOutcomeForm>) =>
    onChange({ ...value, ...patch });

  const toggleSecondary = (reason: FastingEndReason) =>
    set({
      secondaryReasons: value.secondaryReasons.includes(reason)
        ? value.secondaryReasons.filter((r) => r !== reason)
        : [...value.secondaryReasons, reason],
    });

  return (
    <View className="mt-4 rounded-xl border border-border-subtle">
      <TouchableOpacity
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="flex-row items-center justify-between px-3 py-3"
      >
        <Text className="text-base text-text-primary">
          {t('fastingOutcome.title', { defaultValue: 'How did it go?' })}{' '}
          <Text className="text-sm text-text-muted">
            {t('fastingOutcome.optional', { defaultValue: '(optional)' })}
          </Text>
        </Text>
        <Icon
          name={open ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={textMuted}
        />
      </TouchableOpacity>

      {open && (
        <View className="px-3 pb-3 gap-4">
          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide">
              {t('fastingOutcome.outcome', { defaultValue: 'How it ended' })}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {FASTING_OUTCOMES.map((key) => (
                <Chip
                  key={key}
                  label={labels.outcomes[key]}
                  selected={value.outcome === key}
                  onPress={() =>
                    set({ outcome: value.outcome === key ? null : key })
                  }
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide">
              {t('fastingOutcome.reason', {
                defaultValue: 'Main reason for ending',
              })}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {FASTING_END_REASONS.map((key) => (
                <Chip
                  key={key}
                  label={labels.reasons[key]}
                  selected={value.endReason === key}
                  onPress={() =>
                    set({
                      endReason: value.endReason === key ? null : key,
                      secondaryReasons: value.secondaryReasons.filter(
                        (r) => r !== key
                      ),
                    })
                  }
                />
              ))}
            </View>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide">
              {t('fastingOutcome.secondary', {
                defaultValue: 'Also contributed',
              })}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {FASTING_END_REASONS.filter((key) => key !== value.endReason).map(
                (key) => (
                  <Chip
                    key={key}
                    label={labels.reasons[key]}
                    selected={value.secondaryReasons.includes(key)}
                    onPress={() => toggleSecondary(key)}
                  />
                )
              )}
            </View>
          </View>

          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide">
                {t('fastingOutcome.difficulty', {
                  defaultValue: 'How hard was it?',
                })}
              </Text>
              <Text className="text-xs text-text-muted">
                {value.difficulty === null
                  ? t('fastingOutcome.notRated', { defaultValue: 'Not rated' })
                  : t('fastingOutcome.rated', {
                      defaultValue: '{{n}} / {{max}}',
                      n: value.difficulty,
                      max: FASTING_DIFFICULTY_MAX,
                    })}
              </Text>
            </View>
            <View className="flex-row flex-wrap gap-1.5">
              {DIFFICULTY_VALUES.map((n) => (
                <TouchableOpacity
                  key={n}
                  onPress={() =>
                    set({ difficulty: value.difficulty === n ? null : n })
                  }
                  accessibilityRole="button"
                  accessibilityState={{ selected: value.difficulty === n }}
                  accessibilityLabel={t('fastingOutcome.difficultyA11y', {
                    defaultValue: 'Difficulty {{n}}',
                    n,
                  })}
                  className={`w-9 h-9 rounded-lg items-center justify-center border ${
                    value.difficulty === n
                      ? 'bg-accent-primary border-accent-primary'
                      : 'bg-background border-border'
                  }`}
                >
                  <Text
                    className={`text-xs font-semibold ${
                      value.difficulty === n
                        ? 'text-white'
                        : 'text-text-primary'
                    }`}
                  >
                    {n}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text className="text-xs text-text-muted">
              {t('fastingOutcome.difficultyHelp', {
                defaultValue: '0 is easy, 10 is very hard. Tap again to clear.',
              })}
            </Text>
          </View>

          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase text-text-muted tracking-wide">
              {t('fastingOutcome.notes', { defaultValue: 'Note' })}
            </Text>
            <TextInput
              multiline
              value={value.notes}
              onChangeText={(text) => set({ notes: text })}
              maxLength={FASTING_NOTES_MAX_LENGTH}
              accessibilityLabel={t('fastingOutcome.notes', {
                defaultValue: 'Note',
              })}
              placeholderTextColor={textMuted}
              className="bg-background border border-border rounded-xl p-3 text-sm text-text-primary min-h-[64px]"
            />
          </View>
        </View>
      )}
    </View>
  );
}
