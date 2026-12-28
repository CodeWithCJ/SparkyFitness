import { useTranslation } from 'react-i18next';
import { format, isToday } from 'date-fns';
import {
  BookOpen,
  Copy,
  Image as ImageIcon,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  journalPhotoPath,
  journalPlainText,
  type JournalEntryResponse,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  dayToDate,
  journalCategoryLabel,
  journalCategoryMeta,
} from './journalConfig';

function formatEntryTime(time: string): string {
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour) || minuteText === undefined) return time;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 === 0 ? 12 : hour % 12;
  return `${displayHour}:${minuteText} ${suffix}`;
}

interface JournalEntryListProps {
  entries: JournalEntryResponse[];
  canWrite: boolean;
  onView: (entry: JournalEntryResponse) => void;
  onEdit: (entry: JournalEntryResponse) => void;
  onDuplicate: (entry: JournalEntryResponse) => void;
  onDelete: (entry: JournalEntryResponse) => void;
  onTag: (tag: string) => void;
}

export function JournalEntryList({
  entries,
  canWrite,
  onView,
  onEdit,
  onDuplicate,
  onDelete,
  onTag,
}: JournalEntryListProps) {
  const { t } = useTranslation();
  const groups: { month: string; items: JournalEntryResponse[] }[] = [];
  for (const entry of entries) {
    const month = format(dayToDate(entry.entry_date), 'MMMM yyyy');
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.items.push(entry);
    else groups.push({ month, items: [entry] });
  }

  return (
    <div className="space-y-6" data-testid="journal-timeline">
      {groups.map((group) => (
        <section key={group.month}>
          <div className="mb-3 flex items-baseline gap-2">
            <h3 className="font-serif text-lg font-semibold">{group.month}</h3>
            <span className="text-xs text-muted-foreground">
              {group.items.length === 1
                ? t('journal.entryCountOne', '1 entry')
                : t('journal.entryCountMany', '{{count}} entries', {
                    count: group.items.length,
                  })}
            </span>
          </div>
          <div>
            {group.items.map((entry, index) => {
              const date = dayToDate(entry.entry_date);
              const previous = group.items[index - 1];
              const repeat = previous?.entry_date === entry.entry_date;
              const isFirst = index === 0;
              const isLast = index === group.items.length - 1;
              const entryIsToday = isToday(date);
              const name =
                entry.title.trim() || t('journal.untitled', 'Untitled entry');
              const cover = entry.photos[0];
              const excerpt = journalPlainText(entry.entry_text);
              const meta = journalCategoryMeta(entry.category);
              const CategoryIcon = meta.icon;
              return (
                <article
                  key={entry.id}
                  className="flex items-stretch gap-2 sm:gap-3"
                  data-testid={`entry-${entry.id}`}
                >
                  <div className="flex w-14 shrink-0 flex-col items-end pt-3.5 sm:w-20">
                    {!repeat && (
                      <span
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-wide',
                          entryIsToday
                            ? 'text-[#C2672A] dark:text-[#E7A777]'
                            : 'text-muted-foreground'
                        )}
                      >
                        {entryIsToday
                          ? t('journal.today', 'Today')
                          : format(date, 'EEE d')}
                      </span>
                    )}
                    <span className="text-[11px] font-medium tabular-nums text-foreground sm:text-xs">
                      {formatEntryTime(entry.entry_time)}
                    </span>
                  </div>
                  <div className="relative w-4 shrink-0" aria-hidden>
                    {!isFirst && (
                      <span className="absolute left-1/2 top-0 h-[20px] w-px -translate-x-1/2 bg-[#DDD3C3] dark:bg-border" />
                    )}
                    {!isLast && (
                      <span className="absolute bottom-0 left-1/2 top-[30px] w-px -translate-x-1/2 bg-[#DDD3C3] dark:bg-border" />
                    )}
                    <span
                      className={cn(
                        'absolute left-1/2 top-[20px] h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2',
                        entryIsToday
                          ? 'border-[#C2672A] bg-[#C2672A] dark:border-[#E7A777] dark:bg-[#E7A777]'
                          : 'border-[#2F4A3C] bg-background dark:border-[#8FB09C]'
                      )}
                    />
                    <span className="absolute left-1/2 top-[24.5px] h-px w-4 bg-[#DDD3C3] dark:bg-border sm:w-5" />
                  </div>
                  <div className="mb-3 min-w-0 flex-1 rounded-xl border bg-card p-4 transition-colors hover:border-primary/30">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          className="flex w-full items-start gap-3 text-left"
                          onClick={() => onView(entry)}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="block truncate font-serif text-lg font-semibold leading-snug">
                                {name}
                              </span>
                              {entry.is_draft && (
                                <Badge
                                  variant="secondary"
                                  className="rounded-md text-[10px]"
                                >
                                  {t('journal.draft', 'Draft')}
                                </Badge>
                              )}
                            </span>
                            {excerpt && (
                              <span className="mt-1 line-clamp-2 block text-sm text-muted-foreground">
                                {excerpt}
                              </span>
                            )}
                          </span>
                          {cover && (
                            <img
                              src={journalPhotoPath(cover.id)}
                              alt={t('journal.pictureAlt', 'Journal picture')}
                              loading="lazy"
                              className="h-16 w-16 shrink-0 rounded-md border object-cover sm:h-20 sm:w-20"
                            />
                          )}
                        </button>
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted/70 px-2 py-0.5 text-[11px]">
                            <CategoryIcon className="h-3 w-3" aria-hidden />
                            {journalCategoryLabel(t, entry.category)}
                          </span>
                          {entry.photos.length > 0 && (
                            <>
                              <span aria-hidden>·</span>
                              <span className="inline-flex items-center gap-1">
                                <ImageIcon
                                  className="h-3.5 w-3.5"
                                  aria-hidden
                                />
                                {entry.photos.length === 1
                                  ? t('journal.pictureCountOne', '1 picture')
                                  : t(
                                      'journal.pictureCountMany',
                                      '{{count}} pictures',
                                      { count: entry.photos.length }
                                    )}
                              </span>
                            </>
                          )}
                          {entry.tags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => onTag(tag)}
                              className="rounded-md bg-muted/70 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
                            >
                              {tag}
                            </button>
                          ))}
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 shrink-0"
                            aria-label={t(
                              'journal.entryActions',
                              'Actions for {{title}}',
                              { title: name }
                            )}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => onView(entry)}>
                            <BookOpen className="mr-2 h-4 w-4" />
                            {t('journal.viewEntry', 'View entry')}
                          </DropdownMenuItem>
                          {canWrite && (
                            <>
                              <DropdownMenuItem onClick={() => onEdit(entry)}>
                                <Pencil className="mr-2 h-4 w-4" />
                                {t('journal.editEntry', 'Edit entry')}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => onDuplicate(entry)}
                              >
                                <Copy className="mr-2 h-4 w-4" />
                                {t('journal.duplicate', 'Duplicate')}
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => onDelete(entry)}>
                                <Trash2 className="mr-2 h-4 w-4" />
                                {t('journal.delete', 'Delete')}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
