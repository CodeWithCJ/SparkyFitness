import type React from 'react';
import { useRef, useState } from 'react';
import { setsDurationMinutes } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useWorkoutPresetForm } from '@/hooks/Exercises/useWorkoutPresetForm';
import { useWorkoutPresets } from '@/hooks/Exercises/useWorkoutPresets';
import { useAddLoggedWorkoutMutation } from '@/hooks/Exercises/useExerciseEntries';
import AddExerciseDialog from '@/pages/Exercises/AddExerciseDialog';
import { SortableExerciseItem } from '@/pages/Exercises/SortableExerciseItem';
import { generateClientId } from '@/utils/generateClientId';
import type { WorkoutPreset } from '@/types/workout';

interface AddExercisesDialogProps {
  /** The synced entry, or any entry of the synced session. */
  entryId: string;
  onClose: () => void;
}

/**
 * Exercises for a workout a watch or app synced (#3262). They are saved as a
 * workout of their own, linked to the synced one, so a sync cannot overwrite
 * them.
 */
const AddExercisesDialog: React.FC<AddExercisesDialogProps> = ({
  entryId,
  onClose,
}) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { weightUnit } = usePreferences();
  const { data: presetData } = useWorkoutPresets(user?.id, 1, 100);
  const addWorkout = useAddLoggedWorkoutMutation();
  // One id per content, so a retry replays and an edited retry is not taken
  // for the workout already saved.
  const request = useRef<{ content: string; id: string }>(null);
  const [preset, setPreset] = useState<WorkoutPreset | null>(null);
  const form = useWorkoutPresetForm({ onSave: () => {} });

  const applyPreset = (id: string) => {
    const chosen =
      presetData?.presets.find((item) => String(item.id) === id) ?? null;
    setPreset(chosen);
    // "No template" leaves the list alone, and picking a first template keeps
    // what was added by hand.
    if (!chosen) return;
    const byHand = preset ? [] : form.exercises;
    // The template's supersets must not join ones already in the list.
    const groupOffset = Math.max(
      0,
      ...byHand.map((exercise) => exercise.superset_group ?? 0)
    );
    form.setExercises([
      ...byHand,
      ...chosen.exercises.map((exercise) => ({
        ...exercise,
        id: generateClientId(),
        superset_group:
          exercise.superset_group != null
            ? exercise.superset_group + groupOffset
            : exercise.superset_group,
        sets: exercise.sets.map((set) => ({
          ...set,
          id: generateClientId(),
          weight: set.weight != null ? Number(set.weight) : null,
        })),
      })),
    ]);
  };

  const save = async () => {
    const body = {
      name: preset?.name ?? null,
      workout_preset_id: preset ? Number(preset.id) : null,
      exercises: form.exercises.map((exercise, index) => ({
        exercise_id: String(exercise.exercise_id),
        sort_order: index,
        // Timed sets are the exercise's time; rest alone is not.
        duration_minutes: exercise.sets.some((set) => (set.duration ?? 0) > 0)
          ? setsDurationMinutes(exercise.sets)
          : 0,
        superset_group: exercise.superset_group ?? null,
        sets: exercise.sets.map((set, setIndex) => ({
          set_number: setIndex + 1,
          set_type: set.set_type ?? null,
          reps: set.reps ?? null,
          weight: set.weight ?? null,
          duration: set.duration ?? null,
          distance: set.distance ?? null,
          rest_time: set.rest_time ?? null,
          notes: set.notes ?? null,
          rpe: set.rpe ?? null,
        })),
      })),
    };
    const content = JSON.stringify(body);
    if (request.current?.content !== content) {
      request.current = { content, id: generateClientId() };
    }
    await addWorkout.mutateAsync({
      entryId,
      body: { id: request.current.id, ...body },
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        requireConfirmation
        className="max-h-[90vh] max-w-[95vw] overflow-y-auto sm:max-w-[900px]"
      >
        <DialogHeader>
          <DialogTitle>
            {t('exercise.addToSynced.title', 'Add exercises')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'exercise.addToSynced.description',
              'Saved as your own workout and linked to the synced one. Calories stay as the watch measured them.'
            )}
          </DialogDescription>
        </DialogHeader>

        {!!presetData?.presets.length && (
          <div className="space-y-1">
            <Label htmlFor="add-exercises-template" className="text-xs">
              {t('exercise.addToSynced.template', 'Start from a template')}
            </Label>
            <select
              id="add-exercises-template"
              value={preset ? String(preset.id) : ''}
              onChange={(e) => applyPreset(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">
                {t('exercise.addToSynced.noTemplate', 'No template')}
              </option>
              {presetData.presets.map((item) => (
                <option key={item.id} value={String(item.id)}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <AddExerciseDialog
          open={form.isAddExerciseDialogOpen}
          onOpenChange={form.setIsAddExerciseDialogOpen}
          onExerciseAdded={form.handleAddExercise}
          mode="preset"
        />

        <DndContext
          sensors={form.sensors}
          collisionDetection={closestCenter}
          onDragEnd={form.handleDragEnd}
        >
          <SortableContext
            items={form.exercises.map((exercise) => String(exercise.id))}
          >
            <div className="space-y-4">
              {form.exercises.map((exercise, index) => (
                <SortableExerciseItem
                  key={String(exercise.id)}
                  ex={exercise}
                  exerciseIndex={index}
                  weightUnit={weightUnit}
                  onRemoveExercise={form.handleRemoveExercise}
                  onReplaceExercise={form.handleOpenReplaceExercise}
                  onDuplicateExercise={form.handleDuplicateExercise}
                  onSetChange={form.handleSetChange}
                  onDuplicateSet={form.handleDuplicateSet}
                  onRemoveSet={form.handleRemoveSet}
                  onAddSet={form.handleAddSet}
                  onReorderSets={form.handleReorderSets}
                  simplified
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        <Button
          type="button"
          variant="outline"
          onClick={form.handleOpenAddExercise}
        >
          <Plus className="mr-2 h-4 w-4" />
          {t('workoutPresetForm.addExerciseButton', 'Add Exercise')}
        </Button>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={save}
            disabled={form.exercises.length === 0 || addWorkout.isPending}
          >
            {t('exercise.addToSynced.save', 'Add to workout')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AddExercisesDialog;
