import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

type FastingChoice = 'unknown' | 'fasting' | 'not_fasting';

const toChoice = (value: boolean | null): FastingChoice =>
  value === null ? 'unknown' : value ? 'fasting' : 'not_fasting';

const fromChoice = (choice: string): boolean | null =>
  choice === 'fasting' ? true : choice === 'not_fasting' ? false : null;

interface LabFastingControlProps {
  id: string;
  value: boolean | null;
  onChange: (value: boolean | null) => void;
  /** Shown above the choices. */
  label?: string;
  disabled?: boolean;
}

/**
 * Whether a sample was taken fasting. Three choices, because "not recorded"
 * is not "not fasting": a result saved before the flag existed has neither.
 */
export const LabFastingControl = ({
  id,
  value,
  onChange,
  label,
  disabled,
}: LabFastingControlProps) => {
  const { t } = useTranslation();
  const options: { choice: FastingChoice; text: string }[] = [
    { choice: 'unknown', text: t('labs.fasting.unknown', 'Not recorded') },
    { choice: 'fasting', text: t('labs.fasting.yes', 'Fasting') },
    { choice: 'not_fasting', text: t('labs.fasting.no', 'Not fasting') },
  ];
  return (
    <div className="space-y-1">
      <Label id={`${id}-label`}>
        {label ?? t('labs.fasting.label', 'Taken fasting?')}
      </Label>
      <RadioGroup
        aria-labelledby={`${id}-label`}
        className="flex flex-wrap gap-4"
        disabled={disabled}
        value={toChoice(value)}
        onValueChange={(choice) => onChange(fromChoice(choice))}
      >
        {options.map((option) => (
          <div key={option.choice} className="flex items-center gap-2">
            <RadioGroupItem
              id={`${id}-${option.choice}`}
              value={option.choice}
            />
            <Label htmlFor={`${id}-${option.choice}`} className="font-normal">
              {option.text}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  );
};

/** A small badge for a result's fasting state; nothing when not recorded. */
export const LabFastingBadge = ({
  fasting,
}: {
  fasting: boolean | null | undefined;
}) => {
  const { t } = useTranslation();
  if (fasting == null) return null;
  return (
    <Badge variant="outline">
      {fasting
        ? t('labs.fasting.yes', 'Fasting')
        : t('labs.fasting.no', 'Not fasting')}
    </Badge>
  );
};
