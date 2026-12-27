import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GYM_MACHINE_BRAND_MAX,
  GYM_MACHINE_LABEL_MAX,
  GYM_MACHINE_NAME_MAX,
  GYM_MACHINE_NOTES_MAX,
  machineStackFromDraft,
  machineStackToDraft,
  type CreateGymMachineBody,
  type GymMachineResponse,
  type MachineStackDraft,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useOnChange } from '@/hooks/useOnChange';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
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
import { useGyms } from '@/hooks/Gyms/useGyms';
import { FoodImagePicker } from '@/components/FoodSearch/FoodImagePicker';
import { toSavedImages, type PickerImage } from '@/utils/imagePickerItems';
import { MachineWeightStackFields } from './MachineWeightStackFields';

/** What the person did with the machine's photo in the form. */
export type MachinePhotoChange =
  { kind: 'unchanged' } | { kind: 'set'; file: File } | { kind: 'remove' };

interface MachineFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The machine being edited; omit to add a new one. */
  machine?: GymMachineResponse | null;
  onSubmit: (
    data: CreateGymMachineBody,
    photo: MachinePhotoChange
  ) => Promise<unknown>;
  isSaving: boolean;
}

const optionalText = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

export const MachineFormDialog: React.FC<MachineFormDialogProps> = ({
  open,
  onOpenChange,
  machine,
  onSubmit,
  isSaving,
}) => {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [label, setLabel] = useState('');
  const [brand, setBrand] = useState('');
  const [notes, setNotes] = useState('');
  const { data: gyms } = useGyms({ enabled: open });
  // Undefined until picked: an edit keeps the machine's gym, a new machine
  // goes to the default one.
  const [pickedGym, setPickedGym] = useState<string | null | undefined>();
  const gymId =
    pickedGym !== undefined
      ? pickedGym
      : machine
        ? (machine.gym_id ?? null)
        : (gyms?.find((gym) => gym.is_default)?.id ?? null);
  // One photo per machine; a picked file is uploaded when the form is saved.
  const [photos, setPhotos] = useState<PickerImage[]>([]);
  // The weight stack (#3990), as typed; a new one starts in the lifter's unit.
  const { weightUnit } = usePreferences();
  const defaultStackUnit = weightUnit === 'lbs' ? 'lbs' : 'kg';
  const [stackDraft, setStackDraft] = useState<MachineStackDraft>(() =>
    machineStackToDraft(null, defaultStackUnit)
  );
  const {
    stack,
    issue: stackIssue,
    rangeEnd: stackRangeEnd,
    rangeOverlap: stackRangeOverlap,
  } = machineStackFromDraft(stackDraft);

  // Each opening is its own editing session; a slow save from an earlier
  // session must not close the dialog while another machine is being edited.
  const sessionRef = useRef(0);

  useOnChange([open, machine], () => {
    if (!open) return;
    sessionRef.current += 1;
    setName(machine?.name ?? '');
    setLabel(machine?.label ?? '');
    setBrand(machine?.brand ?? '');
    setNotes(machine?.notes ?? '');
    setPickedGym(undefined);
    setPhotos(toSavedImages(machine?.image_url ? [machine.image_url] : []));
    setStackDraft(machineStackToDraft(machine?.weight_stack, defaultStackUnit));
  });

  const isValid = name.trim() !== '' && stackIssue == null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValid) return;
    const session = sessionRef.current;
    const photo = photos[0];
    const photoChange: MachinePhotoChange =
      photo?.kind === 'new'
        ? { kind: 'set', file: photo.file }
        : !photo && machine?.image_url
          ? { kind: 'remove' }
          : { kind: 'unchanged' };
    try {
      await onSubmit(
        {
          name: name.trim(),
          label: optionalText(label),
          brand: optionalText(brand),
          notes: optionalText(notes),
          weight_stack: stack,
          ...(gyms && gyms.length > 0 ? { gym_id: gymId } : {}),
        },
        photoChange
      );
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
              {machine
                ? t('machines.editMachine', 'Edit machine')
                : t('machines.addMachine', 'Add machine')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'machines.formDescription',
                'Save a machine from your gym with its number and your settings, then pick it for an exercise in a workout preset.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2 space-y-2">
              <Label htmlFor="machine-name">{t('machines.name', 'Name')}</Label>
              <Input
                id="machine-name"
                value={name}
                maxLength={GYM_MACHINE_NAME_MAX}
                placeholder={t('machines.namePlaceholder', 'e.g. Chest press')}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="machine-label">
                {t('machines.label', 'Number')}
              </Label>
              <Input
                id="machine-label"
                value={label}
                maxLength={GYM_MACHINE_LABEL_MAX}
                placeholder={t('machines.labelPlaceholder', 'e.g. R04')}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="machine-brand">
              {t('machines.brand', 'Brand')}
            </Label>
            <Input
              id="machine-brand"
              value={brand}
              maxLength={GYM_MACHINE_BRAND_MAX}
              onChange={(e) => setBrand(e.target.value)}
            />
          </div>
          {gyms && gyms.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="machine-gym">{t('machines.gym', 'Gym')}</Label>
              <Select
                value={gymId ?? 'none'}
                onValueChange={(value) =>
                  setPickedGym(value === 'none' ? null : value)
                }
              >
                <SelectTrigger id="machine-gym">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">
                    {t('gyms.noGym', 'No gym')}
                  </SelectItem>
                  {gyms.map((gym) => (
                    <SelectItem key={gym.id} value={gym.id}>
                      {gym.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="machine-notes">
              {t('machines.notes', 'Settings & notes')}
            </Label>
            <Textarea
              id="machine-notes"
              value={notes}
              maxLength={GYM_MACHINE_NOTES_MAX}
              placeholder={t(
                'machines.notesPlaceholder',
                'e.g. Seat 4, back pad 2, low grip'
              )}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <FoodImagePicker
            items={photos}
            onItemsChange={setPhotos}
            idPrefix="machine"
            labelText={t('machines.photo', 'Photo')}
            maxImages={1}
            helpText={t(
              'machines.photoHint',
              'One photo per machine. Remove it to choose another.'
            )}
          />
          <MachineWeightStackFields
            draft={stackDraft}
            onChange={setStackDraft}
            stack={stack}
            issue={stackIssue}
            rangeEnd={stackRangeEnd}
            rangeOverlap={stackRangeOverlap}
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
