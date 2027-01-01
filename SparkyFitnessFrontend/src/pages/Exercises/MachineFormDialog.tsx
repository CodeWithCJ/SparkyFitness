import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GYM_MACHINE_BRAND_MAX,
  GYM_MACHINE_LABEL_MAX,
  GYM_MACHINE_NAME_MAX,
  GYM_MACHINE_BASE_WEIGHT_MAX_KG,
  GYM_MACHINE_NOTES_MAX,
  LOADING_POINTS_MAX,
  machineBaseWeightIn,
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
import { Switch } from '@/components/ui/switch';
import { lbsToKg } from '@/utils/unitConversions';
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

/**
 * The typed starting weight in kg, rounded as stored; null when blank,
 * undefined when it is not a valid weight.
 */
const baseWeightKgFrom = (
  text: string,
  unit: 'kg' | 'lbs'
): number | null | undefined => {
  if (text.trim() === '') return null;
  const value = Number(text.replace(',', '.'));
  if (!Number.isFinite(value) || value < 0) return undefined;
  const kg = Number((unit === 'kg' ? value : lbsToKg(value)).toFixed(3));
  return kg <= GYM_MACHINE_BASE_WEIGHT_MAX_KG ? kg : undefined;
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
  // Plate loading: the calculator subtracts the starting weight and splits
  // the plates evenly over the horns. Stones are entered as pounds, as plates.
  const { weightUnit } = usePreferences();
  const baseUnit: 'kg' | 'lbs' = weightUnit === 'kg' ? 'kg' : 'lbs';
  const [plateLoaded, setPlateLoaded] = useState(false);
  // The starting weight as typed, with the unit it was typed in; null while
  // untouched, so the stored kg is kept exactly and a unit that arrives late
  // never changes what typed text means.
  const [baseWeightDraft, setBaseWeightDraft] = useState<{
    text: string;
    unit: 'kg' | 'lbs';
  } | null>(null);
  const [horns, setHorns] = useState('2');
  // One photo per machine; a picked file is uploaded when the form is saved.
  const [photos, setPhotos] = useState<PickerImage[]>([]);
  // The weight stack (#3990), as typed; a new one starts in the lifter's unit.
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
    setPlateLoaded(machine?.plate_loaded ?? false);
    setBaseWeightDraft(null);
    setHorns(String(machine?.weight_horns ?? 2));
    setPhotos(toSavedImages(machine?.image_url ? [machine.image_url] : []));
    setStackDraft(machineStackToDraft(machine?.weight_stack, defaultStackUnit));
  });

  const baseWeightKg = baseWeightDraft
    ? baseWeightKgFrom(baseWeightDraft.text, baseWeightDraft.unit)
    : (machine?.base_weight_kg ?? null);
  const baseWeight =
    baseWeightDraft &&
    (baseWeightDraft.unit === baseUnit || baseWeightKg === undefined)
      ? baseWeightDraft.text
      : baseWeightKg == null
        ? ''
        : String(machineBaseWeightIn(baseWeightKg, baseUnit));
  const hornCount = Number(horns);
  const hornsValid =
    Number.isInteger(hornCount) &&
    hornCount >= 1 &&
    hornCount <= LOADING_POINTS_MAX;
  const plateFieldsValid =
    !plateLoaded || (baseWeightKg !== undefined && hornsValid);
  const isValid = name.trim() !== '' && plateFieldsValid && stackIssue == null;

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
          plate_loaded: plateLoaded,
          ...(hornsValid ? { weight_horns: hornCount } : {}),
          ...(baseWeightKg !== undefined
            ? { base_weight_kg: baseWeightKg }
            : {}),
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
          <div className="space-y-3 rounded-md border p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <Label htmlFor="machine-plate-loaded">
                  {t('machines.plateLoaded', 'Plate loaded')}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'machines.plateLoadedHint',
                    'The plate calculator subtracts the starting weight from the weight you log and splits the plates evenly over the horns.'
                  )}
                </p>
              </div>
              <Switch
                id="machine-plate-loaded"
                checked={plateLoaded}
                onCheckedChange={setPlateLoaded}
              />
            </div>
            {plateLoaded && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="machine-base-weight">
                    {t('machines.baseWeight', 'Starting weight ({{unit}})', {
                      unit: baseUnit === 'lbs' ? 'lb' : 'kg',
                    })}
                  </Label>
                  <Input
                    id="machine-base-weight"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    placeholder="0"
                    value={baseWeight}
                    onChange={(e) =>
                      setBaseWeightDraft({
                        text: e.target.value,
                        unit: baseUnit,
                      })
                    }
                    aria-invalid={baseWeightKg === undefined}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="machine-weight-horns">
                    {t('machines.weightHorns', 'Weight horns you load')}
                  </Label>
                  <Input
                    id="machine-weight-horns"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={LOADING_POINTS_MAX}
                    step={1}
                    value={horns}
                    onChange={(e) => setHorns(e.target.value)}
                    aria-invalid={!hornsValid}
                  />
                </div>
                <p className="col-span-2 text-xs text-muted-foreground">
                  {t(
                    'machines.baseWeightHint',
                    'What the sled or arms weigh with no plates on. Leave it blank to log plates only.'
                  )}
                </p>
              </div>
            )}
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
