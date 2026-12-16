import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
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
import { ToastAction } from '@/components/ui/toast';
import { toast } from '@/hooks/use-toast';
import { useCopyFoodEntriesFromYesterdayMutation } from '@/hooks/Diary/useFoodEntries';
import { CopyTimeToggle, type CopyTimeChoice } from './CopyTimeToggle';

export function CopyYesterdayButton({
  name,
  mealType,
  targetDate,
  choice,
}: {
  name: string;
  mealType: string;
  targetDate: string;
  choice?: CopyTimeChoice;
}) {
  const { t } = useTranslation();
  const { mutate, isPending } = useCopyFoodEntriesFromYesterdayMutation();
  const [draft, setDraft] = useState<{
    enabled: boolean;
    skipPrompt: boolean;
    editing: boolean;
  } | null>(null);
  const changeLabel = t('diary.changeCopy', 'Change preference');
  const copy = (enabled: boolean, skipPrompt: boolean) => {
    mutate(
      { mealType, targetDate, ...(enabled && { useCurrentTime: true }) },
      {
        onSuccess: () =>
          toast({
            title: t('diary.copiedYesterday', {
              meal: name,
              defaultValue: 'Copied {{meal}} from yesterday',
            }),
            ...(choice && {
              duration: 8000,
              action: (
                <ToastAction
                  altText={changeLabel}
                  onClick={() =>
                    setDraft({ enabled, skipPrompt, editing: true })
                  }
                >
                  {changeLabel}
                </ToastAction>
              ),
            }),
          }),
      }
    );
  };
  const start = () => {
    if (!choice || choice.skipPrompt)
      copy(!!choice?.enabled, !!choice?.skipPrompt);
    else
      setDraft({ enabled: choice.enabled, skipPrompt: false, editing: false });
  };
  const label = t('diary.copyAllFromYesterday', 'Copy all from yesterday');
  return (
    <>
      <Button
        title={label}
        aria-label={label}
        disabled={isPending}
        onClick={start}
      >
        <History className="w-4 h-4" />
      </Button>
      {draft && choice && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDraft(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {draft.editing
                  ? t('diary.copyPreference', 'Copy from yesterday preference')
                  : t('diary.copyYesterdayTitle', {
                      meal: name,
                      defaultValue: 'Copy {{meal}} from yesterday?',
                    })}
              </DialogTitle>
              <DialogDescription>
                {draft.editing
                  ? t(
                      'diary.copyFuture',
                      'Changes apply to future copies only.'
                    )
                  : draft.enabled
                    ? t(
                        'diary.copyNowHint',
                        'All copied foods will use the current time of day.'
                      )
                    : t(
                        'diary.copyOriginalHint',
                        'Each food will keep its original time.'
                      )}
              </DialogDescription>
            </DialogHeader>
            <CopyTimeToggle
              enabled={draft.enabled}
              change={(enabled) => setDraft({ ...draft, enabled })}
            />
            <div className="space-y-2 border-t pt-4">
              <label className="flex gap-2 items-center text-sm">
                <Checkbox
                  checked={draft.skipPrompt}
                  onCheckedChange={(v) =>
                    setDraft({ ...draft, skipPrompt: v === true })
                  }
                />
                {t(
                  'diary.rememberCopy',
                  'Remember my choice and don’t ask again'
                )}
              </label>
              {draft.skipPrompt && (
                <p className="text-sm text-muted-foreground">
                  {t(
                    'diary.rememberCopyHint',
                    'Saved on this device. Select “Change preference” after copying to ask again.'
                  )}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDraft(null)}>
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button
                onClick={() => {
                  choice.change(draft.enabled, draft.skipPrompt);
                  setDraft(null);
                  if (!draft.editing) copy(draft.enabled, draft.skipPrompt);
                }}
              >
                {draft.editing
                  ? t('common.save', 'Save')
                  : t('copyFoodEntryDialog.copyButton', 'Copy')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
