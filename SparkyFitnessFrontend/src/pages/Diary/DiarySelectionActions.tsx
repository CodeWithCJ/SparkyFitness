import { useTranslation } from 'react-i18next';
import {
  useDiarySelectionActions,
  type SelectionProps,
} from '@/hooks/Diary/useDiarySelectionActions';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import CopyFoodEntryDialog from './CopyFoodEntryDialog';

export default function DiarySelectionActions(props: SelectionProps) {
  const { rows, busy, sourceDate, timeChoice } = props;
  const { t } = useTranslation();
  const { action, setAction, selected, submit, remove, cancel, dialog } =
    useDiarySelectionActions(props);
  const disabled = busy || !rows.size;
  const first = selected[0];
  return (
    <>
      <div className="fixed bottom-20 sm:bottom-5 left-1/2 z-40 flex w-max max-w-[95vw] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-xl border bg-background p-3 shadow-lg">
        <span className="px-2 text-sm font-medium" role="status">
          {t('diarySelection.count', {
            defaultValue: '{{count}} selected',
            count: rows.size,
          })}
        </span>
        <Button size="sm" disabled={disabled} onClick={() => setAction('copy')}>
          {t('copyFoodEntryDialog.copyButton', 'Copy')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => setAction('move')}
        >
          {t('diarySelection.move', 'Move')}
        </Button>
        <Button
          size="sm"
          variant="destructive"
          disabled={disabled}
          onClick={() => setAction('delete')}
        >
          {t('common.delete', 'Delete')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={cancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
      </div>
      {first && (action === 'copy' || action === 'move') && (
        <CopyFoodEntryDialog
          isOpen
          sourceDate={sourceDate}
          sourceMealTypeId={first.typeId}
          multipleSources={selected.some((row) => row.typeId !== first.typeId)}
          selectionAction={action}
          copyTimeChoice={timeChoice}
          onClose={() => setAction(null)}
          onCopy={(date, type, quick) =>
            void submit(date, type, quick === 'now')
          }
        />
      )}
      <Dialog
        open={action === 'delete'}
        onOpenChange={(open) => {
          if (!open) setAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t('diarySelection.deleteTitle', 'Delete selected entries?')}
            </DialogTitle>
            <DialogDescription>
              {t('diarySelection.deleteDescription', {
                defaultValue: '{{count}} selected. This cannot be undone.',
                count: rows.size,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={disabled}
              onClick={() => void remove()}
            >
              {t('common.delete', 'Delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
