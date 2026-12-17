import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Send } from 'lucide-react';
import type { JournalCategory } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCreateJournalEntryMutation } from '@/hooks/useJournal';
import {
  JOURNAL_CATEGORY_FALLBACKS,
  JOURNAL_COMPOSER_CATEGORIES,
  journalCategoryPillClass,
} from './journalMeta';
import { cn } from '@/lib/utils';

interface JournalComposerProps {
  /** Diary day the new note belongs to (YYYY-MM-DD). */
  date: string;
  /** Profile shown when the draft started; binds the save to that owner. */
  ownerUserId?: string | null;
}

const JournalComposer = ({ date, ownerUserId }: JournalComposerProps) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<JournalCategory>('general');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [draftOwner, setDraftOwner] = useState<string | null | undefined>(
    undefined
  );
  const effectiveOwner =
    draftOwner === undefined ? (ownerUserId ?? null) : draftOwner;
  const mutation = useCreateJournalEntryMutation(effectiveOwner);
  const isPending = mutation.isPending;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 140)}px`;
  }, [text]);

  const handleTextChange = (value: string) => {
    if (value.trim().length > 0) {
      if (draftOwner === undefined) {
        setDraftOwner(ownerUserId ?? null);
      }
    } else {
      setDraftOwner(undefined);
    }
    setText(value);
  };

  const handleSubmit = () => {
    const entryText = text.trim();
    if (!entryText || isPending) return;
    mutation.mutate(
      { entry_date: date, category, entry_text: entryText },
      {
        onSuccess: () => {
          setDraftOwner(undefined);
          setText('');
          setCategory('general');
        },
      }
    );
  };

  return (
    <div className="space-y-2 rounded-md border border-border/50 bg-muted/20 p-2.5">
      <Textarea
        ref={textareaRef}
        value={text}
        onChange={(event) => handleTextChange(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            handleSubmit();
          }
        }}
        rows={2}
        disabled={isPending}
        aria-label={t('diary.journal.composerLabel', 'Journal note')}
        placeholder={t(
          'diary.journal.placeholder',
          'Write a note about your day…'
        )}
        className="min-h-[48px] resize-none bg-background text-sm"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label={t('diary.journal.categoryLabel', 'Note category')}
        >
          {JOURNAL_COMPOSER_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-pressed={category === cat}
              disabled={isPending}
              onClick={() => setCategory(cat)}
              className={cn(
                'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
                journalCategoryPillClass(category === cat)
              )}
            >
              {t(
                `diary.journal.categories.${cat}`,
                JOURNAL_CATEGORY_FALLBACKS[cat]
              )}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="hidden text-[10px] text-muted-foreground sm:inline">
            {t('diary.journal.shortcutHint', 'Ctrl/⌘ + Enter')}
          </span>
          <Button
            type="button"
            size="sm"
            className="h-8 px-2.5"
            onClick={handleSubmit}
            disabled={!text.trim() || isPending}
          >
            {isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="mr-1.5 h-3.5 w-3.5" />
            )}
            {t('diary.journal.save', 'Save')}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default JournalComposer;
