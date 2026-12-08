import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LabMarker } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  labMarkerNameTaken,
  useRenameBuiltinLabMarker,
  useRenameLabMarker,
} from '@/hooks/Labs/useLabResults';

interface LabMarkerRenameDialogProps {
  /**
   * The marker to rename. A built-in marker gets the user's own name, shown in
   * place of the catalog name, and can go back to it.
   */
  marker: LabMarker;
  /** For a built-in marker that has a name of the user's: its catalog name. */
  catalogName?: string;
  onOpenChange: (open: boolean) => void;
  /** Offered when the name is taken: merge the two markers instead. */
  onMergeInstead: () => void;
}

const LabMarkerRenameDialog = ({
  marker,
  catalogName,
  onOpenChange,
  onMergeInstead,
}: LabMarkerRenameDialogProps) => {
  const { t } = useTranslation();
  const renameCustom = useRenameLabMarker();
  const renameBuiltin = useRenameBuiltinLabMarker();
  const pending = renameCustom.isPending || renameBuiltin.isPending;
  const [name, setName] = useState(marker.name);
  const [error, setError] = useState<'taken' | 'failed' | null>(null);
  const trimmed = name.trim();

  const save = async (next: string | null) => {
    setError(null);
    try {
      if (marker.markerKey) {
        await renameBuiltin.mutateAsync({ key: marker.markerKey, name: next });
      } else if (marker.markerId && next) {
        await renameCustom.mutateAsync({ id: marker.markerId, name: next });
      } else {
        return;
      }
      onOpenChange(false);
    } catch (err) {
      setError(labMarkerNameTaken(err) ? 'taken' : 'failed');
    }
  };

  const submit = async () => {
    if (!trimmed) return;
    await save(trimmed);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('labs.rename.title', 'Rename marker')}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Label htmlFor="lab-rename">{t('labs.rename.name', 'Name')}</Label>
          <Input
            id="lab-rename"
            value={name}
            maxLength={120}
            autoFocus
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
          {error === 'taken' && (
            <div role="alert" className="space-y-1 text-sm text-destructive">
              <p>
                {t(
                  'labs.rename.taken',
                  'You already have a marker with that name.'
                )}
              </p>
              <Button
                type="button"
                variant="link"
                className="h-auto p-0"
                onClick={onMergeInstead}
              >
                {t('labs.rename.mergeInstead', 'Merge them instead')}
              </Button>
            </div>
          )}
          {marker.markerKey && (
            <p className="text-xs text-muted-foreground">
              {t(
                'labs.rename.builtinHint',
                'Only you see this name. Reports that print it are matched to this marker.'
              )}
            </p>
          )}
          {error === 'failed' && (
            <p role="alert" className="text-sm text-destructive">
              {t('labs.rename.failed', 'Could not rename the marker.')}
            </p>
          )}
        </form>
        <DialogFooter>
          {catalogName && (
            <Button
              variant="ghost"
              className="sm:mr-auto"
              disabled={pending}
              onClick={() => void save(null)}
            >
              {t('labs.rename.reset', 'Use "{{name}}"', { name: catalogName })}
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={!trimmed || trimmed === marker.name || pending}
          >
            {pending
              ? t('common.saving', 'Saving...')
              : t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabMarkerRenameDialog;
