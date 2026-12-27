// pages/Exercises/ExerciseDistanceUnitField.tsx
import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  EXERCISE_DISTANCE_UNITS,
  isCardioModality,
  isExerciseDistanceUnit,
  type ExerciseDistanceUnit,
  type ExerciseModality,
} from '@workspace/shared';

const ACCOUNT_UNIT = 'account';

interface ExerciseDistanceUnitFieldProps {
  id: string;
  modality: ExerciseModality;
  /** null follows the account's distance unit. */
  value: ExerciseDistanceUnit | null;
  onChange: (value: ExerciseDistanceUnit | null) => void;
}

/**
 * "Distance unit" row of the exercise editors (#4307): the unit this exercise's
 * distance is typed and shown in, so a rower can stay in meters and a treadmill
 * in miles. Only exercises that log a time and a distance have one.
 */
export default function ExerciseDistanceUnitField({
  id,
  modality,
  value,
  onChange,
}: ExerciseDistanceUnitFieldProps) {
  const { t } = useTranslation();
  if (!isCardioModality(modality)) return null;
  const labels: Record<ExerciseDistanceUnit, string> = {
    km: t('exercise.distanceUnit.km', 'Kilometers (km)'),
    miles: t('exercise.distanceUnit.miles', 'Miles (mi)'),
    m: t('exercise.distanceUnit.m', 'Meters (m)'),
  };
  return (
    <div className="grid grid-cols-4 items-center gap-4">
      <Label htmlFor={id} className="text-right">
        {t('exercise.distanceUnit.label', 'Distance unit')}
      </Label>
      <div className="col-span-3 space-y-1">
        <Select
          value={value ?? ACCOUNT_UNIT}
          onValueChange={(v) => onChange(isExerciseDistanceUnit(v) ? v : null)}
        >
          <SelectTrigger id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ACCOUNT_UNIT}>
              {t('exercise.distanceUnit.account', 'Same as my settings')}
            </SelectItem>
            {EXERCISE_DISTANCE_UNITS.map((unit) => (
              <SelectItem key={unit} value={unit}>
                {labels[unit]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(
            'exercise.distanceUnit.hint',
            "This exercise's distance is typed and shown in this unit. Logged distances do not change."
          )}
        </p>
      </div>
    </div>
  );
}
