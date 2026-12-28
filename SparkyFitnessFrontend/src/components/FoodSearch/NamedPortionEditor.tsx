import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import {
  checkFoodUnitName,
  type FoodPortionDefinition,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { foodUnitNameError } from '@/utils/foodUnitNameError';
import { NamedPortionFields } from './NamedPortionFields';

interface NamedPortionEditorProps {
  id?: string;
  unit: 'g' | 'ml' | null;
  onAdd: (definition: FoodPortionDefinition) => boolean;
  /** The food's units; a portion cannot take one of their names. */
  existingUnits?: readonly string[];
  children?: ReactNode;
}

export function NamedPortionEditor({
  id,
  unit,
  onAdd,
  existingUnits = [],
  children,
}: NamedPortionEditorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState(false);
  const close = () => {
    setOpen(false);
    setName('');
    setAmount('');
    setError(false);
  };
  const check = checkFoodUnitName(name, existingUnits);

  return (
    <div id={id} className="space-y-3 rounded-lg border p-4 transition-shadow">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {t('customFoodForm.portions', 'Named portions')}
        </h3>
        {!open && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!unit}
            onClick={() => setOpen(true)}
          >
            <Plus className="mr-1 h-4 w-4" />
            {t('customFoodForm.addPortion', 'Add portion')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {unit
          ? t(
              'customFoodForm.portionsHelp',
              'Define a package, slice, or other portion by its known weight or volume. Nutrition is calculated from this food; you can still log any gram or milliliter quantity.'
            )
          : t(
              'customFoodForm.portionsNeedReference',
              'Add a weight or volume unit first to calculate portions.'
            )}
      </p>
      {children}
      {open && unit && (
        <div className="space-y-3">
          <NamedPortionFields
            name={name}
            onNameChange={(value) => {
              setName(value);
              setError(false);
            }}
            amount={amount}
            onAmountChange={(value) => {
              setAmount(value);
              setError(false);
            }}
            unit={unit}
            previewName={name.trim()}
            error={
              (check.ok ? null : foodUnitNameError(check.reason, t)) ??
              (error
                ? t(
                    'customFoodForm.portionInvalid',
                    'Enter a unique portion name and a positive amount. A portion with this name and amount may already exist.'
                  )
                : null)
            }
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                !check.ok ||
                !Number.isFinite(Number(amount)) ||
                Number(amount) <= 0
              }
              onClick={() => {
                if (!check.ok) return;
                if (onAdd({ name: check.name, amount: Number(amount), unit }))
                  close();
                else setError(true);
              }}
            >
              {t('customFoodForm.addPortionToFood', 'Add portion to food')}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              {t('customFoodForm.cancelButton', 'Cancel')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NamedPortionSummary({
  label,
  nutrition,
  onRemove,
  children,
}: {
  label: string;
  nutrition: string;
  onRemove: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{label}</p>
          <p className="text-sm text-muted-foreground">{nutrition}</p>
        </div>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(!editing)}
          >
            {editing
              ? t('customFoodForm.hidePortionDetails', 'Hide details')
              : t('customFoodForm.editPortionDetails', 'Edit unit')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            {t('customFoodForm.removePortion', 'Remove portion')}
          </Button>
        </div>
      </div>
      {editing && children}
    </div>
  );
}
