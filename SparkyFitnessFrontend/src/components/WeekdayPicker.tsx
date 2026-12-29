import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { weekdayLabel } from '@/utils/runPrograms';

interface WeekdayPickerProps {
  /** What the days are for, read out as the group's name. */
  label: string;
  /** The chosen weekdays, 0 = Sunday. */
  days: readonly number[];
  disabled?: boolean;
  onToggle: (day: number) => void;
}

/** One button per weekday, any number of which can be on. */
const WeekdayPicker = ({
  label,
  days,
  disabled,
  onToggle,
}: WeekdayPickerProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {Array.from({ length: 7 }, (_, day) => {
        const on = days.includes(day);
        return (
          <Button
            key={day}
            type="button"
            size="sm"
            variant={on ? 'default' : 'outline'}
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(day)}
          >
            {weekdayLabel(day, locale)}
          </Button>
        );
      })}
    </div>
  );
};

export default WeekdayPicker;
