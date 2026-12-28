import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCSSVariable } from 'uniwind';
import {
  canOpenWorkoutLink,
  isLoggedWorkoutSource,
  type ExerciseEntryResponse,
} from '@workspace/shared';

import Icon from './Icon';
import LinkSyncedWorkoutSheet, {
  type LinkSyncedWorkoutSheetRef,
} from './LinkSyncedWorkoutSheet';
import { cardioSessionDetailQueryKey } from '../hooks/queryKeys';
import { fetchExerciseEntry } from '../services/api/exerciseStatsApi';
import { normalizeDate } from '../utils/dateUtils';

type LinkableEntry = Pick<
  ExerciseEntryResponse,
  | 'id'
  | 'entry_date'
  | 'source'
  | 'exercise_preset_entry_id'
  | 'calorie_link_resolution'
  | 'calorie_link_role'
> & {
  exercise_name?: string | null;
  exercise_snapshot?: { name?: string | null } | null;
};

/** What a saved or removed link changes on the entry it was opened from. */
export type CalorieLinkPatch = Pick<
  ExerciseEntryResponse,
  'calorie_link_resolution' | 'calorie_link_role' | 'calories_applied'
>;

/**
 * A synced session of several exercises is linked as a whole from its own
 * screen, not from one of its entries.
 */
function canLinkEntry(entry: LinkableEntry): boolean {
  if (!isLoggedWorkoutSource(entry.source) && entry.exercise_preset_entry_id) {
    return false;
  }
  return canOpenWorkoutLink(entry);
}

interface LinkSyncedWorkoutCardProps {
  entry: LinkableEntry;
  onChanged: (patch: CalorieLinkPatch) => void;
  /** True while a link is being saved or removed, until `onChanged` has run. */
  onSavingChange?: (saving: boolean) => void;
  className?: string;
}

/**
 * The row that links one workout to the same session from a watch or another
 * app, with its sheet. Renders nothing for an entry that cannot be linked.
 */
const LinkSyncedWorkoutCard: React.FC<LinkSyncedWorkoutCardProps> = ({
  entry,
  onChanged,
  onSavingChange,
  className = '',
}) => {
  const { t } = useTranslation();
  const sheetRef = useRef<LinkSyncedWorkoutSheetRef>(null);
  const [accentPrimary, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  if (!canLinkEntry(entry)) return null;
  const synced = !isLoggedWorkoutSource(entry.source);

  return (
    <>
      <TouchableOpacity
        className={`bg-surface rounded-xl px-4 py-3 shadow-sm flex-row items-center ${className}`}
        onPress={() => sheetRef.current?.present()}
        activeOpacity={0.7}
        accessibilityRole="button"
        testID="link-synced-workout"
      >
        <Icon name="link" size={16} color={accentPrimary} />
        <Text className="flex-1 ml-2 text-base text-text-primary">
          {entry.calorie_link_resolution
            ? t('calorieLink.linked', {
                defaultValue: 'Linked to a synced workout',
              })
            : synced
              ? t('calorieLink.actionSynced', {
                  defaultValue: 'Link to the same workout from another source',
                })
              : t('calorieLink.action', {
                  defaultValue: 'Link a synced workout',
                })}
        </Text>
        <Icon name="chevron-forward" size={16} color={textMuted} />
      </TouchableOpacity>
      <LinkSyncedWorkoutSheet
        ref={sheetRef}
        entryId={entry.id}
        entryDate={normalizeDate(entry.entry_date ?? '')}
        onSavingChange={onSavingChange}
        onLinkChange={(resolution, applied, role) =>
          onChanged({
            calorie_link_resolution: resolution,
            calorie_link_role: role,
            calories_applied: applied[entry.id] ?? null,
          })
        }
      />
    </>
  );
};

/**
 * The link row for a cardio session opened from the diary or the stats lists,
 * which carry no link state. Reads the entry under the same key as the notes
 * card and the shoe picker, so it is one request.
 */
export const LinkSyncedWorkoutForEntry: React.FC<{
  exerciseEntryId: string;
  onSavingChange?: (saving: boolean) => void;
}> = ({ exerciseEntryId, onSavingChange }) => {
  const queryClient = useQueryClient();
  const queryKey = cardioSessionDetailQueryKey('entry', exerciseEntryId);
  const { data: entry } = useQuery({
    queryKey,
    queryFn: () => fetchExerciseEntry(exerciseEntryId),
  });
  if (!entry) return null;
  return (
    <LinkSyncedWorkoutCard
      entry={entry}
      className="mb-4"
      onSavingChange={onSavingChange}
      onChanged={(patch) =>
        queryClient.setQueryData<ExerciseEntryResponse>(queryKey, (old) =>
          old ? { ...old, ...patch } : old
        )
      }
    />
  );
};

export default LinkSyncedWorkoutCard;
