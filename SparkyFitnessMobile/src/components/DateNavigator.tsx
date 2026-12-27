import React from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';
import type { IconName } from './Icon';
import {
  formatDateLabel,
  formatDate,
  getDateRelationToToday,
} from '../utils/dateUtils';
import { withAlpha } from '../utils/colors';

interface DateNavigatorProps {
  title?: string;
  selectedDate: string;
  onPreviousDay: () => void;
  onNextDay: () => void;
  onToday: () => void;
  onDatePress?: () => void;
  hideChevrons?: boolean;
  showDateAlways?: boolean;
  skipTopInset?: boolean;
  skipHorizontalPadding?: boolean;
  compact?: boolean;
  reduceBottomPadding?: boolean;
  action?: {
    icon: IconName;
    accessibilityLabel: string;
    onPress: () => void;
  };
  dateControls?: {
    previousDayLabel: string;
    previousDayHint: string;
    nextDayLabel: string;
    nextDayHint: string;
    chooseDateLabel: string;
    chooseDateHint: string;
    goToTodayLabel: string;
    goToTodayHint: string;
  };
}

const DateNavigator: React.FC<DateNavigatorProps> = ({
  title,
  selectedDate,
  onPreviousDay,
  onNextDay,
  onToday,
  onDatePress,
  hideChevrons,
  showDateAlways,
  skipTopInset,
  skipHorizontalPadding,
  compact,
  reduceBottomPadding,
  action,
  dateControls,
}) => {
  // Subscribe to the reactive app language so the date label re-localizes
  // immediately on a runtime PL <-> EN switch without an app restart.
  const { t, i18n } = useTranslation();
  const locale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const resolvedDateControls = dateControls ?? {
    previousDayLabel: t('familyDiary.previousDay', {
      defaultValue: 'Previous day',
    }),
    previousDayHint: t('familyDiary.previousDayHint', {
      defaultValue: 'Shows the previous day',
    }),
    nextDayLabel: t('familyDiary.nextDay', { defaultValue: 'Next day' }),
    nextDayHint: t('familyDiary.nextDayHint', {
      defaultValue: 'Shows the next day',
    }),
    chooseDateLabel: t('familyDiary.chooseDate', {
      defaultValue: 'Choose date',
    }),
    chooseDateHint: t('familyDiary.chooseDateHint', {
      defaultValue: 'Opens the date picker',
    }),
    goToTodayLabel: t('familyDiary.goToToday', {
      defaultValue: 'Go to today',
    }),
    goToTodayHint: t('familyDiary.goToTodayHint', {
      defaultValue: 'Returns to today',
    }),
  };
  const insets = useSafeAreaInsets();
  const secondaryTextColor = useCSSVariable('--color-text-secondary') as string;
  const primaryTextColor = useCSSVariable('--color-text-primary') as string;
  const datePastColor =
    (useCSSVariable('--color-date-past') as string) || '#f97316';
  const dateFutureColor =
    (useCSSVariable('--color-date-future') as string) || '#0ea5e9';

  const dateRelation = getDateRelationToToday(selectedDate);
  const dateTextColor =
    dateRelation === 'past'
      ? datePastColor
      : dateRelation === 'future'
        ? dateFutureColor
        : primaryTextColor;

  const pillContainerStyle =
    dateRelation === 'past'
      ? {
          backgroundColor: withAlpha(datePastColor, 0.12),
          borderColor: withAlpha(datePastColor, 0.35),
          borderWidth: 1,
        }
      : dateRelation === 'future'
        ? {
            backgroundColor: withAlpha(dateFutureColor, 0.12),
            borderColor: withAlpha(dateFutureColor, 0.35),
            borderWidth: 1,
          }
        : {
            borderColor: 'transparent',
            borderWidth: 1,
          };

  const dateLabel = showDateAlways
    ? formatDate(selectedDate, locale)
    : formatDateLabel(selectedDate, t, locale);

  const paddingTop = compact ? 0 : skipTopInset ? 16 : insets.top + 16;
  const hasHeader = Boolean(title) || Boolean(action);

  return (
    <View
      style={{ paddingTop, paddingHorizontal: skipHorizontalPadding ? 0 : 16 }}
      className={`flex-row items-center ${
        hasHeader ? 'justify-between' : 'justify-end'
      } ${compact ? 'pb-0' : reduceBottomPadding ? 'pb-2.5' : 'pb-5'}`}
    >
      {hasHeader ? (
        <View className="flex-row items-center">
          {title ? (
            <Text className="text-2xl font-bold text-text-primary">
              {title}
            </Text>
          ) : null}
          {action ? (
            <TouchableOpacity
              onPress={action.onPress}
              accessibilityRole="button"
              accessibilityLabel={action.accessibilityLabel}
              className="ml-2 items-center justify-center"
              style={{ width: 44, height: 44 }}
            >
              <Icon name={action.icon} size={22} color={primaryTextColor} />
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row items-center">
        {!hideChevrons && (
          <TouchableOpacity
            onPress={onPreviousDay}
            accessibilityRole="button"
            accessibilityLabel={resolvedDateControls.previousDayLabel}
            accessibilityHint={resolvedDateControls.previousDayHint}
            className="items-center justify-center"
            style={{ minWidth: 44, minHeight: 44 }}
          >
            <Icon name="chevron-back" size={18} color={secondaryTextColor} />
          </TouchableOpacity>
        )}
        <TouchableOpacity
          onPress={onDatePress ?? onToday}
          accessibilityRole="button"
          accessibilityLabel={
            onDatePress
              ? resolvedDateControls.chooseDateLabel
              : resolvedDateControls.goToTodayLabel
          }
          accessibilityHint={
            onDatePress
              ? resolvedDateControls.chooseDateHint
              : resolvedDateControls.goToTodayHint
          }
          className="flex-row items-center justify-center px-2.5 py-1 rounded-full"
          style={[{ minWidth: 44, minHeight: 44 }, pillContainerStyle]}
        >
          <Text
            style={{ color: dateTextColor }}
            className="text-lg font-medium"
          >
            {dateLabel}
          </Text>
          {onDatePress && (
            <Icon
              name="chevron-down"
              size={14}
              color={dateTextColor}
              style={{ marginLeft: 4 }}
            />
          )}
        </TouchableOpacity>
        {!hideChevrons && (
          <TouchableOpacity
            onPress={onNextDay}
            accessibilityRole="button"
            accessibilityLabel={resolvedDateControls.nextDayLabel}
            accessibilityHint={resolvedDateControls.nextDayHint}
            className="items-center justify-center"
            style={{ minWidth: 44, minHeight: 44 }}
          >
            <Icon name="chevron-forward" size={18} color={secondaryTextColor} />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
};

export default DateNavigator;
