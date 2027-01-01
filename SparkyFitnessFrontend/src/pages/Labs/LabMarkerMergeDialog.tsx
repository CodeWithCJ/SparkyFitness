import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  labMarkerRef,
  type LabMarker,
  type MergeLabMarkersBody,
  type MergeLabMarkersResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { useMergeLabMarkers } from '@/hooks/Labs/useLabResults';

interface LabMarkerMergeDialogProps {
  markers: LabMarker[];
  /** A marker to start with as one of the markers merged away. */
  initialSource?: LabMarker | null;
  onOpenChange: (open: boolean) => void;
  /** Called with the target's id after a merge. */
  onMerged: (targetId: string) => void;
}

/**
 * Merges duplicate markers: every result of the ticked markers moves to the
 * kept one. A preview shows what will move before anything changes.
 */
const LabMarkerMergeDialog = ({
  markers,
  initialSource,
  onOpenChange,
  onMerged,
}: LabMarkerMergeDialogProps) => {
  const { t } = useTranslation();
  const merge = useMergeLabMarkers();
  const [targetId, setTargetId] = useState<string>('');
  const [sourceIds, setSourceIds] = useState<string[]>(
    initialSource ? [initialSource.id] : []
  );
  // A preview with the selection it was made for.
  const [previewed, setPreviewed] = useState<{
    key: string;
    data: MergeLabMarkersResponse;
  } | null>(null);

  const target = markers.find((m) => m.id === targetId) ?? null;
  const sources = useMemo(
    () => markers.filter((m) => sourceIds.includes(m.id) && m.id !== targetId),
    [markers, sourceIds, targetId]
  );
  const ready = target !== null && sources.length > 0;
  const selectionKey = JSON.stringify([
    targetId,
    sources.map((m) => m.id).sort(),
  ]);
  // Shown only for the selection it was made for, so a late answer for an
  // earlier choice never stands in for the current one.
  const preview = previewed?.key === selectionKey ? previewed.data : null;

  const body = (dryRun: boolean): MergeLabMarkersBody | null =>
    target
      ? {
          target: labMarkerRef(target),
          sources: sources.map(labMarkerRef),
          dry_run: dryRun,
        }
      : null;

  const toggle = (id: string, on: boolean) => {
    setPreviewed(null);
    setSourceIds((ids) =>
      on ? [...ids, id] : ids.filter((other) => other !== id)
    );
  };

  const runPreview = async () => {
    const request = body(true);
    if (!request) return;
    const key = selectionKey;
    try {
      setPreviewed({ key, data: await merge.mutateAsync(request) });
    } catch {
      // The mutation shows the error.
    }
  };

  const runMerge = async () => {
    const request = body(false);
    if (!request || !target) return;
    let done: MergeLabMarkersResponse;
    try {
      done = await merge.mutateAsync(request);
    } catch {
      // The mutation shows the error; nothing was changed.
      return;
    }
    toast({
      title: t('labs.merge.done', {
        count: done.moved,
        name: target.name,
        defaultValue_one: 'Moved {{count}} result to {{name}}',
        defaultValue_other: 'Moved {{count}} results to {{name}}',
      }),
    });
    onMerged(target.id);
    onOpenChange(false);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('labs.merge.title', 'Merge markers')}</DialogTitle>
          <DialogDescription>
            {t(
              'labs.merge.description',
              'Move every result of the ticked markers to the marker you keep. Your own markers that are merged away are deleted, and their names are remembered so later imports use the kept marker.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="lab-merge-target">
              {t('labs.merge.keep', 'Keep this marker')}
            </Label>
            <Select
              value={targetId}
              onValueChange={(id) => {
                setTargetId(id);
                setPreviewed(null);
              }}
            >
              <SelectTrigger id="lab-merge-target">
                <SelectValue
                  placeholder={t('labs.merge.pickTarget', 'Choose a marker')}
                />
              </SelectTrigger>
              <SelectContent>
                {markers.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('labs.merge.sources', 'Merge into it')}
            </legend>
            <ul className="max-h-60 space-y-2 overflow-y-auto rounded-md border p-2">
              {markers
                .filter((m) => m.id !== targetId)
                .map((m) => (
                  <li key={m.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`lab-merge-${m.id}`}
                      checked={sourceIds.includes(m.id)}
                      onCheckedChange={(on) => toggle(m.id, on === true)}
                    />
                    <Label
                      htmlFor={`lab-merge-${m.id}`}
                      className="font-normal"
                    >
                      {m.name}
                    </Label>
                  </li>
                ))}
            </ul>
          </fieldset>

          {preview && target && (
            <div
              role="status"
              className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm"
            >
              <p>
                {t('labs.merge.previewMoved', {
                  count: preview.moved,
                  name: target.name,
                  defaultValue_one: '{{count}} result will move to {{name}}.',
                  defaultValue_other:
                    '{{count}} results will move to {{name}}.',
                })}
              </p>
              {preview.deleted_markers > 0 && (
                <p>
                  {t('labs.merge.previewDeleted', {
                    count: preview.deleted_markers,
                    defaultValue_one:
                      '{{count}} marker of your own will be deleted.',
                    defaultValue_other:
                      '{{count}} markers of your own will be deleted.',
                  })}
                </p>
              )}
              {preview.unit_conflicts.map((conflict) => (
                <p key={conflict.unit} className="text-destructive">
                  {t('labs.merge.unitConflict', {
                    count: conflict.count,
                    unit: conflict.unit,
                    defaultValue_one:
                      '{{count}} result is in {{unit}}, another unit. It is not converted, and the chart shows one unit at a time.',
                    defaultValue_other:
                      '{{count}} results are in {{unit}}, another unit. They are not converted, and the chart shows one unit at a time.',
                  })}
                </p>
              ))}
              {preview.same_day.length > 0 && (
                <p>
                  {t(
                    'labs.merge.sameDay',
                    'These days will have more than one result: {{days}}. You can delete the extra ones afterwards.',
                    {
                      days: preview.same_day
                        .map((d) => d.entry_date)
                        .join(', '),
                    }
                  )}
                </p>
              )}
              <p className="font-medium">
                {t('labs.merge.cannotUndo', 'This cannot be undone.')}
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {preview ? (
            <Button
              variant="destructive"
              disabled={!ready || merge.isPending}
              onClick={() => void runMerge()}
            >
              {t('labs.merge.confirm', 'Merge')}
            </Button>
          ) : (
            <Button
              disabled={!ready || merge.isPending}
              onClick={() => void runPreview()}
            >
              {t('labs.merge.preview', 'Preview')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabMarkerMergeDialog;
