import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GYM_EQUIPMENT,
  GYM_FEATURES,
  GYM_MAX_DUMBBELL_KG,
  GYM_NAME_MAX,
  GYM_STARTING_SETS,
  gymStartingSet,
  type CreateGymBody,
  type GymEquipment,
  type GymFeature,
  type GymResponse,
  type GymStartingSet,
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  gymEquipmentLabel,
  gymFeatureLabel,
  gymStartingSetLabel,
} from '@/utils/gyms';

interface GymFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The gym being edited; omit to add one. */
  gym?: GymResponse | null;
  onSubmit: (data: CreateGymBody) => Promise<unknown>;
  isSaving: boolean;
}

interface TypedLimit {
  text: string;
  unit: 'kg' | 'lbs';
}

const toggle = <T,>(list: T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

export const GymFormDialog: React.FC<GymFormDialogProps> = ({
  open,
  onOpenChange,
  gym,
  onSubmit,
  isSaving,
}) => {
  const { t } = useTranslation();
  const { weightUnit, convertWeight } = usePreferences();
  const dumbbellUnit = weightUnit === 'kg' ? 'kg' : 'lbs';
  const [name, setName] = useState('');
  const [equipment, setEquipment] = useState<GymEquipment[]>([]);
  const [features, setFeatures] = useState<GymFeature[]>([]);
  // The text typed, with the unit it was typed in; null until the field is used.
  const [typed, setTyped] = useState<TypedLimit | null>(null);
  // Each time the dialog opens or changes gym, so a late save cannot close it.
  const sessionRef = useRef(0);
  const [isDefault, setIsDefault] = useState(false);
  const [startingSet, setStartingSet] = useState<GymStartingSet | null>(null);

  const shownDumbbell =
    gym?.max_dumbbell_kg != null
      ? String(
          Math.round(
            convertWeight(gym.max_dumbbell_kg, 'kg', dumbbellUnit) * 10
          ) / 10
        )
      : '';

  useOnChange([open, gym], () => {
    sessionRef.current += 1;
    if (!open) return;
    setName(gym?.name ?? '');
    setEquipment(GYM_EQUIPMENT.filter((item) => gym?.equipment.includes(item)));
    setFeatures(GYM_FEATURES.filter((item) => gym?.features.includes(item)));
    setTyped(null);
    setIsDefault(gym?.is_default ?? false);
    setStartingSet(null);
  });

  const chooseStartingSet = (set: GymStartingSet) => {
    const starting = gymStartingSet(set);
    setStartingSet(set);
    setEquipment(starting.equipment);
    setFeatures(starting.features);
  };

  const dumbbell = typed?.text ?? shownDumbbell;
  const dumbbellKg =
    dumbbell.trim() === ''
      ? null
      : convertWeight(Number(dumbbell), typed?.unit ?? dumbbellUnit, 'kg');
  const dumbbellValid =
    dumbbellKg === null ||
    (dumbbellKg > 0 && dumbbellKg <= GYM_MAX_DUMBBELL_KG);
  const isValid = name.trim() !== '' && dumbbellValid;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValid) return;
    const session = sessionRef.current;
    try {
      await onSubmit({
        name: name.trim(),
        equipment,
        features,
        // Untouched text is not converted back, so it cannot drift.
        max_dumbbell_kg:
          gym && typed === null
            ? gym.max_dumbbell_kg
            : dumbbellKg === null
              ? null
              : Math.round(dumbbellKg * 100) / 100,
        ...(isDefault ? { is_default: true as const } : {}),
      });
      if (session === sessionRef.current) onOpenChange(false);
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
              {gym
                ? t('gyms.editGym', 'Edit gym')
                : t('gyms.addGym', 'Add gym')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'gyms.formDescription',
                'Say what this place has. Workouts there mark exercises it cannot do.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="gym-name">{t('gyms.name', 'Name')}</Label>
            <Input
              id="gym-name"
              value={name}
              maxLength={GYM_NAME_MAX}
              placeholder={t('gyms.namePlaceholder', 'e.g. Home')}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>

          {!gym && (
            <div className="space-y-2">
              <Label>{t('gyms.startWith', 'Start with')}</Label>
              <div className="flex flex-wrap gap-2">
                {GYM_STARTING_SETS.map((set) => (
                  <Button
                    key={set}
                    type="button"
                    size="sm"
                    variant={startingSet === set ? 'default' : 'outline'}
                    aria-pressed={startingSet === set}
                    onClick={() => chooseStartingSet(set)}
                  >
                    {gymStartingSetLabel(t, set)}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('gyms.equipment', 'Equipment')}
            </legend>
            <p className="text-xs text-muted-foreground">
              {t('gyms.bodyweightAlways', 'Bodyweight is always available.')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {GYM_EQUIPMENT.map((item) => (
                <label key={item} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={equipment.includes(item)}
                    onCheckedChange={() =>
                      setEquipment((list) => toggle(list, item))
                    }
                  />
                  {gymEquipmentLabel(t, item)}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('gyms.alsoHas', 'Also has')}
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {GYM_FEATURES.map((item) => (
                <label key={item} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={features.includes(item)}
                    onCheckedChange={() =>
                      setFeatures((list) => toggle(list, item))
                    }
                  />
                  {gymFeatureLabel(t, item)}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="gym-dumbbell">
              {t('gyms.heaviestDumbbell', 'Heaviest dumbbell ({{unit}})', {
                unit: dumbbellUnit,
              })}
            </Label>
            <Input
              id="gym-dumbbell"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={dumbbell}
              placeholder={t('gyms.optional', 'Optional')}
              onChange={(e) =>
                setTyped({ text: e.target.value, unit: dumbbellUnit })
              }
            />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={isDefault}
              // The default only moves by choosing another gym.
              disabled={gym?.is_default === true}
              onCheckedChange={(checked) => setIsDefault(checked === true)}
            />
            {t('gyms.useAsDefault', 'Default gym')}
          </label>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={!isValid || isSaving}>
              {t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
