// pages/Exercises/AddCustomExerciseForm.tsx
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import ExerciseDistanceUnitField from './ExerciseDistanceUnitField';
import ExerciseLoadConventionField from './ExerciseLoadConventionField';
import BodyweightPercentageField from './BodyweightPercentageField';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { XCircle } from 'lucide-react';
import type { useAddCustomExerciseForm } from '@/hooks/Exercises/useAddCustomExerciseForm';
import {
  EXERCISE_CATEGORIES,
  EXERCISE_MODALITY_OPTIONS,
} from '@/constants/exercises';
import {
  isExerciseModality,
  CANONICAL_MUSCLES,
  CANONICAL_EQUIPMENT,
  isCanonicalMuscle,
  isCanonicalEquipment,
  resolveCanonicalOrCustomMuscle,
  resolveCanonicalOrCustomEquipment,
} from '@workspace/shared';
import { HealthActivityTypeSelect } from '@/components/HealthActivityTypeSelect';
import { MovementTypeSelect } from '@/components/MovementTypeSelect';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { TagInput } from '@/components/ui/TagInput';
import { ExerciseEquipmentLinkField } from '@/pages/Exercises/ExerciseEquipmentLinkField';
import { localizeMuscle, localizeEquipment } from '@/utils/exerciseTaxonomy';
import { usePreferences } from '@/contexts/PreferencesContext';
import { kcalFromEnergyInput, shownEnergyInput } from '@/utils/energyInput';

interface AddCustomExerciseFormProps {
  form: ReturnType<typeof useAddCustomExerciseForm>;
}

