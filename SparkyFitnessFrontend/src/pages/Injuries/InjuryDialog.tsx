import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  INJURY_AREAS,
  INJURY_LIMITS,
  INJURY_SIDES,
  injuryAreaHasSide,
  todayInZone,
  type Injury,
  type InjuryArea,
  type InjurySide,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useCreateInjury, useUpdateInjury } from '@/hooks/Injuries/useInjuries';
import { areaLabel, sideLabel } from './labels';
import SafetyNote from './SafetyNote';

const SIDED = INJURY_SIDES.filter((side) => side !== 'none');

interface InjuryDialogProps {
  /** The injury to edit, or null to record a new one. */
  injury: Injury | null;
  onClose: () => void;
}

/** Mounted only while open, so the fields start from the injury. */
const InjuryDialog = ({ injury, onClose }: InjuryDialogProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const create = useCreateInjury();
  const update = useUpdateInjury();
  const today = todayInZone(timezone);

  const [area, setArea] = useState<InjuryArea>(injury?.area ?? 'calf');
  const [side, setSide] = useState<InjurySide>(
    injury && injury.side !== 'none' ? injury.side : 'left'
  );
  const [startedOn, setStartedOn] = useState(injury?.started_on ?? today);
  const [feeling, setFeeling] = useState(injury?.feeling ?? '');
  const [note, setNote] = useState(injury?.note ?? '');
  const [advice, setAdvice] = useState(injury?.advice ?? '');

  const save = () => {
    const body = {
      area,
      side: injuryAreaHasSide(area) ? side : ('none' as const),
      started_on: startedOn,
      feeling: feeling.trim() || null,
      note: note.trim() || null,
      advice: advice.trim() || null,
    };
    const options = { onSuccess: onClose };
    if (injury) update.mutate({ id: injury.id, body }, options);
    else create.mutate(body, options);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {injury
              ? t('injuries.edit', 'Edit injury')
              : t('injuries.add', 'Add injury')}
          </DialogTitle>
          <DialogDescription>
            {t('injuries.private', 'Only you can see this.')}
          </DialogDescription>
        </DialogHeader>
        <SafetyNote />
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="injury-area">
              {t('injuries.fields.area', 'Area')}
            </Label>
            <Select
              value={area}
              onValueChange={(value) => setArea(value as InjuryArea)}
            >
              <SelectTrigger id="injury-area">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INJURY_AREAS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {areaLabel(t, option)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {injuryAreaHasSide(area) && (
            <div className="space-y-1">
              <Label htmlFor="injury-side">
                {t('injuries.fields.side', 'Side')}
              </Label>
              <Select
                value={side}
                onValueChange={(value) => setSide(value as InjurySide)}
              >
                <SelectTrigger id="injury-side">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SIDED.map((option) => (
                    <SelectItem key={option} value={option}>
                      {sideLabel(t, option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="col-span-2 space-y-1">
            <Label htmlFor="injury-start">
              {t('injuries.fields.started', 'Started on')}
            </Label>
            <Input
              id="injury-start"
              type="date"
              max={today}
              value={startedOn}
              onChange={(e) => setStartedOn(e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="injury-feeling">
              {t('injuries.fields.feeling', 'What it feels like (optional)')}
            </Label>
            <Input
              id="injury-feeling"
              maxLength={INJURY_LIMITS.feeling}
              value={feeling}
              onChange={(e) => setFeeling(e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="injury-advice">
              {t(
                'injuries.fields.advice',
                'Advice from a professional (optional)'
              )}
            </Label>
            <Textarea
              id="injury-advice"
              maxLength={INJURY_LIMITS.advice}
              value={advice}
              onChange={(e) => setAdvice(e.target.value)}
            />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="injury-note">
              {t('injuries.fields.note', 'Note (optional)')}
            </Label>
            <Textarea
              id="injury-note"
              maxLength={INJURY_LIMITS.note}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={save}
            disabled={!startedOn || create.isPending || update.isPending}
          >
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default InjuryDialog;
