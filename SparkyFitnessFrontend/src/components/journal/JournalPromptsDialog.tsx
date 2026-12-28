import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import {
  JOURNAL_MAX_PROMPTS,
  JOURNAL_PROMPT_MAX_LENGTH,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useUpdateJournalPromptsMutation } from '@/hooks/useJournal';

interface JournalPromptsDialogProps {
  open: boolean;
  onClose: () => void;
  /** The stored custom list, or null/undefined when the defaults apply. */
  storedPrompts: string[] | null | undefined;
  defaultPrompts: string[];
}

/**
 * Lets the owner edit the reflection prompts shown in the editor. Mount it
 * only while open so each opening starts from the current stored list.
 */
export function JournalPromptsDialog({
  open,
  onClose,
  storedPrompts,
  defaultPrompts,
}: JournalPromptsDialogProps) {
  const { t } = useTranslation();
  const updateMutation = useUpdateJournalPromptsMutation();
  const [draft, setDraft] = useState<string[]>(
    () => storedPrompts ?? defaultPrompts
  );
  const [resetToDefaults, setResetToDefaults] = useState(false);
  const [error, setError] = useState('');

  const updateDraft = (index: number, value: string) => {
    setDraft((current) =>
      current.map((prompt, itemIndex) => (itemIndex === index ? value : prompt))
    );
    setResetToDefaults(false);
    setError('');
  };

  const removePrompt = (index: number) => {
    setDraft((current) =>
      current.filter((_, itemIndex) => itemIndex !== index)
    );
    setResetToDefaults(false);
    setError('');
  };

  const addPrompt = () => {
    if (draft.length >= JOURNAL_MAX_PROMPTS) {
      setError(
        t('journal.prompts.tooMany', 'You can have up to {{max}} prompts.', {
          max: JOURNAL_MAX_PROMPTS,
        })
      );
      return;
    }
    setDraft((current) => [...current, '']);
    setResetToDefaults(false);
    setError('');
  };

  const resetDefaults = () => {
    setDraft(defaultPrompts);
    setResetToDefaults(true);
    setError('');
  };

  const save = async () => {
    if (updateMutation.isPending) return;
    if (resetToDefaults) {
      try {
        await updateMutation.mutateAsync(null);
        onClose();
      } catch (saveError) {
        setError(
          saveError instanceof Error
            ? saveError.message
            : t('journal.prompts.saveError', 'Failed to save your prompts.')
        );
      }
      return;
    }
    const cleaned = [
      ...new Set(draft.map((prompt) => prompt.trim()).filter(Boolean)),
    ];
    if (cleaned.length > JOURNAL_MAX_PROMPTS) {
      setError(
        t('journal.prompts.tooMany', 'You can have up to {{max}} prompts.', {
          max: JOURNAL_MAX_PROMPTS,
        })
      );
      return;
    }
    if (cleaned.some((prompt) => prompt.length > JOURNAL_PROMPT_MAX_LENGTH)) {
      setError(
        t(
          'journal.prompts.tooLong',
          'Each prompt can have up to {{max}} characters.',
          { max: JOURNAL_PROMPT_MAX_LENGTH }
        )
      );
      return;
    }
    try {
      await updateMutation.mutateAsync(cleaned);
      onClose();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t('journal.prompts.saveError', 'Failed to save your prompts.')
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent className="max-h-[88vh] w-[calc(100vw-1.5rem)] max-w-xl overflow-y-auto sm:w-full">
        <div className="flex items-start gap-3 pr-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-muted text-foreground">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <DialogTitle>
              {t(
                'journal.prompts.customizeTitle',
                'Customize reflection prompts'
              )}
            </DialogTitle>
            <DialogDescription className="mt-1">
              {t(
                'journal.prompts.customizeHint',
                'Add, change or remove the questions you see in the editor. Changes apply to your account.'
              )}
            </DialogDescription>
          </div>
        </div>

        <div className="space-y-2">
          {draft.length === 0 && (
            <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
              {t(
                'journal.prompts.emptyList',
                'No prompts yet. Add your own question below.'
              )}
            </p>
          )}
          {draft.map((prompt, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted-foreground">
                {index + 1}
              </span>
              <Input
                aria-label={t(
                  'journal.prompts.promptLabel',
                  'Prompt {{number}}',
                  {
                    number: index + 1,
                  }
                )}
                placeholder={t(
                  'journal.prompts.promptPlaceholder',
                  'Write a question...'
                )}
                value={prompt}
                maxLength={JOURNAL_PROMPT_MAX_LENGTH}
                onChange={(event) => updateDraft(index, event.target.value)}
                className="h-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                aria-label={t(
                  'journal.prompts.removePrompt',
                  'Remove prompt {{number}}',
                  { number: index + 1 }
                )}
                onClick={() => removePrompt(index)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addPrompt}
            disabled={draft.length >= JOURNAL_MAX_PROMPTS}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            {t('journal.prompts.addPrompt', 'Add prompt')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={resetDefaults}
            disabled={resetToDefaults}
          >
            <RotateCcw className="mr-1.5 h-4 w-4" />
            {t('journal.prompts.resetDefaults', 'Reset to defaults')}
          </Button>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t pt-3">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={updateMutation.isPending}
          >
            {t('journal.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => void save()}
            disabled={updateMutation.isPending}
          >
            <Check className="mr-1.5 h-4 w-4" />
            {updateMutation.isPending
              ? t('journal.prompts.saving', 'Saving...')
              : t('journal.prompts.save', 'Save prompts')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
