import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Pencil, Search, Trash2 } from 'lucide-react';
import {
  JOURNAL_CATEGORIES,
  type JournalCategory,
  type JournalEntryResponse,
} from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  useDeleteJournalEntryMutation,
  useJournalEntries,
  useUpdateJournalEntryMutation,
  type JournalFilters,
} from '@/hooks/useJournal';
import {
  JOURNAL_CATEGORY_BADGE_CLASSES,
  JOURNAL_CATEGORY_FALLBACKS,
  JOURNAL_COMPOSER_CATEGORIES,
  journalCategoryPillClass,
} from './journalMeta';
import { cn } from '@/lib/utils';

interface JournalFeedProps {
  /** Diary day the notes belong to (YYYY-MM-DD). */
  date: string;
  /** Hide edit/delete controls when the active profile is read-only. */
  readOnly?: boolean;
}

function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function formatDayHeading(date: string): string {
  return utcDay(date).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

const JournalFeed = ({ date, readOnly = false }: JournalFeedProps) => {
  const { t } = useTranslation();
  const [categoryFilter, setCategoryFilter] = useState<'all' | JournalCategory>(
    'all'
  );
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editCategory, setEditCategory] = useState<JournalCategory>('general');
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null
  );

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const filters = useMemo<JournalFilters>(() => {
    const search = debouncedSearch.trim();
    return {
      startDate: date,
      endDate: date,
      ...(categoryFilter !== 'all' ? { category: categoryFilter } : {}),
      ...(search ? { search } : {}),
    };
  }, [date, categoryFilter, debouncedSearch]);

  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useJournalEntries(filters);
  const updateMutation = useUpdateJournalEntryMutation();
  const deleteMutation = useDeleteJournalEntryMutation();

  const entries = useMemo(
    () => data?.pages.flatMap((page) => page.entries) ?? [],
    [data]
  );
  const groupedEntries = useMemo(() => {
    const groups = new Map<string, JournalEntryResponse[]>();
    for (const entry of entries) {
      const group = groups.get(entry.entry_date);
      if (group) group.push(entry);
      else groups.set(entry.entry_date, [entry]);
    }
    return [...groups.entries()];
  }, [entries]);

  const hasActiveFilters =
    categoryFilter !== 'all' ||
    debouncedSearch.trim().length > 0 ||
    searchInput.trim().length > 0;
  const showFilters = entries.length > 0 || hasActiveFilters;

  const startEditing = (entry: JournalEntryResponse) => {
    if (readOnly) return;
    setConfirmingDeleteId(null);
    setEditingId(entry.id);
    setEditText(entry.entry_text);
    setEditCategory(entry.category);
  };

  const handleSaveEdit = (id: string) => {
    const entryText = editText.trim();
    if (!entryText || updateMutation.isPending) return;
    updateMutation.mutate(
      {
        id,
        patch: { entry_text: entryText, category: editCategory },
      },
      { onSuccess: () => setEditingId(null) }
    );
  };

  const handleDelete = (id: string) => {
    if (deleteMutation.isPending) return;
    deleteMutation.mutate(id, {
      onSuccess: () => setConfirmingDeleteId(null),
    });
  };

  const categoryLabel = (category: JournalCategory) =>
    t(
      `diary.journal.categories.${category}`,
      JOURNAL_CATEGORY_FALLBACKS[category]
    );

  return (
    <div className="space-y-2.5">
      {showFilters && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={t(
              'diary.journal.filterLabel',
              'Filter notes by category'
            )}
          >
            <button
              type="button"
              aria-pressed={categoryFilter === 'all'}
              onClick={() => setCategoryFilter('all')}
              className={cn(
                'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                journalCategoryPillClass(categoryFilter === 'all')
              )}
            >
              {t('diary.journal.filters.all', 'All')}
            </button>
            {JOURNAL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                aria-pressed={categoryFilter === cat}
                onClick={() => setCategoryFilter(cat)}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                  journalCategoryPillClass(categoryFilter === cat)
                )}
              >
                {categoryLabel(cat)}
              </button>
            ))}
          </div>
          <div className="relative min-w-[7rem] flex-1 sm:max-w-[11rem]">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              aria-label={t('diary.journal.searchLabel', 'Search notes')}
              placeholder={t(
                'diary.journal.searchPlaceholder',
                'Search notes…'
              )}
              className="h-7 pl-7 text-xs"
            />
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('diary.journal.loading', 'Loading notes…')}
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          <span>
            {t('diary.journal.loadError', 'Failed to load journal notes.')}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => refetch()}
          >
            {t('diary.journal.retry', 'Try again')}
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">
          {hasActiveFilters
            ? t(
                'diary.journal.emptyFiltered',
                'No notes match your search or filters.'
              )
            : t('diary.journal.empty', 'No journal notes yet.')}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
            {groupedEntries.map(([day, dayEntries]) => (
              <div key={day} className="space-y-2">
                {groupedEntries.length > 1 && (
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {formatDayHeading(day)}
                  </h4>
                )}
                {dayEntries.map((entry) => {
                  const isEditing = !readOnly && editingId === entry.id;
                  const editPending = isEditing && updateMutation.isPending;
                  const isDeleting =
                    deleteMutation.isPending &&
                    deleteMutation.variables === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="space-y-2 rounded-md border bg-card/60 p-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant="outline"
                            className={cn(
                              'text-[11px]',
                              JOURNAL_CATEGORY_BADGE_CLASSES[entry.category]
                            )}
                          >
                            {categoryLabel(entry.category)}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {formatTime(entry.created_at)}
                          </span>
                        </div>
                        {!isEditing && !readOnly && (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              aria-label={t('diary.journal.edit', 'Edit note')}
                              title={t('diary.journal.edit', 'Edit note')}
                              onClick={() => startEditing(entry)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            {confirmingDeleteId === entry.id ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => handleDelete(entry.id)}
                                  disabled={isDeleting}
                                >
                                  {isDeleting ? (
                                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                                  ) : null}
                                  {t('diary.journal.confirmDelete', 'Delete')}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => setConfirmingDeleteId(null)}
                                >
                                  {t('diary.journal.cancel', 'Cancel')}
                                </Button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                aria-label={t(
                                  'diary.journal.delete',
                                  'Delete note'
                                )}
                                title={t('diary.journal.delete', 'Delete note')}
                                onClick={() => {
                                  setEditingId(null);
                                  setConfirmingDeleteId(entry.id);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                      {isEditing ? (
                        <div className="space-y-2">
                          <Textarea
                            value={editText}
                            onChange={(event) =>
                              setEditText(event.target.value)
                            }
                            rows={2}
                            disabled={editPending}
                            aria-label={t(
                              'diary.journal.editLabel',
                              'Edit journal note'
                            )}
                            className="min-h-[52px] resize-none text-sm"
                          />
                          <div
                            className="flex flex-wrap items-center gap-1"
                            role="group"
                            aria-label={t(
                              'diary.journal.categoryLabel',
                              'Note category'
                            )}
                          >
                            {JOURNAL_COMPOSER_CATEGORIES.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                aria-pressed={editCategory === cat}
                                disabled={editPending}
                                onClick={() => setEditCategory(cat)}
                                className={cn(
                                  'rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
                                  journalCategoryPillClass(editCategory === cat)
                                )}
                              >
                                {categoryLabel(cat)}
                              </button>
                            ))}
                          </div>
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={editPending}
                              onClick={() => setEditingId(null)}
                            >
                              {t('diary.journal.cancel', 'Cancel')}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleSaveEdit(entry.id)}
                              disabled={
                                !editText.trim() || updateMutation.isPending
                              }
                            >
                              {updateMutation.isPending &&
                              editingId === entry.id ? (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              ) : null}
                              {t('diary.journal.saveChanges', 'Save')}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap break-words text-sm text-foreground">
                          {entry.entry_text}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {hasNextPage && (
            <div className="flex justify-center">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage && (
                  <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                )}
                {t('diary.journal.loadMore', 'Load more')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default JournalFeed;
