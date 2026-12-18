import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface NamedPortionFieldsProps {
  /** Omit with `onNameChange` when the name is already chosen. */
  name?: string;
  onNameChange?: (name: string) => void;
  amount: string;
  onAmountChange: (amount: string) => void;
  /** Unit the amount is entered in: g, ml or the food's own unit. */
  unit: string;
  /** The name shown in the "1 name = amount unit" line. */
  previewName: string;
  error?: string | null;
  disabled?: boolean;
  autoFocusAmount?: boolean;
}

/** The "name, amount" inputs shared by named portions and typed units. */
export function NamedPortionFields({
  name,
  onNameChange,
  amount,
  onAmountChange,
  unit,
  previewName,
  error,
  disabled,
  autoFocusAmount,
}: NamedPortionFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="space-y-3">
      <div
        className={onNameChange ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3'}
      >
        {onNameChange && (
          <div>
            <Label htmlFor={`${id}-name`}>
              {t('customFoodForm.portionName', 'Portion name')}
            </Label>
            <Input
              id={`${id}-name`}
              value={name}
              disabled={disabled}
              placeholder={t(
                'customFoodForm.portionNamePlaceholder',
                'e.g. Package'
              )}
              onChange={(event) => onNameChange(event.target.value)}
            />
          </div>
        )}
        <div>
          <Label htmlFor={`${id}-amount`}>
            {unit === 'g'
              ? t('customFoodForm.portionWeight', 'Weight (g)')
              : unit === 'ml'
                ? t('customFoodForm.portionVolume', 'Volume (ml)')
                : t('foodUnitAmount.amount', {
                    unit,
                    defaultValue: `Amount (${unit})`,
                  })}
          </Label>
          <Input
            id={`${id}-amount`}
            type="number"
            min="0"
            step="any"
            value={amount}
            disabled={disabled}
            autoFocus={autoFocusAmount}
            onChange={(event) => onAmountChange(event.target.value)}
          />
        </div>
      </div>
      {previewName && Number(amount) > 0 && (
        <p className="text-sm">
          1 {previewName} = {amount} {unit}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
