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
import {
  CopyTimeError,
  CopyTimeToggle,
  type CopyTimeChoice,
} from './CopyTimeToggle';

export function CopyYesterdayButton({
  name,
  mealType,
  targetDate,
  choice,
  onEditPreference,
}: {
  name: string;
  mealType: string;
  targetDate: string;
  choice?: CopyTimeChoice;
  onEditPreference?: () => void;
}) {
  const { t } = useTranslation();
  const { mutate, isPending } = useCopyFoodEntriesFromYesterdayMutation();
  const [confirming, setConfirming] = useState(false);
  const changeLabel = t('diary.changeCopy', 'Change preference');
  const copy = (enabled: boolean) => {
    mutate(
      { mealType, targetDate, ...(enabled && { useCurrentTime: true }) },
      {
        onSuccess: () =>
          toast({
            title: t('diary.copiedYesterday', {
              meal: name,
              defaultValue: 'Copied {{meal}} from yesterday',
            }),
            ...(choice &&
              onEditPreference && {
                duration: 8000,
                action: (
                  <ToastAction altText={changeLabel} onClick={onEditPreference}>
                    {changeLabel}
                  </ToastAction>
                ),
              }),
          }),
      }
    );
  };
  const start = () => {
    if (!choice || choice.skipPrompt) copy(!!choice?.enabled);
    else setConfirming(true);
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
      {confirming && choice && (
        <YesterdayChoiceDialog
          choice={choice}
          name={name}
          onCopy={copy}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function YesterdayChoiceDialog({
  choice,
  name,
  onCopy,
  onClose,
}: {
  choice: CopyTimeChoice;
  name?: string;
  onCopy?: (enabled: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [edits, setDraft] = useState<{
    enabled: boolean;
    skipPrompt: boolean;
  } | null>(null);
  const draft = edits ?? {
    enabled: choice.enabled,
    skipPrompt: !!choice.skipPrompt,
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {!onCopy
              ? t('diary.copyPreference', 'Copy from yesterday preference')
              : t('diary.copyYesterdayTitle', {
                  meal: name,
                  defaultValue: 'Copy {{meal}} from yesterday?',
                })}
          </DialogTitle>
          {choice.retry ? (
            <DialogDescription asChild>
              <div>
                <CopyTimeError retry={choice.retry} />
              </div>
            </DialogDescription>
          ) : (
            <DialogDescription>
              {!onCopy
                ? t('diary.copyFuture', 'Changes apply to future copies only.')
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
          )}
        </DialogHeader>
        {!choice.retry && (
          <>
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
                {t('diary.rememberCopy', 'Don’t ask again on this device')}
              </label>
              {draft.skipPrompt && (
                <p className="text-sm text-muted-foreground">
                  {t(
                    'diary.rememberCopyHint',
                    'Select “Change preference” after copying to ask again.'
                  )}
                </p>
              )}
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            disabled={!!choice.retry}
            onClick={() => {
              choice.change(draft.enabled, draft.skipPrompt);
              onClose();
              onCopy?.(draft.enabled);
            }}
          >
            {!onCopy
              ? t('common.save', 'Save')
              : t('copyFoodEntryDialog.copyButton', 'Copy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
