import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isInjuryOpen } from '@workspace/shared';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import InjurySafetyNote from '../components/InjurySafetyNote';
import { useInjuries } from '../hooks/useInjuries';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { formatDateWithYear } from '../utils/dayLabel';
import { injuryName } from '../utils/injuryLabels';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'Injuries'>;

/** Every injury, open ones first. */
const InjuriesScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { data, isLoading, isError, refetch } = useInjuries();
  useRefetchOnFocus(() => {
    void refetch();
  }, true);
  const records = data ?? [];
  const add = () => navigation.navigate('InjuryForm', {});

  const header = useScreenHeader({
    title: t('injuries.title', { defaultValue: 'Injuries' }),
    left: { kind: 'back' },
    right: [
      {
        kind: 'icon',
        ionicon: 'add-outline',
        sfSymbol: 'plus',
        role: 'primary',
        accessibilityLabel: t('injuries.add', { defaultValue: 'Add injury' }),
        onPress: add,
      },
    ],
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        {isLoading ? (
          <ActivityIndicator />
        ) : isError ? (
          <View className="items-center py-8 gap-3">
            <Text className="text-text-secondary text-base">
              {t('injuries.loadFailed', {
                defaultValue: 'Could not load your injuries.',
              })}
            </Text>
            <Button variant="secondary" onPress={() => void refetch()}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        ) : records.length === 0 ? (
          <View className="items-center py-8 gap-4">
            <Text className="text-text-secondary text-base text-center">
              {t('injuries.empty', {
                defaultValue:
                  'No injuries recorded. Add one to follow how it feels over time.',
              })}
            </Text>
            <Button variant="primary" onPress={add}>
              {t('injuries.add', { defaultValue: 'Add injury' })}
            </Button>
          </View>
        ) : (
          <View className="bg-surface rounded-xl overflow-hidden">
            {records.map((injury, index) => (
              <Pressable
                key={injury.id}
                onPress={() =>
                  navigation.navigate('InjuryDetail', { id: injury.id })
                }
                className={`px-4 py-3.5 flex-row items-center justify-between ${
                  index > 0 ? 'border-t border-border-subtle' : ''
                }`}
                accessibilityRole="button"
              >
                <View className="flex-1 mr-3">
                  <Text className="text-base font-semibold text-text-primary">
                    {injuryName(t, injury)}
                  </Text>
                  <Text className="text-sm text-text-muted">
                    {isInjuryOpen(injury)
                      ? t('injuries.status.open', { defaultValue: 'Open' })
                      : t('injuries.status.recovered', {
                          defaultValue: 'Recovered',
                        })}
                    {injury.latest_checkin
                      ? ` · ${t('injuries.lastRating', {
                          defaultValue: 'Last {{pain}} of 10 on {{date}}',
                          pain: injury.latest_checkin.pain,
                          date: formatDateWithYear(
                            injury.latest_checkin.entry_date
                          ),
                        })}`
                      : ''}
                  </Text>
                </View>
                <Icon name="chevron-forward" size={18} />
              </Pressable>
            ))}
          </View>
        )}
        <InjurySafetyNote />
      </ScrollView>
    </View>
  );
};

export default InjuriesScreen;
