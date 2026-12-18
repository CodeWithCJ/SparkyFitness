import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { Pencil, Trash2 } from 'lucide-react';
import {
  journalEntryPhotoIds,
  journalPhotoPath,
  type JournalEntryResponse,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  dayToDate,
  journalCategoryLabel,
  journalCategoryMeta,
} from './journalConfig';
import { JournalEntryMarkdown } from './JournalEntryMarkdown';
import { JournalYourDay } from './JournalYourDay';

interface JournalViewDialogProps {
  entry: JournalEntryResponse | null;
  canWrite: boolean;
  onClose: () => void;
  onEdit: (entry: JournalEntryResponse) => void;
  onDelete: (entry: JournalEntryResponse) => void;
  onTag: (tag: string) => void;
}

function formatEntryDateTime(entry: JournalEntryResponse): string {
  const date = dayToDate(entry.entry_date);
  const dateText = format(date, 'EEEE, MMMM d, yyyy');
  const [hourText, minuteText] = entry.entry_time.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour) || minuteText === undefined) return dateText;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${dateText} · ${displayHour}:${minuteText} ${suffix}`;
}

export function JournalViewDialog({
  entry,
  canWrite,
  onClose,
  onEdit,
  onDelete,
  onTag,
}: JournalViewDialogProps) {
  const { t } = useTranslation();
  if (!entry) return null;
  const meta = journalCategoryMeta(entry.category);
  const CategoryIcon = meta.icon;
  const referenced = new Set(journalEntryPhotoIds(entry.entry_text));
  const extraPhotos = entry.photos.filter((photo) => !referenced.has(photo.id));

  return (
    <Dialog
      open={Boolean(entry)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] w-[calc(100vw-1.5rem)] max-w-3xl overflow-y-auto p-0 sm:w-full">
        <header className="border-b px-5 py-4 pr-12">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 text-xs text-muted-foreground">
              <CategoryIcon className="h-3.5 w-3.5" aria-hidden />
              {journalCategoryLabel(t, entry.category)}
            </span>
            {entry.is_draft && (
              <Badge variant="secondary" className="text-[10px]">
                {t('journal.draft', 'Draft')}
              </Badge>
            )}
          </div>
          <DialogTitle className="text-xl font-semibold">
            {entry.title.trim() || t('journal.untitled', 'Untitled entry')}
          </DialogTitle>
          <DialogDescription>{formatEntryDateTime(entry)}</DialogDescription>
        </header>

        <div className="grid gap-5 p-5 sm:grid-cols-[1fr_240px]">
          <div className="min-w-0">
            {entry.entry_text.trim() ? (
              <JournalEntryMarkdown
                entryText={entry.entry_text}
                photos={entry.photos}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('journal.editor.nothingWritten', 'Nothing written yet.')}
              </p>
            )}
            {extraPhotos.length > 0 && (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {extraPhotos.map((photo) => (
                  <img
                    key={photo.id}
                    src={journalPhotoPath(photo.id)}
                    alt={t('journal.pictureAlt', 'Journal picture')}
                    loading="lazy"
                    className="max-h-48 w-full rounded-lg border object-cover"
                  />
                ))}
              </div>
            )}
            {entry.tags.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {entry.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onTag(tag)}
                    className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium transition-colors hover:bg-primary/10"
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
          </div>
          <aside className="space-y-3">
            <JournalYourDay day={entry.entry_date} />
          </aside>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
          {canWrite && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => onEdit(entry)}
              >
                <Pencil className="mr-1.5 h-4 w-4" />
                {t('journal.editEntry', 'Edit entry')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => onDelete(entry)}
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                {t('journal.delete', 'Delete')}
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            className="ml-auto"
            onClick={onClose}
          >
            {t('journal.close', 'Close')}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