export default function AddCustomExerciseForm({
  form,
}: AddCustomExerciseFormProps) {
  const { t } = useTranslation();
  const canCountReps = useWebFeatures().isEnabled('repCounting');
  const { energyUnit, getEnergyUnitString } = usePreferences();
  const {
    newExerciseName,
    setNewExerciseName,
    newExerciseCategory,
    setNewExerciseCategory,
    newExerciseModality,
    setNewExerciseModality,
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
    handleAddCustomExercise,
    isSubmitting,
    handleImageChange,
    handleRemoveImage,
    handleDragStart,
    handleDragOver,
    handleDrop,
  } = form;

  return (
    <div className="grid gap-4 py-4">
      {/* Name */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="name" className="text-right">
          {t('exercise.addExerciseDialog.nameLabel', 'Name')}
        </Label>
        <Input
          id="name"
          value={newExerciseName}
          onChange={(e) => setNewExerciseName(e.target.value)}
          className="col-span-3"
        />
      </div>

      {/* Category */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="category" className="text-right">
          {t('exercise.addExerciseDialog.categoryLabel', 'Category')}
        </Label>
        <Select
          onValueChange={setNewExerciseCategory}
          defaultValue={newExerciseCategory}
        >
          <SelectTrigger className="col-span-3">
            <SelectValue
              placeholder={t(
                'exercise.addExerciseDialog.selectCategoryPlaceholder',
                'Select a category'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            {EXERCISE_CATEGORIES.map(({ value, labelKey, defaultLabel }) => (
              <SelectItem key={value} value={value}>
                {t(labelKey, defaultLabel)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Tracking type */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="modality" className="text-right">
          {t('exercise.addExerciseDialog.modalityLabel', 'Tracking type')}
        </Label>
        <Select
          value={newExerciseModality}
          onValueChange={(v) => {
            if (isExerciseModality(v)) setNewExerciseModality(v);
          }}
        >
          <SelectTrigger id="modality" className="col-span-3">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXERCISE_MODALITY_OPTIONS.map(
              ({ value, labelKey, defaultLabel }) => (
                <SelectItem key={value} value={value}>
                  {t(labelKey, defaultLabel)}
                </SelectItem>
              )
            )}
          </SelectContent>
        </Select>
      </div>

      {canCountReps && (
        <div className="grid grid-cols-4 items-start gap-4">
          <Label htmlFor="movement-type" className="text-right pt-2">
            {t('repCounting.movementTypes.label', 'Movement type')}
          </Label>
          <div className="col-span-3">
            <MovementTypeSelect
              id="movement-type"
              value={newExerciseMovementType}
              onChange={setNewExerciseMovementType}
            />
          </div>
        </div>
      )}
      {/* Health activity type (#1750) */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="health-activity-type" className="text-right pt-2">
          {t(
            'exercise.addExerciseDialog.healthActivityTypeLabel',
            'Health activity type'
          )}
        </Label>
        <div className="col-span-3 space-y-1">
          <HealthActivityTypeSelect
            id="health-activity-type"
            value={newExerciseHealthActivityType}
            onChange={setNewExerciseHealthActivityType}
            exercise={{
              name: newExerciseName,
              category: newExerciseCategory,
              modality: newExerciseModality,
            }}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'exercise.addExerciseDialog.healthActivityTypeHint',
              'Used when the mobile app writes your workouts to Apple Health or Health Connect.'
            )}
          </p>
        </div>
      </div>
      <ExerciseLoadConventionField
        id="load-convention"
        modality={newExerciseModality}
        value={newExerciseLoadConvention}
        onChange={setNewExerciseLoadConvention}
      />
      <ExerciseDistanceUnitField
        id="distance-unit"
        modality={newExerciseModality}
        value={newExerciseDistanceUnit}
        onChange={setNewExerciseDistanceUnit}
      />
      <BodyweightPercentageField
        id="bodyweight-percentage"
        modality={newExerciseModality}
        value={newExerciseBodyweightPercentage}
        onChange={setNewExerciseBodyweightPercentage}
        layout="row"
      />

      {/* Calories */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="calories" className="text-right">
          {t(
            'exercise.addExerciseDialog.caloriesPerHourWithUnit',
            'Calories/Hour ({{unit}})',
            { unit: getEnergyUnitString(energyUnit) }
          )}
        </Label>
        <Input
          id="calories"
          type="number"
          value={shownEnergyInput(
            manualCaloriesPerHour !== undefined
              ? manualCaloriesPerHour
              : newExerciseCalories,
            energyUnit
          ).toString()}
          onChange={(e) => {
            const raw = e.target.value;
            setManualCaloriesPerHour(
              raw === ''
                ? undefined
                : Number(kcalFromEnergyInput(Number(raw), energyUnit))
            );
          }}
          placeholder={t(
            'exercises.addCustomExerciseForm.calculated300',
            'Calculated: 300'
          )}
          className="col-span-3"
        />
        <p className="col-span-4 text-xs text-muted-foreground">
          {t(
            'exercise.addExerciseDialog.caloriesPerHourHintWithUnit',
            'Leave blank to use system calculated calories per hour ({{newExerciseCalories}} {{unit}}/hour).',
            {
              newExerciseCalories: shownEnergyInput(
                newExerciseCalories,
                energyUnit
              ),
              unit: getEnergyUnitString(energyUnit),
            }
          )}
        </p>
      </div>

      {/* Description */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="description" className="text-right mt-1">
          {t('exercise.addExerciseDialog.descriptionLabel', 'Description')}
        </Label>
        <Textarea
          id="description"
          value={newExerciseDescription}
          onChange={(e) => setNewExerciseDescription(e.target.value)}
          className="col-span-3"
        />
      </div>

      {/* Source */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="source" className="text-right">
          {t('exercise.addExerciseDialog.sourceLabel', 'Source')}
        </Label>
        <Input
          id="source"
          value={newExerciseSource}
          onChange={(e) => setNewExerciseSource(e.target.value)}
          className="col-span-3"
        />
      </div>

      {/* Force */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="force" className="text-right">
          {t('exercise.addExerciseDialog.forceLabel', 'Force')}
        </Label>
        <Select
          onValueChange={setNewExerciseForce}
          defaultValue={newExerciseForce}
        >
          <SelectTrigger className="col-span-3">
            <SelectValue
              placeholder={t(
                'exercise.addExerciseDialog.selectForcePlaceholder',
                'Select force'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="pull">
              {t('exercise.addExerciseDialog.forcePull', 'Pull')}
            </SelectItem>
            <SelectItem value="push">
              {t('exercise.addExerciseDialog.forcePush', 'Push')}
            </SelectItem>
            <SelectItem value="static">
              {t('exercise.addExerciseDialog.forceStatic', 'Static')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Level */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="level" className="text-right">
          {t('exercise.addExerciseDialog.levelLabel', 'Level')}
        </Label>
        <Select
          onValueChange={setNewExerciseLevel}
          defaultValue={newExerciseLevel}
        >
          <SelectTrigger className="col-span-3">
            <SelectValue
              placeholder={t(
                'exercise.addExerciseDialog.selectLevelPlaceholder',
                'Select level'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="beginner">
              {t('exercise.addExerciseDialog.levelBeginner', 'Beginner')}
            </SelectItem>
            <SelectItem value="intermediate">
              {t(
                'exercise.addExerciseDialog.levelIntermediate',
                'Intermediate'
              )}
            </SelectItem>
            <SelectItem value="expert">
              {t('exercise.addExerciseDialog.levelExpert', 'Expert')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Mechanic */}
      <div className="grid grid-cols-4 items-center gap-4">
        <Label htmlFor="mechanic" className="text-right">
          {t('exercise.addExerciseDialog.mechanicLabel', 'Mechanic')}
        </Label>
        <Select
          onValueChange={setNewExerciseMechanic}
          defaultValue={newExerciseMechanic}
        >
          <SelectTrigger className="col-span-3">
            <SelectValue
              placeholder={t(
                'exercise.addExerciseDialog.selectMechanicPlaceholder',
                'Select mechanic'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="isolation">
              {t('exercise.addExerciseDialog.mechanicIsolation', 'Isolation')}
            </SelectItem>
            <SelectItem value="compound">
              {t('exercise.addExerciseDialog.mechanicCompound', 'Compound')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Equipment */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="equipment" className="text-right mt-1">
          {t('exercise.addExerciseDialog.equipmentLabel', 'Equipment')}
        </Label>
        <div className="col-span-3">
          <TagInput
            id="equipment"
            value={newExerciseEquipment}
            onChange={setNewExerciseEquipment}
            suggestions={CANONICAL_EQUIPMENT}
            resolveValue={resolveCanonicalOrCustomEquipment}
            getLabel={(eq) => localizeEquipment(t, eq)}
            isCanonical={isCanonicalEquipment}
          />
        </div>
      </div>

      <ExerciseEquipmentLinkField
        id="equipment-link"
        value={form.equipmentLink.choice}
        onChange={form.equipmentLink.setChoice}
      />

      {/* Primary Muscles */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="primaryMuscles" className="text-right mt-1">
          {t(
            'exercise.addExerciseDialog.primaryMusclesLabel',
            'Primary Muscles'
          )}
        </Label>
        <div className="col-span-3">
          <TagInput
            id="primaryMuscles"
            value={newExercisePrimaryMuscles}
            onChange={setNewExercisePrimaryMuscles}
            suggestions={CANONICAL_MUSCLES}
            resolveValue={resolveCanonicalOrCustomMuscle}
            getLabel={(m) => localizeMuscle(t, m)}
            isCanonical={isCanonicalMuscle}
            showBodyMapHint
          />
        </div>
      </div>

      {/* Secondary Muscles */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="secondaryMuscles" className="text-right mt-1">
          {t(
            'exercise.addExerciseDialog.secondaryMusclesLabel',
            'Secondary Muscles'
          )}
        </Label>
        <div className="col-span-3">
          <TagInput
            id="secondaryMuscles"
            value={newExerciseSecondaryMuscles}
            onChange={setNewExerciseSecondaryMuscles}
            suggestions={CANONICAL_MUSCLES}
            resolveValue={resolveCanonicalOrCustomMuscle}
            getLabel={(m) => localizeMuscle(t, m)}
            isCanonical={isCanonicalMuscle}
            showBodyMapHint
          />
        </div>
      </div>

      {/* Instructions */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="instructions" className="text-right mt-1">
          {t(
            'exercise.addExerciseDialog.instructionsLabel',
            'Instructions (one per line)'
          )}
        </Label>
        <Textarea
          id="instructions"
          value={newExerciseInstructions}
          onChange={(e) => setNewExerciseInstructions(e.target.value)}
          className="col-span-3"
        />
      </div>

      {/* Images */}
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor="images" className="text-right mt-1">
          {t('exercise.addExerciseDialog.imagesLabel', 'Images')}
        </Label>
        <div className="col-span-3">
          <Input
            id="images"
            type="file"
            multiple
            accept="image/*"
            onChange={handleImageChange}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {newExerciseImageUrls.map((url, index) => (
              <div
                key={index}
                draggable
                onDragStart={(e) => handleDragStart(e, index)}
                onDragOver={handleDragOver}
                onDrop={(e) => handleDrop(e, index)}
                className="relative w-24 h-24 cursor-grab"
              >
                <img
                  src={url}
                  alt={t(
                    'exercises.addCustomExerciseForm.preview',
                    'preview {{index}}',
                    { index }
                  )}
                  className="w-full h-full object-cover rounded"
                />
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  className="absolute -top-2 -right-2 h-6 w-6 rounded-full"
                  onClick={() => handleRemoveImage(index)}
                >
                  <XCircle className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Button onClick={handleAddCustomExercise} disabled={isSubmitting}>
        {t('exercise.addExerciseDialog.addButton', 'Add Exercise')}
      </Button>
    </div>
  );
}
