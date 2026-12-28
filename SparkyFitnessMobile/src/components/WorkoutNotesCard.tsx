import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  isUserOriginatedSource,
  type ExerciseEntryResponse,
} from '@workspace/shared';

import FormInput from './FormInput';
import Button from './ui/Button';
import { cardioSessionDetailQueryKey } from '../hooks/queryKeys';
import { useUpdateExerciseEntryNotes } from '../hooks/useExerciseMutations';
import { fetchExerciseEntry } from '../services/api/exerciseStatsApi';

interface WorkoutNotesCardProps {
  exerciseEntryId: string;
  /** The entry's day, for refreshing that day's diary after a save. */
  entryDate: string;
  notes: string | null | undefined;
  /** The entry came from a sync, so the card says the note will be kept. */
  synced: boolean;
  onSaved?: (notes: string) => void;
  onSavingChange?: (saving: boolean) => void;
}

/**
 * The notes of one workout entry, with an editor that saves only the notes
 * (#3467). Shown on synced workouts too: the server marks an edited note on a
 * synced entry, and later syncs of that workout leave it alone. Needs a
 * connection; nothing is queued while offline.
 */
const WorkoutNotesCard: React.FC<WorkoutNotesCardProps> = ({
  exerciseEntryId,
  entryDate,
  notes,
  synced,
  onSaved,
  onSavingChange,
}) => {
  const { t } = useTranslation();
  const { updateNotes, isPending, invalidateCache } =
    useUpdateExerciseEntryNotes();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const current = notes ?? '';

  const startEditing = () => {
    setDraft(current);
    setEditing(true);
  };

  const save = async () => {
    // The server keeps the stored note when it gets null, so a cleared note
    // goes as ''.
    const next = draft.trim();
    if (next === current.trim()) {
      setEditing(false);
      return;
    }
    onSavingChange?.(true);
    try {
      await updateNotes({ id: exerciseEntryId, notes: next });
    } catch {
      // The mutation hook has already shown the error; keep the editor open
      // with the text so nothing typed is lost.
      return;
    } finally {
      onSavingChange?.(false);
    }
    setEditing(false);
    onSaved?.(next);
    invalidateCache(entryDate);
    Toast.show({
      type: 'success',
      text1: t('workoutNotes.saved', { defaultValue: 'Note saved' }),
    });
  };

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="workout-notes-card"
    >
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-text-primary text-base font-bold">
          {t('workoutNotes.title', { defaultValue: 'Notes' })}
        </Text>
        {!editing ? (
          <Button
            variant="link"
            testID="workout-notes-edit"
            onPress={startEditing}
          >
            {current
              ? t('workoutNotes.edit', { defaultValue: 'Edit note' })
              : t('workoutNotes.add', { defaultValue: 'Add note' })}
          </Button>
        ) : null}
      </View>
      {editing ? (
        <>
          <FormInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t('workoutNotes.placeholder', {
              defaultValue: 'How did it feel? Anything to remember?',
            })}
            editable={!isPending}
            multiline
            autoFocus
            style={{ minHeight: 80 }}
            testID="workout-notes-input"
          />
          {synced ? (
            <Text className="text-text-secondary text-xs mt-2">
              {t('workoutNotes.syncedHint', {
                defaultValue: 'Your note stays when this workout syncs again.',
              })}
            </Text>
          ) : null}
          <View className="flex-row justify-end mt-3 gap-3">
            <Button
              variant="secondary"
              testID="workout-notes-cancel"
              disabled={isPending}
              onPress={() => setEditing(false)}
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              variant="primary"
              testID="workout-notes-save"
              loading={isPending}
              onPress={() => void save()}
            >
              {t('common.save', { defaultValue: 'Save' })}
            </Button>
          </View>
        </>
      ) : (
        <Text
          className={
            current
              ? 'text-text-primary text-sm'
              : 'text-text-secondary text-sm'
          }
        >
          {current ||
            t('workoutNotes.empty', { defaultValue: 'No notes yet.' })}
        </Text>
      )}
    </View>
  );
};

interface WorkoutNotesForEntryProps {
  exerciseEntryId: string;
  onSavingChange?: (saving: boolean) => void;
}

/**
 * The notes card for a cardio session opened from the diary or the stats
 * lists, which carry no copy of the entry's notes. Reads the entry under the
 * same key as the shoe picker and the VO2 switch, so it is one request, and
 * writes a saved note back into that cache.
 */
export const WorkoutNotesForEntry: React.FC<WorkoutNotesForEntryProps> = ({
  exerciseEntryId,
  onSavingChange,
}) => {
  const queryClient = useQueryClient();
  const queryKey = cardioSessionDetailQueryKey('entry', exerciseEntryId);
  const entryQuery = useQuery({
    queryKey,
    queryFn: () => fetchExerciseEntry(exerciseEntryId),
  });
  const entry = entryQuery.data;
  if (!entry) return null;
  return (
    <WorkoutNotesCard
      exerciseEntryId={exerciseEntryId}
      entryDate={entry.entry_date ?? ''}
      notes={entry.notes}
      synced={!isUserOriginatedSource(entry.source ?? null)}
      onSavingChange={onSavingChange}
      onSaved={(notes) =>
        queryClient.setQueryData<ExerciseEntryResponse>(queryKey, (old) =>
          old ? { ...old, notes } : old
        )
      }
    />
  );
};

export default WorkoutNotesCard;
