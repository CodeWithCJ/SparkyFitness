import { AUTOMATIC_HEALTH_ACTIVITY_TYPE } from '@/utils/healthActivityType';
import { useFoodLoggingPreferences } from '@/hooks/Settings/useFoodLoggingPreferences';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@/hooks/use-toast';
import { HttpApiError } from '@/api/api';
import { useAuth } from '@/hooks/useAuth';
import { useCreateExerciseMutation } from '@/hooks/Exercises/useExercises';
import { useExerciseEquipmentLinkChoice } from '@/hooks/ExerciseEquipmentLinks/useExerciseEquipmentLinks';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import type { Exercise } from '@/types/exercises';
import {
  deriveExerciseModality,
  isHealthActivityType,
  loadConventionForModality,
  type ExerciseDistanceUnit,
  type ExerciseLoadConvention,
  type ExerciseModality,
} from '@workspace/shared';

export function useAddCustomExerciseForm(
  onExerciseAdded: (
    exercise?: Exercise,
    sourceMode?: 'internal' | 'external' | 'custom' | 'preset'
  ) => void,
  onOpenChange: (open: boolean) => void
) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { mutateAsync: createExercise } = useCreateExerciseMutation();
  // The bar or plate-loaded machine the plate calculator loads for it.
  const equipmentLink = useExerciseEquipmentLinkChoice();

  const [newExerciseName, setNewExerciseName] = useState('');
  const [newExerciseCategory, setNewExerciseCategory] = useState('general');
  // null follows the category; a deliberate pick pins the modality.
  const [pinnedModality, setPinnedModality] = useState<ExerciseModality | null>(
    null
  );
  // 'automatic' (no override) or a health activity type key (#1750).
  const [newExerciseHealthActivityType, setNewExerciseHealthActivityType] =
    useState(AUTOMATIC_HEALTH_ACTIVITY_TYPE);
  const [newExerciseLoadConvention, setNewExerciseLoadConvention] =
    useState<ExerciseLoadConvention>('total');
  const [newExerciseDistanceUnit, setNewExerciseDistanceUnit] =
    useState<ExerciseDistanceUnit | null>(null);
  const [newExerciseMovementType, setNewExerciseMovementType] = useState('');
  const [newExerciseBodyweightPercentage, setNewExerciseBodyweightPercentage] =
    useState<number>(100);
  const [newExerciseCalories, setNewExerciseCalories] = useState(300);
  const [manualCaloriesPerHour, setManualCaloriesPerHour] = useState<
    number | undefined
  >(undefined);
  const [newExerciseDescription, setNewExerciseDescription] = useState('');
  const [newExerciseSource, setNewExerciseSource] = useState('custom');
  const [newExerciseForce, setNewExerciseForce] = useState('');
  const [newExerciseLevel, setNewExerciseLevel] = useState('');
  const [newExerciseMechanic, setNewExerciseMechanic] = useState('');
  const [newExerciseEquipment, setNewExerciseEquipment] = useState<string[]>(
    []
  );
  const [newExercisePrimaryMuscles, setNewExercisePrimaryMuscles] = useState<
    string[]
  >([]);
  const [newExerciseSecondaryMuscles, setNewExerciseSecondaryMuscles] =
    useState<string[]>([]);
  const [newExerciseInstructions, setNewExerciseInstructions] = useState('');
  const [newExerciseImages, setNewExerciseImages] = useState<File[]>([]);
  const [newExerciseImageUrls, setNewExerciseImageUrls] = useState<string[]>(
    []
  );
  const [draggedImageIndex, setDraggedImageIndex] = useState<number | null>(
    null
  );
  const imageUrisRef = useRef<string[]>([]);

  const newExerciseModality =
    pinnedModality ?? deriveExerciseModality(newExerciseCategory);

  const reset = () => {
    setNewExerciseName('');
    setNewExerciseCategory('general');
    setPinnedModality(null);
    setNewExerciseHealthActivityType(AUTOMATIC_HEALTH_ACTIVITY_TYPE);
    setNewExerciseLoadConvention('total');
    setNewExerciseDistanceUnit(null);
    setNewExerciseMovementType('');
    setNewExerciseBodyweightPercentage(100);
    setNewExerciseCalories(300);
    setManualCaloriesPerHour(undefined);
    setNewExerciseDescription('');
    setNewExerciseSource('custom');
    setNewExerciseForce('');
    setNewExerciseLevel('');
    setNewExerciseMechanic('');
    setNewExerciseEquipment([]);
    setNewExercisePrimaryMuscles([]);
    setNewExerciseSecondaryMuscles([]);
    setNewExerciseInstructions('');
    setNewExerciseImages([]);
    setNewExerciseImageUrls([]);
    equipmentLink.edit(null);
  };

  // A new exercise starts shared or private by the person's default (#2435).
  const { shareExercisesPublic } = useFoodLoggingPreferences();

  const { isSubmitting, run: runSubmit } = useSubmitGuard();

  const handleAddCustomExercise = () => runSubmit(addCustomExercise);

  const addCustomExercise = async () => {
    if (!user) return;
    try {
      const newExercise = {
        name: newExerciseName,
        category: newExerciseCategory,
        modality: newExerciseModality,
        ...(isHealthActivityType(newExerciseHealthActivityType)
          ? { health_activity_type: newExerciseHealthActivityType }
          : {}),
        // What the picker shows: per hand is not offered to a bodyweight exercise.
        load_convention: loadConventionForModality(
          newExerciseLoadConvention,
          newExerciseModality
        ),
        distance_unit: newExerciseDistanceUnit,
        movement_type: newExerciseMovementType,
        bodyweight_percentage: newExerciseBodyweightPercentage,
        calories_per_hour:
          manualCaloriesPerHour !== undefined
            ? manualCaloriesPerHour
            : newExerciseCalories,
        description: newExerciseDescription,
        user_id: user.id,
        is_custom: true,
        shared_with_public: shareExercisesPublic,
        source: newExerciseSource,
        force: newExerciseForce,
        level: newExerciseLevel,
        mechanic: newExerciseMechanic,
        equipment: newExerciseEquipment,
        primary_muscles: newExercisePrimaryMuscles,
        secondary_muscles: newExerciseSecondaryMuscles,
        instructions: newExerciseInstructions
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      const formData = new FormData();
      formData.append('exerciseData', JSON.stringify(newExercise));
      newExerciseImages.forEach((file) => formData.append('images', file));

      const createdExercise = await createExercise(formData);
      const linkSaved = createdExercise?.id
        ? await equipmentLink.save(createdExercise.id)
        : true;
      // The web shows one toast at a time, so a failed bar or machine keeps
      // its error toast; the exercise is added either way.
      if (linkSaved) {
        toast({
          title: t('common.success', 'Success'),
          description: t(
            'exercise.addExerciseDialog.addSuccess',
            'Exercise added successfully'
          ),
        });
      }
      onExerciseAdded(createdExercise, 'custom');
      onOpenChange(false);
      reset();
    } catch (error) {
      console.error('Error adding exercise:', error);
      const generic = t(
        'exercise.addExerciseDialog.addError',
        'Failed to add exercise'
      );
      // Say why when the server refused the request (a picture that is not an
      // image, too large, too many, or too many uploads), as the other
      // exercise forms do through the shared mutation error handler.
      const detail =
        error instanceof HttpApiError && error.message ? error.message : '';
      toast({
        title: t('common.error', 'Error'),
        description: detail ? `${generic} — ${detail}` : generic,
        variant: 'destructive',
      });
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const filesArray = Array.from(e.target.files);
    setNewExerciseImages((prev) => [...prev, ...filesArray]);

    const newUrls = filesArray.map((file) => URL.createObjectURL(file));
    imageUrisRef.current.push(...newUrls);

    setNewExerciseImageUrls((prev) => [...prev, ...newUrls]);
  };

  useEffect(() => {
    const currentUris = imageUrisRef.current;

    return () => {
      currentUris.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const handleRemoveImage = (index: number) => {
    setNewExerciseImages((prev) => prev.filter((_, i) => i !== index));
    setNewExerciseImageUrls((prev) => prev.filter((_, i) => i !== index));
  };

  const handleDragStart = (
    e: React.DragEvent<HTMLDivElement>,
    index: number
  ) => {
    setDraggedImageIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    if (draggedImageIndex === null || draggedImageIndex === index) return;

    const reorderedImages = [...newExerciseImages];
    const reorderedUrls = [...newExerciseImageUrls];
    const [draggedFile] = reorderedImages.splice(draggedImageIndex, 1);
    const [draggedUrl] = reorderedUrls.splice(draggedImageIndex, 1);
    if (draggedFile) reorderedImages.splice(index, 0, draggedFile);
    if (draggedUrl) reorderedUrls.splice(index, 0, draggedUrl);

    setNewExerciseImages(reorderedImages);
    setNewExerciseImageUrls(reorderedUrls);
    setDraggedImageIndex(null);
  };

  return {
    newExerciseName,
    setNewExerciseName,
    newExerciseCategory,
    setNewExerciseCategory,
    newExerciseModality,
    setNewExerciseModality: setPinnedModality,
    newExerciseHealthActivityType,
    setNewExerciseHealthActivityType,
    newExerciseLoadConvention,
    setNewExerciseLoadConvention,
    newExerciseDistanceUnit,
    setNewExerciseDistanceUnit,
    newExerciseMovementType,
    setNewExerciseMovementType,
    newExerciseBodyweightPercentage,
    setNewExerciseBodyweightPercentage,
    newExerciseCalories,
    manualCaloriesPerHour,
    setManualCaloriesPerHour,
    newExerciseDescription,
    setNewExerciseDescription,
    newExerciseSource,
    setNewExerciseSource,
    newExerciseForce,
    setNewExerciseForce,
    newExerciseLevel,
    setNewExerciseLevel,
    newExerciseMechanic,
    setNewExerciseMechanic,
    newExerciseEquipment,
    setNewExerciseEquipment,
    newExercisePrimaryMuscles,
    setNewExercisePrimaryMuscles,
    newExerciseSecondaryMuscles,
    setNewExerciseSecondaryMuscles,
    newExerciseInstructions,
    setNewExerciseInstructions,
    newExerciseImageUrls,
    equipmentLink,
    handleAddCustomExercise,
    isSubmitting,
    handleImageChange,
    handleRemoveImage,
    handleDragStart,
    handleDragOver,
    handleDrop,
  };
}
