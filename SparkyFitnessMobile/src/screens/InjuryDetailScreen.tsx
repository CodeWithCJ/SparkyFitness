import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { PAIN_MAX, isInjuryOpen } from '@workspace/shared';
import Button from '../components/ui/Button';
import InjuryPainCheckin from '../components/InjuryPainCheckin';
import InjurySafetyNote from '../components/InjurySafetyNote';
import { useToday } from '../hooks/useDeviceClock';
import {
  useDeleteInjury,
  useDeleteInjuryCheckin,
  useInjury,
  useSaveInjury,
} from '../hooks/useInjuries';
import { usePreferences } from '../hooks/usePreferences';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatLocalizedNumber, useAppLocale } from '../localization/i18n';
import { formatDateWithYear } from '../utils/dayLabel';
import { injuryName, momentLabel } from '../utils/injuryLabels';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'InjuryDetail'>;

const METERS_PER_MILE = 1609.344;
const RECENT_RATINGS = 14;

/** A week's first day as a short, locale-aware month and day. */
const weekLabel = (day: string, locale: string): string =>
  new Date(`${day}T12:00:00`).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
  });

/** A labelled horizontal bar; the value is always written out beside it. */
const Bar: React.FC<{
  label: string;
  value: string;
  fraction: number;
}> = ({ label, value, fraction }) => (
  <View className="flex-row items-center gap-2" accessible>
    <Text className="w-16 text-xs text-text-muted">{label}</Text>
    <View className="flex-1 h-2 rounded-full bg-raised overflow-hidden">
      <View
        className="h-2 rounded-full bg-accent-primary"
        style={{ width: `${Math.round(Math.min(1, fraction) * 100)}%` }}
      />
    </View>
    <Text className="w-16 text-right text-xs text-text-primary">{value}</Text>
  </View>
);

const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <View className="bg-surface rounded-xl p-4 gap-2">
    {title ? (
      <Text className="text-base font-bold text-text-primary">{title}</Text>
    ) : null}
    {children}
  </View>
);

