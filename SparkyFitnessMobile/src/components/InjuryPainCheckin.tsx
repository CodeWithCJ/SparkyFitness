import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  CHECKIN_MOMENTS,
  PAIN_LEVELS,
  type CheckinMoment,
  type Injury,
} from '@workspace/shared';
import { useAddInjuryCheckin } from '../hooks/useInjuries';
import { injuryName, momentLabel } from '../utils/injuryLabels';

const chip = (selected: boolean) =>
  `rounded-lg border px-3 py-2 ${
    selected ? 'border-accent-primary bg-raised' : 'border-border'
  }`;

/** Pick when, then tap a number: the tap saves. */
const InjuryPainCheckin: React.FC<{ injury: Injury; date: string }> = ({
  injury,
  date,
}) => {
  const { t } = useTranslation();
  const add = useAddInjuryCheckin();
  const [moment, setMoment] = useState<CheckinMoment>('after');
  const [savedRating, setSavedRating] = useState<{
    injuryId: string;
    date: string;
    moment: CheckinMoment;
    pain: number;
  } | null>(null);
  // A rating counts as saved only for the injury, day and time it was saved for.
  const saved =
    savedRating &&
    savedRating.injuryId === injury.id &&
    savedRating.date === date &&
    savedRating.moment === moment
      ? savedRating.pain
      : null;

  const rate = (pain: number) => {
    setSavedRating(null);
    add.mutate(
      { injuryId: injury.id, body: { moment, pain, entry_date: date } },
      {
        onSuccess: () =>
          setSavedRating({ injuryId: injury.id, date, moment, pain }),
        onError: () =>
          Toast.show({
            type: 'error',
            text1: t('injuries.saveFailed', { defaultValue: 'Could not save' }),
          }),
      }
    );
  };

  return (
    <View className="gap-2">
      <Text className="text-base font-semibold text-text-primary">
        {t('injuries.howWas', {
          defaultValue: 'How was your {{injury}}?',
          injury: injuryName(t, injury),
        })}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {CHECKIN_MOMENTS.map((option) => (
          <Pressable
            key={option}
            onPress={() => setMoment(option)}
            className={chip(option === moment)}
            accessibilityRole="button"
            accessibilityState={{ selected: option === moment }}
          >
            <Text className="text-sm text-text-primary">
              {momentLabel(t, option)}
            </Text>
          </Pressable>
        ))}
      </View>
      <View className="flex-row flex-wrap gap-2">
        {PAIN_LEVELS.map((level) => (
          <Pressable
            key={level}
            onPress={() => rate(level)}
            disabled={add.isPending}
            className={`${chip(saved === level)} min-w-11 items-center`}
            accessibilityRole="button"
            accessibilityLabel={t('injuries.rate', {
              defaultValue: 'Pain {{pain}} of 10',
              pain: level,
            })}
          >
            <Text className="text-base text-text-primary">{level}</Text>
          </Pressable>
        ))}
      </View>
      <Text className="text-xs text-text-muted">
        {saved === null
          ? t('injuries.scaleHint', {
              defaultValue: '0 is no pain, 10 is the worst.',
            })
          : t('injuries.saved', {
              defaultValue: 'Saved: {{pain}} of 10',
              pain: saved,
            })}
      </Text>
    </View>
  );
};

export default InjuryPainCheckin;
