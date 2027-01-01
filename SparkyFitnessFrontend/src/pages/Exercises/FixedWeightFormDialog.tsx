import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GYM_MACHINE_NAME_MAX,
  machineStackFromDraft,
  machineStackToDraft,
  type CreateGymMachineBody,
  type GymMachineResponse,
  type MachineStackDraft,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useOnChange } from '@/hooks/useOnChange';
import { MachineWeightStackFields } from './MachineWeightStackFields';

interface FixedWeightFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The set being edited; null adds a new one. */
  item: GymMachineResponse | null;
  onSubmit: (data: CreateGymMachineBody) => Promise<unknown>;
  isSaving: boolean;
}

/** A new set starts with one empty range, since it needs weights to save. */
const draftFor = (
  item: GymMachineResponse | null,
  unit: 'kg' | 'lbs'
): MachineStackDraft =>
  item?.weight_stack
    ? machineStackToDraft(item.weight_stack, unit)
    : { unit, ranges: [{ from: '', step: '', to: '' }], addOns: [] };

/** Add or edit a set of fixed weights: its name and the weights it has. */
export const FixedWeightFormDialog: React.FC<FixedWeightFormDialogProps> = ({
  open,
  onOpenChange,
  item,
  onSubmit,
  isSaving,
}) => {
  const { t } = useTranslation();
  const { weightUnit } = usePreferences();
  const unit = weightUnit === 'lbs' ? 'lbs' : 'kg';
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<MachineStackDraft>(() =>
    draftFor(null, unit)
  );
  const { stack, issue, rangeEnd, rangeOverlap } = machineStackFromDraft(draft);

  // Each opening is its own editing session; a slow save from an earlier
  // session must not close the dialog while another set is being edited.
  const sessionRef = useRef(0);
  useOnChange([open, item], () => {
    if (!open) return;
    sessionRef.current += 1;
    setName(item?.name ?? '');
    setDraft(draftFor(item, unit));
  });

  const isValid = name.trim() !== '' && stack != null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValid) return;
    const session = sessionRef.current;
    try {
      await onSubmit({ name: name.trim(), weight_stack: stack });
      if (sessionRef.current === session) onOpenChange(false);
    } catch {
      // The mutation already shows the error toast; keep the dialog open.
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              {item
                ? t('fixedWeights.edit', 'Edit fixed weights')
                : t('fixedWeights.add', 'Add fixed weights')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'fixedWeights.description',
                'Dumbbells, kettlebells and barbells whose weight never changes. Bars you load with plates belong under Plates & bars.'
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="fixed-weight-name">
              {t('fixedWeights.name', 'Name')}
            </Label>
            <Input
              id="fixed-weight-name"
              value={name}
              maxLength={GYM_MACHINE_NAME_MAX}
              placeholder={t(
                'fixedWeights.namePlaceholder',
                'e.g. Dumbbells rack 1'
              )}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <MachineWeightStackFields
            fixedWeights
            draft={draft}
            onChange={setDraft}
            stack={stack}
            issue={issue}
            rangeEnd={rangeEnd}
            rangeOverlap={rangeOverlap}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!isValid || isSaving}>
              {isSaving
                ? t('common.saving', 'Saving...')
                : t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
