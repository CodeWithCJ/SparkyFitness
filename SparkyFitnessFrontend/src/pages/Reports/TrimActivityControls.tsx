import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Scissors, Undo2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  useTrimActivity,
  useTrimState,
} from '@/hooks/Exercises/useActivityTrim';
import TrimActivityDialog from './TrimActivityDialog';

/** Trim, the Trimmed mark and Undo, for an activity with a route. */
const TrimActivityControls = ({ entryId }: { entryId: string }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data: state } = useTrimState(entryId);
  const { trim, undo } = useTrimActivity(entryId);
  if (!state?.can_trim) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {state.trimmed && (
        <>
          <Badge variant="secondary">
            {t('reports.trim.trimmed', 'Trimmed')}
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            disabled={undo.isPending}
            onClick={() => undo.mutate()}
          >
            <Undo2 className="mr-1 h-4 w-4" />
            {t('reports.trim.undo', 'Undo')}
          </Button>
        </>
      )}
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Scissors className="mr-1 h-4 w-4" />
        {t('reports.trim.action', 'Trim')}
      </Button>
      {open && (
        <TrimActivityDialog
          state={state}
          saving={trim.isPending}
          onClose={() => setOpen(false)}
          onSave={(window) =>
            trim.mutate(window, { onSuccess: () => setOpen(false) })
          }
        />
      )}
    </div>
  );
};

export default TrimActivityControls;
