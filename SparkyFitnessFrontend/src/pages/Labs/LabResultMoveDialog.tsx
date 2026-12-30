import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildLabPickerOptions,
  builtinMarkerId,
  labPresetName,
  labResultMarkerId,
  type LabMarker,
  type LabMarkerLabels,
  type LabMarkerRef,
  type LabResultResponse,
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
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/hooks/use-toast';
import { useMoveLabResult } from '@/hooks/Labs/useLabResults';
import { labResultText } from './labFormat';

interface LabResultMoveDialogProps {
  result: LabResultResponse;
  markers: LabMarker[];
  labels: LabMarkerLabels;
  onOpenChange: (open: boolean) => void;
}

/**
 * Moves one misfiled result to another marker: one of the user's own, or any
 * built-in marker. The result keeps its value, unit and range.
 */
const LabResultMoveDialog = ({
  result,
  markers,
  labels,
  onOpenChange,
}: LabResultMoveDialogProps) => {
  const { t } = useTranslation();
  const move = useMoveLabResult();
  const [targetId, setTargetId] = useState('');
  const current = labResultMarkerId(result);

  const options = useMemo(
    () =>
      buildLabPickerOptions(markers, '', labels)
        .map((option) =>
          option.kind === 'custom'
            ? {
                id: option.marker.id,
                name: option.marker.name,
                ref: {
                  custom_marker_id: option.marker.markerId,
                } as LabMarkerRef,
              }
            : {
                id: builtinMarkerId(option.preset.key),
                name: labPresetName(option.preset, labels),
                ref: { marker_key: option.preset.key } as LabMarkerRef,
              }
        )
        .filter((option) => option.id !== current),
    [markers, labels, current]
  );
  const target = options.find((o) => o.id === targetId) ?? null;

  const submit = async () => {
    if (!target) return;
    await move.mutateAsync({ id: result.id, to: target.ref });
    toast({
      title: t('labs.move.done', 'Moved to {{name}}', { name: target.name }),
    });
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('labs.move.title', 'Move result')}</DialogTitle>
          <DialogDescription>
            {t(
              'labs.move.description',
              'Move {{value}} from {{date}} to another marker. Its unit and range stay as they are.',
              { value: labResultText(result), date: result.entry_date }
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="lab-move-target">
            {t('labs.move.to', 'Move to')}
          </Label>
          <Select value={targetId} onValueChange={setTargetId}>
            <SelectTrigger id="lab-move-target">
              <SelectValue
                placeholder={t('labs.move.pick', 'Choose a marker')}
              />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={() => void submit().catch(() => {})}
            disabled={!target || move.isPending}
          >
            {move.isPending
              ? t('common.saving', 'Saving...')
              : t('labs.move.confirm', 'Move')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabResultMoveDialog;