/** One injury: advice first, then the rating, pain and training over time. */
const InjuryDetailScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const insets = useSafeAreaInsets();
  const today = useToday();
  const { data: injury, isLoading, refetch } = useInjury(route.params.id);
  const { preferences } = usePreferences();
  const save = useSaveInjury();
  const remove = useDeleteInjury();
  const removeRating = useDeleteInjuryCheckin();
  const miles = preferences?.default_distance_unit === 'miles';

  const failed = () =>
    Toast.show({
      type: 'error',
      text1: t('injuries.saveFailed', { defaultValue: 'Could not save' }),
    });

  const confirmDelete = () =>
    Alert.alert(
      t('injuries.delete', { defaultValue: 'Delete injury' }),
      t('injuries.deleteConfirm', {
        defaultValue: 'This removes the injury and all its ratings.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            remove.mutate(route.params.id, {
              onSuccess: () => navigation.goBack(),
              onError: failed,
            }),
        },
      ]
    );

  const confirmDeleteRating = (checkin: { id: string; entry_date: string }) =>
    Alert.alert(
      t('injuries.deleteRating', { defaultValue: 'Delete rating' }),
      t('injuries.deleteRatingConfirm', {
        defaultValue: 'This removes the rating from {{date}}.',
        date: formatDateWithYear(checkin.entry_date),
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            removeRating.mutate(
              { injuryId: route.params.id, checkinId: checkin.id },
              { onError: failed }
            ),
        },
      ]
    );

  const header = useScreenHeader({
    title: injury
      ? injuryName(t, injury)
      : t('injuries.title', { defaultValue: 'Injuries' }),
    left: { kind: 'back' },
    right: injury
      ? [
          {
            kind: 'menu',
            accessibilityLabel: t('injuries.moreActions', {
              defaultValue: 'More actions',
            }),
            items: [
              {
                label: t('injuries.edit', { defaultValue: 'Edit injury' }),
                sfSymbol: 'pencil',
                icon: 'pencil',
                onPress: () => navigation.navigate('InjuryForm', { injury }),
              },
              {
                label: t('injuries.delete', { defaultValue: 'Delete injury' }),
                sfSymbol: 'trash',
                icon: 'trash',
                onPress: confirmDelete,
              },
            ],
            identifier: 'injury-menu',
          },
        ]
      : [],
  });

  if (!injury) {
    return (
      <View className="flex-1 bg-background">
        {header}
        {isLoading ? (
          <ActivityIndicator />
        ) : (
          <View className="items-center p-8 gap-3">
            <Text className="text-text-secondary">
              {t('injuries.loadFailed', {
                defaultValue: 'Could not load your injuries.',
              })}
            </Text>
            <Button variant="secondary" onPress={() => void refetch()}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        )}
      </View>
    );
  }

  const open = isInjuryOpen(injury);
  const distance = (km: number) => (miles ? (km * 1000) / METERS_PER_MILE : km);
  const maxRun = Math.max(1, ...injury.weeks.map((w) => distance(w.run_km)));
  const maxSets = Math.max(1, ...injury.weeks.map((w) => w.lifting_sets));
  const ratings = [...injury.checkins].reverse().slice(0, RECENT_RATINGS);

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <Text className="text-sm text-text-muted">
          {injury.recovered_on
            ? t('injuries.range', {
                defaultValue: '{{from}} to {{to}}',
                from: injury.started_on,
                to: injury.recovered_on,
              })
            : t('injuries.since', {
                defaultValue: 'Since {{date}}',
                date: injury.started_on,
              })}
        </Text>

        {injury.advice ? (
          <Card
            title={t('injuries.adviceTitle', {
              defaultValue: 'Advice you were given',
            })}
          >
            <Text className="text-base text-text-primary">{injury.advice}</Text>
          </Card>
        ) : null}
        {injury.feeling || injury.note ? (
          <Card>
            {injury.feeling ? (
              <Text className="text-base text-text-primary">
                {injury.feeling}
              </Text>
            ) : null}
            {injury.note ? (
              <Text className="text-sm text-text-muted">{injury.note}</Text>
            ) : null}
          </Card>
        ) : null}

        {open ? (
          <Card>
            <InjuryPainCheckin injury={injury} date={today} />
          </Card>
        ) : null}

        <Card title={t('injuries.ratings', { defaultValue: 'Ratings' })}>
          {ratings.length === 0 ? (
            <Text className="text-sm text-text-muted">
              {t('injuries.noRatings', { defaultValue: 'No ratings yet.' })}
            </Text>
          ) : (
            ratings.map((c) => (
              <View key={c.id} className="gap-0.5">
                <View className="flex-row items-center justify-between">
                  <Text className="text-xs text-text-muted">
                    {formatDateWithYear(c.entry_date)} ·{' '}
                    {momentLabel(t, c.moment)}
                  </Text>
                  <Pressable
                    onPress={() => confirmDeleteRating(c)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('injuries.deleteRating', {
                      defaultValue: 'Delete rating',
                    })}
                  >
                    <Text className="text-xs text-text-muted">×</Text>
                  </Pressable>
                </View>
                <Bar
                  label={t('injuries.pain', { defaultValue: 'Pain' })}
                  value={t('injuries.outOfTen', {
                    defaultValue: '{{pain}} of 10',
                    pain: formatLocalizedNumber(c.pain),
                  })}
                  fraction={c.pain / PAIN_MAX}
                />
              </View>
            ))
          )}
        </Card>

        <Card
          title={t('injuries.runChart', {
            defaultValue: 'Running per week ({{unit}})',
            unit: miles ? 'miles' : 'km',
          })}
        >
          {injury.weeks.map((week) => (
            <Bar
              key={week.week_start}
              label={weekLabel(week.week_start, locale)}
              value={formatLocalizedNumber(distance(week.run_km), {
                maximumFractionDigits: 1,
              })}
              fraction={distance(week.run_km) / maxRun}
            />
          ))}
        </Card>
        <Card
          title={t('injuries.liftChart', {
            defaultValue: 'Lifting sets per week',
          })}
        >
          {injury.weeks.map((week) => (
            <Bar
              key={week.week_start}
              label={weekLabel(week.week_start, locale)}
              value={formatLocalizedNumber(week.lifting_sets)}
              fraction={week.lifting_sets / maxSets}
            />
          ))}
          <Text className="text-xs text-text-muted">
            {t('injuries.togetherNote', {
              defaultValue:
                'Shown side by side. A change in pain and training in the same week happened together; that does not show one caused the other.',
            })}
          </Text>
        </Card>

        <Button
          variant={open ? 'primary' : 'secondary'}
          disabled={save.isPending}
          onPress={() =>
            save.mutate(
              {
                id: injury.id,
                body: {
                  recovered_on: open
                    ? today < injury.started_on
                      ? injury.started_on
                      : today
                    : null,
                },
              },
              { onError: failed }
            )
          }
        >
          {open
            ? t('injuries.markRecovered', {
                defaultValue: 'Mark as recovered',
              })
            : t('injuries.reopen', { defaultValue: 'Reopen' })}
        </Button>
        <InjurySafetyNote />
      </ScrollView>
    </View>
  );
};

export default InjuryDetailScreen;
