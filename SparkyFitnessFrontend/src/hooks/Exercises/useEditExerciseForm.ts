// hooks/Exercises/useEditExerciseForm.ts
import {
  AUTOMATIC_HEALTH_ACTIVITY_TYPE,
  healthActivityTypeSelectValue,
} from '@/utils/healthActivityType';
import { useState } from 'react';
import { exerciseCategorySelectValue } from '@/constants/exercises';
import { error } from '@/utils/logging';
import type { Exercise as ExerciseInterface } from '@/types/exercises';
import {
  useCreateExerciseMutation,
  useUpdateExerciseMutation,
  useUpdateExerciseEntriesSnapshotMutation,
} from '@/hooks/Exercises/useExercises';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useExerciseEquipmentLinkChoice } from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { useAuth } from '@/hooks/useAuth';
import {
  isExerciseDistanceUnit,
  isExerciseLoadConvention,
  loadConventionForModality,
  resolveExerciseModality,
  type ExerciseDistanceUnit,
  type ExerciseLoadConvention,
  type ExerciseModality,
} from '@workspace/shared';

export function useEditExerciseForm() {
  const { user } = useAuth();
  const { loggingLevel, energyUnit, convertEnergy } = usePreferences();

  const { mutateAsync: updateExercise } = useUpdateExerciseMutation();
  const { mutateAsync: createExercise } = useCreateExerciseMutation();
  const { mutateAsync: updateExerciseEntriesSnapshot } =
    useUpdateExerciseEntriesSnapshotMutation();
  // The bar or plate-loaded machine the plate calculator loads for it.
  const equipmentLink = useExerciseEquipmentLinkChoice();

  // Dialog open state. 'duplicate' reuses the edit form, seeded from an
  // existing exercise, but saves a new custom exercise instead of updating.
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<'edit' | 'duplicate'>('edit');
  const [selectedExercise, setSelectedExercise] =
    useState<ExerciseInterface | null>(null);

  // Sync confirmation state
  const [showSyncConfirmation, setShowSyncConfirmation] = useState(false);
  const [syncExerciseId, setSyncExerciseId] = useState<string | null>(null);

  // Form fields
  const [editExerciseName, setEditExerciseName] = useState('');
  const [editExerciseCategory, setEditExerciseCategory] = useState('general');
  const [editExerciseModality, setEditExerciseModality] =
    useState<ExerciseModality>('weight_reps');
  // 'automatic' (no override) or a health activity type key (#1750).
  const [editExerciseHealthActivityType, setEditExerciseHealthActivityType] =
    useState(AUTOMATIC_HEALTH_ACTIVITY_TYPE);
  const [editExerciseMovementType, setEditExerciseMovementType] = useState('');
  const [editExerciseLoadConvention, setEditExerciseLoadConvention] =
    useState<ExerciseLoadConvention>('total');
  const [editExerciseDistanceUnit, setEditExerciseDistanceUnit] =
    useState<ExerciseDistanceUnit | null>(null);
  const [
    editExerciseBodyweightPercentage,
    setEditExerciseBodyweightPercentage,
  ] = useState<number>(100);
  const [editExerciseCalories, setEditExerciseCalories] = useState(300);
  const [editExerciseDescription, setEditExerciseDescription] = useState('');
  const [editExerciseLevel, setEditExerciseLevel] = useState('');
  const [editExerciseForce, setEditExerciseForce] = useState('');
  const [editExerciseMechanic, setEditExerciseMechanic] = useState('');
  const [editExerciseEquipment, setEditExerciseEquipment] = useState<string[]>(
    []
  );
  const [editExercisePrimaryMuscles, setEditExercisePrimaryMuscles] = useState<
    string[]
  >([]);
  const [editExerciseSecondaryMuscles, setEditExerciseSecondaryMuscles] =
    useState<string[]>([]);
  const [editExerciseInstructions, setEditExerciseInstructions] = useState<
    string[]
  >([]);
  const [editExerciseImages, setEditExerciseImages] = useState<string[]>([]);
  const [newExerciseImageFiles, setNewExerciseImageFiles] = useState<File[]>(
    []
  );
  const [newExerciseImageUrls, setNewExerciseImageUrls] = useState<string[]>(
    []
  );
  const [draggedImageIndex, setDraggedImageIndex] = useState<number | null>(
    null
  );

  const openEditDialog = (exercise: ExerciseInterface) => {
    setDialogMode('edit');
    setSelectedExercise(exercise);
    equipmentLink.edit(exercise.id);
    setEditExerciseName(exercise.name);
    setEditExerciseCategory(exercise.category || 'general');
    // Edit seeds a concrete modality so a later category change cannot
    // silently retrack an exercise the user already logged against.
    setEditExerciseModality(
      resolveExerciseModality(exercise.modality, exercise.category)
    );
    setEditExerciseHealthActivityType(
      healthActivityTypeSelectValue(exercise.health_activity_type)
    );
    setEditExerciseMovementType(exercise.movement_type ?? '');
    setEditExerciseLoadConvention(
      isExerciseLoadConvention(exercise.load_convention)
        ? exercise.load_convention
        : 'total'
    );
    setEditExerciseDistanceUnit(
      isExerciseDistanceUnit(exercise.distance_unit)
        ? exercise.distance_unit
        : null
    );
    setEditExerciseBodyweightPercentage(
      typeof exercise.bodyweight_percentage === 'number' &&
        exercise.bodyweight_percentage > 0
        ? exercise.bodyweight_percentage
        : 100
    );
    setEditExerciseCalories(
      Math.round(
        convertEnergy(exercise.calories_per_hour ?? 0, 'kcal', energyUnit)
      )
    );
    setEditExerciseDescription(exercise.description || '');
    setEditExerciseLevel(exercise.level?.toLowerCase() || '');
    setEditExerciseForce(exercise.force?.toLowerCase() || '');
    setEditExerciseMechanic(exercise.mechanic?.toLowerCase() || '');
    setEditExerciseEquipment(
      Array.isArray(exercise.equipment) ? exercise.equipment : []
    );
    setEditExercisePrimaryMuscles(
      Array.isArray(exercise.primary_muscles) ? exercise.primary_muscles : []
    );
    setEditExerciseSecondaryMuscles(
      Array.isArray(exercise.secondary_muscles)
        ? exercise.secondary_muscles
        : []
    );
    setEditExerciseInstructions(
      Array.isArray(exercise.instructions) ? exercise.instructions : []
    );
    setEditExerciseImages(
      Array.isArray(exercise.images) ? exercise.images : []
    );
    setNewExerciseImageFiles([]);
    setNewExerciseImageUrls([]);
    setIsEditDialogOpen(true);
  };

  /**
   * Open the form pre-filled from any exercise (own, System or public) to
   * save a copy as a new custom exercise. Images carry over by reference.
   */
  const openDuplicateDialog = (
    exercise: ExerciseInterface,
    copySuffix: string
  ) => {
    openEditDialog(exercise);
    setDialogMode('duplicate');
    setEditExerciseName(`${exercise.name} ${copySuffix}`.trim());
  };

  const { isSubmitting, run: runSubmit } = useSubmitGuard();

  const handleEditExercise = () => runSubmit(editExercise);

  const editExercise = async () => {
    if (!selectedExercise) return;
    try {
      const formData = new FormData();
      const updatedExerciseData: Partial<ExerciseInterface> = {
        name: editExerciseName,
        category: exerciseCategorySelectValue(editExerciseCategory),
        modality: editExerciseModality,
        // 'automatic' clears the override server-side.
        health_activity_type: editExerciseHealthActivityType,
        movement_type: editExerciseMovementType,
        load_convention: loadConventionForModality(
          editExerciseLoadConvention,
          editExerciseModality
        ),
        distance_unit: editExerciseDistanceUnit,
        bodyweight_percentage: editExerciseBodyweightPercentage,
        calories_per_hour: convertEnergy(
          editExerciseCalories,
          energyUnit,
          'kcal'
        ),
        description: editExerciseDescription,
        level: editExerciseLevel,
        force: editExerciseForce,
        mechanic: editExerciseMechanic,
        equipment: editExerciseEquipment,
        primary_muscles: editExercisePrimaryMuscles,
        secondary_muscles: editExerciseSecondaryMuscles,
        instructions: editExerciseInstructions,
        images: editExerciseImages,
      };
      if (dialogMode === 'duplicate') {
        // A copy is always the user's own private custom exercise: never
        // inherit the original's provider source ids or public sharing.
        formData.append(
          'exerciseData',
          JSON.stringify({
            ...updatedExerciseData,
            user_id: user?.id,
            source: 'custom',
            source_id: null,
            is_custom: true,
            shared_with_public: false,
          })
        );
        newExerciseImageFiles.forEach((file) =>
          formData.append('images', file)
        );
        const copy = await createExercise(formData);
        if (copy?.id) await equipmentLink.copyTo(copy.id);
        setIsEditDialogOpen(false);
        setSelectedExercise(null);
        setNewExerciseImageFiles([]);
        setNewExerciseImageUrls([]);
        return;
      }

      formData.append('exerciseData', JSON.stringify(updatedExerciseData));
      newExerciseImageFiles.forEach((file) => formData.append('images', file));

      await updateExercise({ id: selectedExercise.id, payload: formData });
      await equipmentLink.save(selectedExercise.id);

      if (user?.id === selectedExercise.user_id) {
        setSyncExerciseId(selectedExercise.id);
        setShowSyncConfirmation(true);
      }
      setIsEditDialogOpen(false);
      setSelectedExercise(null);
      setNewExerciseImageFiles([]);
      setNewExerciseImageUrls([]);
    } catch (err) {
      error(loggingLevel, 'Error editing exercise:', err);
    }
  };

  const handleSyncConfirmation = async () => {
    if (syncExerciseId) {
      await updateExerciseEntriesSnapshot(syncExerciseId);
    }
    setShowSyncConfirmation(false);
    setSyncExerciseId(null);
  };

  const handleDrop = (targetIndex: number, isNewImage: boolean) => {
    if (draggedImageIndex === null) return;

    const isDraggedNew = draggedImageIndex >= editExerciseImages.length;

    if (isDraggedNew !== isNewImage) {
      setDraggedImageIndex(null);
      return;
    }

    if (!isDraggedNew) {
      const updated = [...editExerciseImages];
      const [item] = updated.splice(draggedImageIndex, 1);
      if (item) updated.splice(targetIndex, 0, item);
      setEditExerciseImages(updated);
    } else {
      const draggedNewIndex = draggedImageIndex - editExerciseImages.length;
      const targetNewIndex = targetIndex - editExerciseImages.length;

      const updatedFiles = [...newExerciseImageFiles];
      const updatedUrls = [...newExerciseImageUrls];

      const [draggedFile] = updatedFiles.splice(draggedNewIndex, 1);
      const [draggedUrl] = updatedUrls.splice(draggedNewIndex, 1);

      if (draggedFile) updatedFiles.splice(targetNewIndex, 0, draggedFile);
      if (draggedUrl) updatedUrls.splice(targetNewIndex, 0, draggedUrl);

      setNewExerciseImageFiles(updatedFiles);
      setNewExerciseImageUrls(updatedUrls);
    }

    setDraggedImageIndex(null);
  };

  const handleImageFileChange = (files: FileList) => {
    const filesArray = Array.from(files);
    setNewExerciseImageFiles((prev) => [...prev, ...filesArray]);
    const newUrls = filesArray.map((file) => URL.createObjectURL(file));
    setNewExerciseImageUrls((prev) => [...prev, ...newUrls]);
  };

  const removeExistingImage = (index: number) => {
    setEditExerciseImages((prev) => prev.filter((_, i) => i !== index));
  };

  const removeNewImage = (index: number) => {
    setNewExerciseImageFiles((prev) => prev.filter((_, i) => i !== index));
    setNewExerciseImageUrls((prev) => prev.filter((_, i) => i !== index));
  };

  return {
    isEditDialogOpen,
    setIsEditDialogOpen,
    selectedExercise,
    dialogMode,
    openEditDialog,
    openDuplicateDialog,
    equipmentLink,
    showSyncConfirmation,
    setShowSyncConfirmation,
    handleSyncConfirmation,
    editExerciseName,
    setEditExerciseName,
    editExerciseCategory,
    setEditExerciseCategory,
    editExerciseModality,
    setEditExerciseModality,
    editExerciseHealthActivityType,
    setEditExerciseHealthActivityType,
    editExerciseMovementType,
    setEditExerciseMovementType,
    editExerciseLoadConvention,
    setEditExerciseLoadConvention,
    editExerciseDistanceUnit,
    setEditExerciseDistanceUnit,
    editExerciseBodyweightPercentage,
    setEditExerciseBodyweightPercentage,
    editExerciseCalories,
    setEditExerciseCalories,
    editExerciseDescription,
    setEditExerciseDescription,
    editExerciseLevel,
    setEditExerciseLevel,
    editExerciseForce,
    setEditExerciseForce,
    editExerciseMechanic,
    setEditExerciseMechanic,
    editExerciseEquipment,
    setEditExerciseEquipment,
    editExercisePrimaryMuscles,
    setEditExercisePrimaryMuscles,
    editExerciseSecondaryMuscles,
    setEditExerciseSecondaryMuscles,
    editExerciseInstructions,
    setEditExerciseInstructions,
    editExerciseImages,
    newExerciseImageUrls,
    draggedImageIndex,
    setDraggedImageIndex,
    handleEditExercise,
    isSubmitting,
    handleDrop,
    handleImageFileChange,
    removeExistingImage,
    removeNewImage,
  };
}
