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
}

const JournalComposer = ({ date }: JournalComposerProps) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [category, setCategory] = useState<JournalCategory>('general');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mutation = useCreateJournalEntryMutation();
  const isPending = mutation.isPending;

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
  }, [text]);

  const handleSubmit = () => {
    const entryText = text.trim();
    if (!entryText || isPending) return;
    mutation.mutate(
      { entry_date: date, category, entry_text: entryText },
      {
        onSuccess: () => {
          setText('');
          setCategory('general');
        },
      }
    );
  };

  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
      <Textarea
        ref={textareaRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            handleSubmit();
          }
        }}
        rows={3}
        aria-label={t('diary.journal.composerLabel', 'Journal note')}
        placeholder={t(
          'diary.journal.placeholder',
          'Write a note about your day…'
        )}
        className="min-h-[76px] resize-none bg-background"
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
              onClick={() => setCategory(cat)}
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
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
        <div className="flex items-center gap-2">
          <span className="hidden text-[11px] text-muted-foreground sm:inline">
            {t('diary.journal.shortcutHint', 'Ctrl/⌘ + Enter')}
          </span>
          <Button
            type="button"
            size="sm"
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
