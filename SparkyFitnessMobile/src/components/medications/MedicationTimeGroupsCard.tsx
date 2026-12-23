import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { useLogDose } from '../../hooks/useMedications';
import { usePreferences } from '../../hooks/usePreferences';
import { formatLocalizedTimeOfDay } from '../../utils/medicationScheduleLocalization';
import {
  groupDosesByTime,
  type DueDose,
  type TimeGroup,
} from '../../utils/medications';

interface MedicationTimeGroupsCardProps {
  /** Scheduled dose slots for the selected day (already subtype-filtered). */
  dueDoses: DueDose[];
  dose: ReturnType<typeof useLogDose>;
  /**
   * Whether the day's entry history is known. While it is unknown every
   * dose looks pending and logDosesBatch would no-op on the guess, so the
   * card stays hidden instead of offering an inert batch.
   */
  historyKnown: boolean;
}

/**
 * One-tap batch logging for times of day that carry several pending
 * doses: each row marks every pending dose at that time as taken in a
 * single action. Times with fewer than two pending doses render nothing,
 * because the individual dose rows already provide that affordance.
 */
const MedicationTimeGroupsCard: React.FC<MedicationTimeGroupsCardProps> = ({
  dueDoses,
  dose,
  historyKnown,
}) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const [accentPrimary] = useCSSVariable(['--color-accent-primary']) as [
    string,
  ];
  const [busyTime, setBusyTime] = useState<string | null>(null);

  const groups = useMemo(
    () =>
      groupDosesByTime(dueDoses, dose.entryForDue).filter(
        (g): g is TimeGroup & { time: string } =>
          g.time != null && g.pending.length >= 2
      ),
    [dueDoses, dose]
  );

  const markAll = useCallback(
    async (group: TimeGroup) => {
      setBusyTime(group.time);
      try {
        await dose.logDosesBatch(group.pending, 'taken');
      } finally {
        setBusyTime(null);
      }
    },
    [dose]
  );

  if (!historyKnown || groups.length === 0) return null;

  return (
    <View className="bg-surface rounded-xl p-4 mb-3 shadow-sm">
      <Text className="text-base font-semibold text-text-primary">
        {t('medications.timeGroups.title', {
          defaultValue: 'Take at once',
        })}
      </Text>
      <Text className="text-sm text-text-secondary mt-1">
        {t('medications.timeGroups.description', {
          defaultValue: 'Mark every pending dose at a time with one tap.',
        })}
      </Text>
      {groups.map((group) => {
        const timeLabel = formatLocalizedTimeOfDay(
          group.time,
          undefined,
          preferences?.time_format
        );
        // A dose of this group being written by another surface makes the
        // group's batch inert until that write reconciles.
        const anySlotInFlight = group.pending.some((due) =>
          dose.isSlotInFlight(due)
        );
        return (
          <View key={group.time} className="flex-row items-center mt-3">
            <View className="flex-1">
              <Text
                className="text-base font-medium text-text-primary"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {timeLabel}
              </Text>
              <Text className="text-xs text-text-muted mt-0.5">
                {t('medications.timeGroups.pendingCount', {
                  defaultValue: '{{count}} doses pending',
                  defaultValue_one: '{{count}} dose pending',
                  count: group.pending.length,
                })}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => void markAll(group)}
              disabled={busyTime !== null || anySlotInFlight}
              activeOpacity={0.6}
              accessibilityRole="button"
              accessibilityLabel={t('medications.timeGroups.markAllA11y', {
                defaultValue: 'Mark all {{count}} doses at {{time}} as taken',
                defaultValue_one:
                  'Mark all {{count}} dose at {{time}} as taken',
                count: group.pending.length,
                time: timeLabel,
              })}
              className="rounded-full px-3 py-1 bg-raised"
              testID={`time-group-mark-all-${group.time}`}
            >
              {busyTime === group.time ? (
                <ActivityIndicator size="small" color={accentPrimary} />
              ) : (
                <Text
                  className="text-sm font-semibold"
                  style={{ color: accentPrimary }}
                >
                  {t('medications.timeGroups.markAll', {
                    defaultValue: 'Mark all as taken',
                  })}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        );
      })}
    </View>
  );
};

export default MedicationTimeGroupsCard;
