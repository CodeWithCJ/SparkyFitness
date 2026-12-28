import { useTranslation } from 'react-i18next';
import { toggleTrainingDay } from '@workspace/shared';
import { Label } from '@/components/ui/label';
import WeekdayPicker from '@/components/WeekdayPicker';

interface PlanTrainingDaysProps {
  days: number[];
  onChange: (days: number[]) => void;
}

/** The weekdays a rotating workout plan is trained on; optional. */
const PlanTrainingDays = ({ days, onChange }: PlanTrainingDaysProps) => {
  const { t } = useTranslation();
  const label = t('planTrainingDays.label', 'Training days (optional)');
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <WeekdayPicker
        label={label}
        days={days}
        onToggle={(day) => onChange(toggleTrainingDay(days, day))}
      />
      <p className="text-xs text-muted-foreground">
        {days.length > 0
          ? t(
              'planTrainingDays.set',
              'Coming sessions show on these days in the training calendar. A session you miss stays next.'
            )
          : t(
              'planTrainingDays.hint',
              'Pick the days you plan to train to see coming sessions in the training calendar.'
            )}
      </p>
    </div>
  );
};

export default PlanTrainingDays;
