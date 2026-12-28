import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import type { JournalEntryResponse } from '@workspace/shared';
import { useDailySummary } from '../../hooks/useDailySummary';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { energyUnitLabel, roundedEnergy } from '../../utils/energyUnit';

function formatWater(ml: number): string {
  if (ml >= 1000) return `${(ml / 1000).toFixed(1)} L`;
  return `${Math.round(ml)} ml`;
}

/**
 * Read-only view of what was logged on an entry's day, built from the existing
 * diary data (not stored with the entry). Skipped when the daily summary API
 * fails, so the journal entry itself always shows.
 */
export function JournalYourDay({
  entry,
  enabled = true,
}: {
  entry: Pick<JournalEntryResponse, 'entry_date'>;
  enabled?: boolean;
}) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { summary, isError } = useDailySummary({
    date: entry.entry_date,
    enabled,
  });
  if (isError || !summary) return null;

  const eaten = Math.round(roundedEnergy(summary.caloriesConsumed, energyUnit));
  const goal = Math.round(roundedEnergy(summary.calorieGoal, energyUnit));
  const sessions = summary.exerciseEntries.length;
  const water = summary.waterConsumed;
  const hasAnything = eaten > 0 || sessions > 0 || water > 0;

  return (
    <View className="rounded-xl border border-border-subtle bg-raised p-4">
      <Text className="text-sm font-semibold text-text-primary">
        {t('journal.yourDay.title', { defaultValue: 'Your day' })}
      </Text>
      <Text className="mt-1 text-xs text-text-muted">
        {t('journal.yourDay.hint', {
          defaultValue: 'A snapshot of what you logged on this date.',
        })}
      </Text>
      {hasAnything ? (
        <View className="mt-3 gap-1.5">
          <Text className="text-sm text-text-secondary">
            {t('journal.yourDay.nutrition', { defaultValue: 'Nutrition' })}:{' '}
            {eaten} / {goal} {energyUnitLabel(energyUnit, t)}
          </Text>
          <Text className="text-sm text-text-secondary">
            {t('journal.yourDay.exercise', {
              defaultValue: '{{count}} exercise sessions',
              defaultValue_one: '{{count}} exercise session',
              defaultValue_other: '{{count}} exercise sessions',
              count: sessions,
            })}
          </Text>
          <Text className="text-sm text-text-secondary">
            {t('journal.yourDay.water', { defaultValue: 'Water' })}:{' '}
            {formatWater(water)}
          </Text>
        </View>
      ) : (
        <Text className="mt-3 text-sm text-text-muted">
          {t('journal.yourDay.empty', {
            defaultValue: 'Nothing logged for this day yet.',
          })}
        </Text>
      )}
    </View>
  );
}
