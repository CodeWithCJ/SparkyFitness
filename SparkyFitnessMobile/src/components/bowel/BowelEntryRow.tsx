import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  type BowelContext,
  type BowelMovementResponse,
  type BristolType,
} from '@workspace/shared';
import Icon from '../Icon';
import { isPendingEntryId } from '../../offline/foodEntryHandOver';
import { formatLocalizedNumber } from '../../localization';
import { bowelDetails, bowelTime, bowelTypeTitle } from '../../utils/bowel';
import { BristolDrawing } from './BristolDrawing';

interface Props {
  entry: BowelMovementResponse;
  timezone: string;
  timeFormat: Parameters<typeof bowelTime>[2];
  onEdit: () => void;
  onDelete: () => void;
  /** Undefined until the person opens "Around this time". */
  /** Why there is no context yet, while there is none. */
  contextStatus?: 'loading' | 'error';
  onRetryContext?: () => void;
  context?: BowelContext;
  expanded: boolean;
  onToggleContext: () => void;
}

function contextLines(
  context: BowelContext,
  t: ReturnType<typeof useTranslation>['t']
): string[] {
  const lines = context.days.map((day) => {
    const parts = [
      ...day.foods,
      day.water_ml
        ? t('bowel.context.water', {
            defaultValue: '{{litres}} L water',
            litres: formatLocalizedNumber(Math.round(day.water_ml / 100) / 10),
          })
        : null,
      day.fibre_g != null
        ? t('bowel.context.fibre', {
            defaultValue: '{{grams}} g fibre',
            grams: formatLocalizedNumber(Math.round(day.fibre_g)),
          })
        : null,
      ...day.workouts,
    ].filter(Boolean);
    const label =
      day.label === 'day_of'
        ? t('bowel.context.dayOf', { defaultValue: 'That day' })
        : t('bowel.context.dayBefore', { defaultValue: 'Day before' });
    return `${label}: ${
      parts.join(', ') ||
      t('bowel.context.nothing', { defaultValue: 'Nothing logged' })
    }`;
  });
  if (context.sleep_minutes != null) {
    lines.push(
      t('bowel.context.sleep', {
        defaultValue: 'Sleep before: {{hours}} h {{minutes}} m',
        hours: formatLocalizedNumber(Math.floor(context.sleep_minutes / 60)),
        minutes: formatLocalizedNumber(context.sleep_minutes % 60),
      })
    );
  }
  if (context.medications.length > 0) {
    lines.push(
      `${t('bowel.context.medications', {
        defaultValue: 'Medication in the 24 h before:',
      })} ${context.medications
        .map((m) => [m.name, m.dose].filter(Boolean).join(' '))
        .join(', ')}`
    );
  }
  return lines;
}

export const BowelEntryRow: React.FC<Props> = ({
  entry,
  timezone,
  timeFormat,
  onEdit,
  onDelete,
  context,
  contextStatus,
  onRetryContext,
  expanded,
  onToggleContext,
}) => {
  const { t } = useTranslation();
  const [textMuted, accentPrimary] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];
  return (
    <View className="px-4 py-3">
      <Pressable
        onPress={onEdit}
        accessibilityRole="button"
        className="flex-row items-center gap-3"
        testID="bowel-entry"
      >
        {entry.bristol_type != null && (
          <BristolDrawing type={entry.bristol_type as BristolType} width={96} />
        )}
        <View className="flex-1">
          <Text className="text-base text-text-primary font-medium">
            {bowelTypeTitle(entry.bristol_type, t)}
          </Text>
          <Text className="text-xs text-text-muted mt-0.5">
            {[
              bowelTime(entry.occurred_at, timezone, timeFormat),
              ...bowelDetails(entry, t),
            ].join(' · ')}
          </Text>
          {entry.notes ? (
            <Text className="text-xs text-text-secondary mt-0.5">
              {entry.notes}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={onDelete}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.delete', { defaultValue: 'Delete' })}
          className="p-2"
        >
          <Icon name="trash" size={18} color={textMuted} />
        </Pressable>
        <Icon name="chevron-forward" size={14} color={accentPrimary} />
      </Pressable>
      {/* The server knows nothing of an entry still waiting to upload. */}
      {isPendingEntryId(entry.id) ? null : (
        <Pressable
          onPress={onToggleContext}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="mt-1"
        >
          <Text className="text-xs font-medium text-accent-primary">
            {t('bowel.context.title', { defaultValue: 'Around this time' })}
          </Text>
        </Pressable>
      )}
      {expanded && context
        ? contextLines(context, t).map((line) => (
            <Text key={line} className="text-xs text-text-secondary mt-1">
              {line}
            </Text>
          ))
        : null}
      {expanded && !context && contextStatus === 'loading' ? (
        <Text className="text-xs text-text-muted mt-1">
          {t('bowel.context.loading', { defaultValue: 'Loading…' })}
        </Text>
      ) : null}
      {expanded && !context && contextStatus === 'error' ? (
        <Pressable
          onPress={onRetryContext}
          accessibilityRole="button"
          className="mt-1"
        >
          <Text className="text-xs text-icon-danger">
            {t('bowel.context.error', {
              defaultValue: 'Could not load this. Tap to retry.',
            })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
};
