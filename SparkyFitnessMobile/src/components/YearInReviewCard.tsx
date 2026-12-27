import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCSSVariable } from 'uniwind';
import { isYearInReviewPromoted, yearInReviewYear } from '@workspace/shared';
import { useToday } from '../hooks/useDeviceClock';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useProfile } from '../hooks/useProfile';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackParamList } from '../types/navigation';
import Icon from './Icon';

/** The Dashboard's offer of Year in Review, Dec 26 to Jan 15, until dismissed. */
export default function YearInReviewCard() {
  const today = useToday();
  return isYearInReviewPromoted(today) ? (
    <Offer year={yearInReviewYear(today)} />
  ) : null;
}

function Offer({ year }: { year: number }) {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isEnabled } = useMobileFeatures();
  const { profile } = useProfile();
  const userId = profile?.id;
  const dismissedYear = useAppPreferencesStore((s) =>
    userId ? s.yearInReviewDismissed[userId] : undefined
  );
  const dismiss = useAppPreferencesStore((s) => s.setYearInReviewDismissed);
  const [textMuted, gold] = useCSSVariable([
    '--color-text-muted',
    '--color-pr',
  ]) as [string, string];

  if (!userId || dismissedYear === year || !isEnabled('seasonal')) return null;

  return (
    <Pressable
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm flex-row items-center"
      accessibilityRole="button"
      onPress={() => navigation.navigate('YearInReview')}
      testID="year-in-review-card"
    >
      <Icon name="sparkles" size={20} color={gold} />
      <View className="flex-1 mx-3">
        <Text className="text-base font-semibold text-text-primary">
          {t('yearInReview.cardTitle', {
            year,
            defaultValue: 'Your {{year}} in review',
          })}
        </Text>
        <Text className="text-sm text-text-secondary">
          {t('yearInReview.cardHint', { defaultValue: 'Tap to view' })}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('yearInReview.dismiss', {
          defaultValue: 'Dismiss',
        })}
        hitSlop={12}
        onPress={() => dismiss(userId, year)}
        testID="year-in-review-dismiss"
      >
        <Icon name="close" size={16} color={textMuted} />
      </Pressable>
    </Pressable>
  );
}
