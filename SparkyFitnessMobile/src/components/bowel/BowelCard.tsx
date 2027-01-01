import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type {
  BowelDaySummaryResponse,
  BowelMovementResponse,
  BristolType,
} from '@workspace/shared';
import Icon from '../Icon';
import type { DashboardNavigation } from '../dashboard/cards/defineDashboardCard';
import { useBowelDay } from '../../hooks/useBowelTracking';
import { usePreferences } from '../../hooks/usePreferences';
import { useDeviceTimezone } from '../../hooks/useDeviceClock';
import { formatLocalizedNumber } from '../../localization';
import { bowelTime, bowelTypeTitle } from '../../utils/bowel';
import { BowelWeekRow } from './BowelWeekRow';
import { BristolDrawing } from './BristolDrawing';

interface Props {
  navigation: DashboardNavigation;
  selectedDate: string;
}

interface ViewProps {
  day: Pick<
    BowelDaySummaryResponse,
    'entries' | 'count' | 'no_movement' | 'week'
  >;
  onPress?: () => void;
  onLog?: () => void;
  sampleHistory?: BowelMovementResponse[];
}

/** The card's picture, also used for the card gallery's example. */
export function BowelCardView({
  day,
  onPress,
  onLog,
  sampleHistory,
}: ViewProps) {
  const { t } = useTranslation();
  const [accentPrimary] = useCSSVariable(['--color-accent-primary']) as [
    string,
  ];
  const { preferences } = usePreferences();
  const timezone = useDeviceTimezone();
  const last = day.entries[0];
  const lastType = last?.bristol_type as BristolType | null | undefined;
  return (
    <Pressable
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm gap-2"
      onPress={onPress}
      accessibilityRole="button"
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-md font-bold text-text-secondary">
          {t('bowel.title', { defaultValue: 'Bowel movements' })}
        </Text>
        <View className="flex-row items-center gap-3">
          <Pressable
            onPress={onLog}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t('bowel.log', { defaultValue: 'Log' })}
          >
            <Icon name="add" size={18} color={accentPrimary} />
          </Pressable>
          <Icon name="chevron-forward" size={14} color={accentPrimary} />
        </View>
      </View>
      <View className="flex-row items-center gap-3">
        <View className="w-24 h-20 items-center justify-center rounded-xl bg-raised">
          {lastType != null ? (
            <BristolDrawing type={lastType} width={84} />
          ) : (
            <Icon name="bowel" size={32} color={accentPrimary} />
          )}
        </View>
        <View className="flex-1">
          <Text className="text-2xl font-bold text-text-primary">
            {day.no_movement
              ? t('bowel.stats.noMovement', { defaultValue: 'No movement' })
              : day.count > 0
                ? t('bowel.card.count', {
                    defaultValue: '{{formattedCount}} movements',
                    count: day.count,
                    formattedCount: formatLocalizedNumber(day.count),
                  })
                : t('bowel.stats.notLogged', { defaultValue: 'Not logged' })}
          </Text>
          {last ? (
            <>
              <Text className="text-sm text-text-secondary">
                {bowelTypeTitle(last.bristol_type, t)}
              </Text>
              <Text className="text-xs text-text-muted">
                {bowelTime(
                  last.occurred_at,
                  timezone,
                  preferences?.time_format
                )}
              </Text>
            </>
          ) : null}
        </View>
      </View>
      <BowelWeekRow
        week={day.week}
        entries={day.entries}
        sampleHistory={sampleHistory}
      />
    </Pressable>
  );
}

/** The selected day's movements, the last one and the last seven days. */
const BowelCard: React.FC<Props> = ({ navigation, selectedDate }) => {
  const { data: day } = useBowelDay(selectedDate);
  if (!day) return null;
  return (
    <BowelCardView
      day={day}
      onPress={() => navigation.navigate('Bowel', { date: selectedDate })}
      onLog={() => navigation.navigate('BowelLog', { date: selectedDate })}
    />
  );
};

export default BowelCard;
