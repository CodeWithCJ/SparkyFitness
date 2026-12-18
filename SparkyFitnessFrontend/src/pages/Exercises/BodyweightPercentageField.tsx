import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslation } from 'react-i18next';
import { isBodyweightModality, type ExerciseModality } from '@workspace/shared';

interface BodyweightPercentageFieldProps {
  id: string;
  modality: ExerciseModality;
  value: number;
  onChange: (value: number) => void;
  layout?: 'stacked' | 'row';
}

export default function BodyweightPercentageField({
  id,
  modality,
  value,
  onChange,
  layout = 'stacked',
}: BodyweightPercentageFieldProps) {
  const { t } = useTranslation();

  if (!isBodyweightModality(modality)) {
    return null;
  }

  const input = (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          min={1}
          max={200}
          step="1"
          value={Number.isFinite(value) ? value : 100}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            onChange(
              Number.isFinite(parsed) && parsed > 0
                ? Math.min(200, parsed)
                : 100
            );
          }}
          className="w-28"
        />
        <span className="text-sm text-muted-foreground">%</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          'exercises.bodyweightPercentageHelp',
          'Percentage of your body weight moved (e.g. 65% for push-ups, 100% for pull-ups).'
        )}
      </p>
    </div>
  );

  if (layout === 'row') {
    return (
      <div className="grid grid-cols-4 items-start gap-4">
        <Label htmlFor={id} className="text-right pt-2">
          {t('exercises.bodyweightPercentage', 'Bodyweight %')}
        </Label>
        <div className="col-span-3">{input}</div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {t('exercises.bodyweightPercentage', 'Bodyweight %')}
      </Label>
      {input}
    </div>
  );
}
