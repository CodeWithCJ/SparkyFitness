import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { NamedPortionFields } from './NamedPortionFields';

interface FoodUnitAmountDialogProps {
  /** The unit being added; null keeps the dialog closed. */
  name: string | null;
  /** Unit the amount is entered in: g, ml or the food's own unit. */
  unit: string;
  /** Offer Skip, for editors where the nutrients can be typed instead. */
  allowSkip?: boolean;
  /** May reject: the dialog then stays open with an error. */
  onSave: (amount: number) => Promise<void> | void;
  onSkip?: () => void;
  onClose: () => void;
}

/** Asks how much one of a newly typed unit is. */
export function FoodUnitAmountDialog(props: FoodUnitAmountDialogProps) {
  // A new name starts from an empty dialog.
  return props.name === null ? null : (
    <AmountDialog key={props.name} {...props} name={props.name} />
  );
}

function AmountDialog({
  name,
  unit,
  allowSkip = false,
  onSave,
  onSkip,
  onClose,
}: FoodUnitAmountDialogProps & { name: string }) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const parsed = Number(amount);
  const valid = Number.isFinite(parsed) && parsed > 0;

  const save = async () => {
    if (!valid || isSaving) return;
    setIsSaving(true);
    setFailed(false);
    try {
      await onSave(parsed);
    } catch {
      setFailed(true);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSaving) onClose();
      }}
    >
      <DialogContent
        className="max-w-sm"
        // Enter saves. There is no form element: this dialog opens from inside
        // other forms, and a submit would reach them.
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          if (!(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          void save();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {t('foodUnitAmount.title', {
              name,
              defaultValue: `How much is 1 ${name}?`,
            })}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t('foodUnitAmount.description', 'The size of the new unit.')}
          </DialogDescription>
        </DialogHeader>
        <NamedPortionFields
          amount={amount}
          onAmountChange={(value) => {
            setAmount(value);
            setFailed(false);
          }}
          unit={unit}
          previewName={name}
          disabled={isSaving}
          autoFocusAmount
          error={
            failed
              ? t('foodUnitAmount.saveFailed', "Couldn't save the unit")
              : null
          }
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {allowSkip && (
            <Button type="button" variant="outline" onClick={onSkip}>
              {t('foodUnitAmount.skip', 'Skip')}
            </Button>
          )}
          <Button
            type="button"
            disabled={!valid || isSaving}
            onClick={() => void save()}
          >
            {t('foodUnitAmount.save', 'Save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
