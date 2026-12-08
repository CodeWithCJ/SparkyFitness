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
  useRenameLabMarker,
} from '@/hooks/Labs/useLabResults';

interface LabMarkerRenameDialogProps {
  /** One of the user's own markers; built-in markers keep their names. */
  marker: LabMarker;
  onOpenChange: (open: boolean) => void;
  /** Offered when the name is taken: merge the two markers instead. */
  onMergeInstead: () => void;
}

const LabMarkerRenameDialog = ({
  marker,
  onOpenChange,
  onMergeInstead,
}: LabMarkerRenameDialogProps) => {
  const { t } = useTranslation();
  const rename = useRenameLabMarker();
  const [name, setName] = useState(marker.name);
  const [error, setError] = useState<'taken' | 'failed' | null>(null);
  const trimmed = name.trim();

  const submit = async () => {
    if (!trimmed || !marker.markerId) return;
    setError(null);
    try {
      await rename.mutateAsync({ id: marker.markerId, name: trimmed });
      onOpenChange(false);
    } catch (err) {
      setError(labMarkerNameTaken(err) ? 'taken' : 'failed');
    }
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
          {error === 'failed' && (
            <p role="alert" className="text-sm text-destructive">
              {t('labs.rename.failed', 'Could not rename the marker.')}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={!trimmed || trimmed === marker.name || rename.isPending}
          >
            {rename.isPending
              ? t('common.saving', 'Saving...')
              : t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LabMarkerRenameDialog;
