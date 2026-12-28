import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import {
  ArrowRight,
  Flame,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import {
  addDays as addDaysToDay,
  isJournalStandardCategory,
  type JournalCategory,
  type JournalEntryResponse,
  type JournalEntryStatusFilter,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { toast } from '@/hooks/use-toast';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useDeleteJournalEntryMutation,
  useJournalCalendarEntries,
  useJournalEntries,
  useJournalStats,
} from '@/hooks/useJournal';
import {
  dayToDate,
  JOURNAL_CATEGORIES_ORDER,
  JOURNAL_STARTERS,
  journalCategoryLabel,
  resolveJournalCategoryInput,
  todayDayString,
} from '@/components/journal/journalConfig';
import { JournalCalendar } from '@/components/journal/JournalCalendar';
import { JournalEntryList } from '@/components/journal/JournalEntryList';
import {
  JournalEditorDialog,
  type JournalEditorInitial,
} from '@/components/journal/JournalEditorDialog';
import { JournalViewDialog } from '@/components/journal/JournalViewDialog';
import { cn } from '@/lib/utils';

const DATE_WINDOW_PAST_DAYS = 730;
const DATE_WINDOW_FUTURE_DAYS = 366;

function stripJournalPhotoMarkdown(markdown: string): string {
  return markdown
    .replace(
      /!\[[^\]]*\]\(\/api\/v2\/journal\/photos\/file\/[0-9a-f-]+(?:\s+"[^"]*")?\)/gi,
      ''
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const JournalContent = () => {
  const { t } = useTranslation();
  // Only the owner reaches JournalContent, so writing and prompt editing
  // never depend on diary or report permissions.
  const canWrite = true;
  const canCustomizePrompts = true;

  const today = useMemo(() => todayDayString(), []);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<JournalCategory | 'all'>('all');
  const [categoryInput, setCategoryInput] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [status, setStatus] = useState<JournalEntryStatusFilter>('published');
  const [dateFilter, setDateFilter] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeDate = dateFilter ?? today;
  const [calendarMonth, setCalendarMonth] = useState(`${today.slice(0, 7)}-01`);
  const [viewingEntry, setViewingEntry] = useState<JournalEntryResponse | null>(
    null
  );
  const [editorSession, setEditorSession] =
    useState<JournalEditorInitial | null>(null);
  const [deletingEntry, setDeletingEntry] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const allTypesLabel = t('journal.allTypes', 'All types');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const trimmed = categoryInput.trim();
      if (!trimmed || trimmed.toLowerCase() === allTypesLabel.toLowerCase()) {
        setCategory('all');
      } else {
        setCategory(resolveJournalCategoryInput(trimmed, t));
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [categoryInput, allTypesLabel, t]);

  const hasFilters =
    Boolean(search) ||
    category !== 'all' ||
    Boolean(tag) ||
    Boolean(dateFilter) ||
    status !== 'published';
  const onlyDateFilter =
    Boolean(dateFilter) &&
    !search &&
    category === 'all' &&
    !tag &&
    status === 'published';

  const baseFilters = useMemo(
    () => ({
      category: category === 'all' ? undefined : category,
      tag: tag ?? undefined,
      search: search || undefined,
    }),
    [category, tag, search]
  );

  const timelineFilters = useMemo(() => {
    const startDate = dateFilter ?? addDaysToDay(today, -DATE_WINDOW_PAST_DAYS);
    const endDate = dateFilter ?? addDaysToDay(today, DATE_WINDOW_FUTURE_DAYS);
    return {
      startDate,
      endDate,
      status,
      ...baseFilters,
    };
  }, [dateFilter, today, status, baseFilters]);
  const timelineQuery = useJournalEntries(timelineFilters);
  const entries = useMemo(
    () => timelineQuery.data?.pages.flatMap((page) => page.entries) ?? [],
    [timelineQuery.data]
  );

  const monthDate = dayToDate(calendarMonth);
  const monthGridStart = startOfWeek(startOfMonth(monthDate), {
    weekStartsOn: 1,
  });
  const monthGridEnd = endOfWeek(endOfMonth(monthDate), { weekStartsOn: 1 });
  const calendarStart = format(monthGridStart, 'yyyy-MM-dd');
  const calendarEnd = format(monthGridEnd, 'yyyy-MM-dd');
  const calendarFilters = useMemo(
    () => ({
      startDate: calendarStart,
      endDate: calendarEnd,
      status: 'published' as const,
      ...baseFilters,
    }),
    [calendarStart, calendarEnd, baseFilters]
  );
  const calendarQuery = useJournalCalendarEntries(calendarFilters);
  const calendarEntries = useMemo(
    () => calendarQuery.data?.entries ?? [],
    [calendarQuery.data]
  );

  const statsQuery = useJournalStats(today);
  const stats = statsQuery.data;
  const deleteMutation = useDeleteJournalEntryMutation();

  const typeSuggestions = useMemo(
    () => (stats?.categories ?? []).map((item) => item.category),
    [stats]
  );
  const customTypeSuggestions = useMemo(
    () => typeSuggestions.filter((item) => !isJournalStandardCategory(item)),
    [typeSuggestions]
  );

  const openNew = (starterContent = '') => {
    const now = new Date();
    setEditorSession({
      entry_date: dateFilter ?? today,
      entry_time: format(now, 'HH:mm'),
      category: 'reflection',
      title: '',
      entry_text: starterContent,
      tags: tag ? [tag] : [],
      is_draft: status === 'drafts',
      photos: [],
    });
  };

  const openEdit = (entry: JournalEntryResponse) => {
    setViewingEntry(null);
    setEditorSession({
      id: entry.id,
      entry_date: entry.entry_date,
      entry_time: entry.entry_time,
      category: entry.category,
      title: entry.title,
      entry_text: entry.entry_text,
      tags: entry.tags,
      is_draft: entry.is_draft,
      photos: entry.photos,
    });
  };

  const duplicateEntry = (entry: JournalEntryResponse) => {
    const now = new Date();
    setEditorSession({
      entry_date: today,
      entry_time: format(now, 'HH:mm'),
      category: entry.category,
      title: entry.title,
      entry_text: stripJournalPhotoMarkdown(entry.entry_text),
      tags: entry.tags,
      is_draft: false,
      photos: [],
    });
  };

  const confirmDelete = async () => {
    if (!deletingEntry) return;
    try {
      await deleteMutation.mutateAsync(deletingEntry.id);
      if (viewingEntry?.id === deletingEntry.id) setViewingEntry(null);
      if (editorSession?.id === deletingEntry.id) setEditorSession(null);
      setDeletingEntry(null);
    } catch {
      // apiCall shows the error toast.
    }
  };

  const selectTag = (nextTag: string) => {
    setTag(nextTag);
    setViewingEntry(null);
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setCategoryInput('');
    setCategory('all');
    setTag(null);
    setStatus('published');
    setDateFilter(null);
  };

  const selectDay = (day: string) => {
    const date = dayToDate(day);
    const nextFilter = dateFilter === day ? null : day;
    setDateFilter(nextFilter);
    setCalendarMonth(format(startOfMonth(date), 'yyyy-MM-dd'));
  };

  const renderDeleteHandler = (entry: JournalEntryResponse) =>
    setDeletingEntry({ id: entry.id, title: entry.title });

  const statCards = [
    {
      key: 'streak',
      label: t('journal.overview.streak', 'Streak'),
      value: stats?.streakDays ?? 0,
      unit: t('journal.overview.daysUnit', 'days'),
      icon: Flame,
      tone: 'warm' as const,
    },
    {
      key: 'entries',
      label: t('journal.overview.entries', 'Entries'),
      value: stats?.totalEntries ?? 0,
    },
    {
      key: 'week',
      label: t('journal.insights.thisWeek', 'This week'),
      value: stats?.weekEntries ?? 0,
    },
    {
      key: 'words',
      label: t('journal.insights.words', 'Words written'),
      value: stats?.wordsWritten ?? 0,
    },
  ];

  return (
    <div className="rounded-xl border bg-background p-4 text-foreground sm:p-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          {canWrite && (
            <section className="rounded-xl border bg-card p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                {t('journal.startPage', 'Start a page')}
              </p>
              <h2 className="mt-1 font-serif text-xl font-semibold leading-snug">
                {t('journal.startPageHint', 'How would you like to begin?')}
              </h2>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {JOURNAL_STARTERS.map((starter) => {
                  const StarterIcon = starter.icon;
                  return (
                    <button
                      key={starter.nameKey}
                      type="button"
                      onClick={() => openNew(starter.content)}
                      className="flex w-full items-center gap-3 rounded-lg border bg-background/60 p-3 text-left transition-colors hover:bg-muted/60"
                    >
                      <StarterIcon
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {t(starter.nameKey, starter.nameFallback)}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {t(starter.hintKey, starter.hintFallback)}
                        </span>
                      </span>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                aria-label={t('journal.searchLabel', 'Search entries')}
                placeholder={t(
                  'journal.searchThoughts',
                  'Search your thoughts...'
                )}
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                className="h-11 rounded-full bg-card pl-9"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((open) => !open)}
              className={cn(
                'h-11 shrink-0 rounded-full px-4',
                hasFilters && 'border-primary'
              )}
            >
              <SlidersHorizontal className="mr-2 h-4 w-4" aria-hidden />
              {t('journal.filters', 'Filters')}
              {hasFilters && (
                <span className="ml-2 h-1.5 w-1.5 rounded-full bg-primary" />
              )}
            </Button>
          </div>

          {filtersOpen && (
            <section className="space-y-4 rounded-xl border bg-card p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                  {t('journal.editor.typeLabel', 'Entry type')}
                  <div className="relative">
                    <Tag
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden
                    />
                    <Input
                      aria-label={t(
                        'journal.categoryFilter',
                        'Filter by entry type'
                      )}
                      placeholder={allTypesLabel}
                      value={categoryInput}
                      list="journal-filter-type-options"
                      onChange={(event) => setCategoryInput(event.target.value)}
                      className="h-10 bg-background pl-9 pr-8"
                    />
                    {categoryInput && (
                      <button
                        type="button"
                        aria-label={t(
                          'journal.clearTypeFilter',
                          'Clear type filter'
                        )}
                        onClick={() => {
                          setCategoryInput('');
                          setCategory('all');
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <datalist id="journal-filter-type-options">
                    <option value={allTypesLabel} />
                    {JOURNAL_CATEGORIES_ORDER.map((item) => (
                      <option
                        key={item}
                        value={journalCategoryLabel(t, item)}
                      />
                    ))}
                    {customTypeSuggestions.map((item) => (
                      <option
                        key={item}
                        value={journalCategoryLabel(t, item)}
                      />
                    ))}
                  </datalist>
                </label>
                <div className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
                  {t('journal.filtersStatus', 'Show')}
                  <div className="inline-flex h-10 w-fit items-center rounded-lg border bg-background p-1">
                    {(['published', 'drafts'] as const).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setStatus(item)}
                        aria-pressed={status === item}
                        className={cn(
                          'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                          status === item
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {item === 'published'
                          ? t('journal.filtersPublished', 'Published')
                          : t('journal.nav.drafts', 'Drafts')}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {stats && stats.tags.length > 0 && (
                <div className="flex flex-col gap-1.5 text-xs font-medium text-muted-foreground">
                  {t('journal.tagsTitle', 'Tags')}
                  <div className="flex flex-wrap gap-1.5">
                    {stats.tags.slice(0, 15).map((item) => (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() =>
                          setTag(tag === item.tag ? null : item.tag)
                        }
                        aria-pressed={tag === item.tag}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                          tag === item.tag
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted hover:bg-muted/70'
                        )}
                      >
                        {item.tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {hasFilters && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {dateFilter && (
                <Badge variant="secondary" className="gap-1 rounded-md">
                  {format(dayToDate(dateFilter), 'MMM d, yyyy')}
                  <button
                    type="button"
                    aria-label={t(
                      'journal.clearDateFilter',
                      'Clear date filter'
                    )}
                    onClick={() => setDateFilter(null)}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              )}
              {category !== 'all' && (
                <Badge variant="secondary" className="gap-1 rounded-md">
                  {journalCategoryLabel(t, category)}
                  <button
                    type="button"
                    aria-label={t(
                      'journal.clearTypeFilter',
                      'Clear type filter'
                    )}
                    onClick={() => {
                      setCategoryInput('');
                      setCategory('all');
                    }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              )}
              {tag && (
                <Badge variant="secondary" className="gap-1 rounded-md">
                  {tag}
                  <button
                    type="button"
                    aria-label={t('journal.clearTag', 'Remove tag filter')}
                    onClick={() => setTag(null)}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              )}
              {status === 'drafts' && (
                <Badge variant="secondary" className="rounded-md">
                  {t('journal.nav.drafts', 'Drafts')}
                </Badge>
              )}
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs font-medium text-primary underline underline-offset-2"
              >
                {t('journal.clearFilters', 'Clear filters')}
              </button>
            </div>
          )}

          {timelineQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed bg-card/50 p-10 text-sm text-muted-foreground">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
              {t('journal.loading', 'Loading entries...')}
            </div>
          ) : timelineQuery.isError ? (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
              <p>{t('journal.loadError', 'Failed to load journal entries.')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void timelineQuery.refetch()}
              >
                {t('journal.retry', 'Try again')}
              </Button>
            </div>
          ) : entries.length === 0 ? (
            <div
              className="rounded-xl border border-dashed bg-card/50 p-8 text-center"
              data-testid="journal-empty-state"
            >
              <span className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg border bg-background text-muted-foreground">
                <Sparkles className="h-4 w-4" aria-hidden />
              </span>
              <h2 className="font-serif text-lg font-semibold">
                {status === 'drafts'
                  ? t('journal.draftsEmpty', 'No drafts.')
                  : onlyDateFilter
                    ? t(
                        'journal.noEntriesOnDay',
                        'No entries saved on this day.'
                      )
                    : hasFilters
                      ? t(
                          'journal.emptyFiltered',
                          'No entries match your search or filters.'
                        )
                      : t('journal.empty', 'No journal entries yet.')}
              </h2>
              <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
                {status === 'drafts'
                  ? t(
                      'journal.draftsEmptyHint',
                      'Entries saved as drafts appear here until you finish them.'
                    )
                  : onlyDateFilter || !hasFilters
                    ? t(
                        'journal.emptyHint',
                        'Write about your day, how you feel or a small win.'
                      )
                    : t(
                        'journal.emptyFilteredHint',
                        'Try another search or clear the filters.'
                      )}
              </p>
              {canWrite && (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={() => openNew()}>
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden />
                    {onlyDateFilter
                      ? t('journal.writeForDay', 'Write for this day')
                      : t('journal.newEntry', 'New entry')}
                  </Button>
                  {hasFilters && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={clearFilters}
                    >
                      {t('journal.clearFilters', 'Clear filters')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              <JournalEntryList
                entries={entries}
                canWrite={canWrite}
                onView={setViewingEntry}
                onEdit={openEdit}
                onDuplicate={duplicateEntry}
                onDelete={renderDeleteHandler}
                onTag={selectTag}
              />
              {timelineQuery.hasNextPage && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void timelineQuery.fetchNextPage()}
                    disabled={timelineQuery.isFetchingNextPage}
                  >
                    {timelineQuery.isFetchingNextPage
                      ? t('journal.loadingMore', 'Loading more...')
                      : t('journal.loadMore', 'Load more')}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <aside
          className="min-w-0 space-y-4"
          aria-label={t('journal.overviewLabel', 'Journal overview')}
        >
          <JournalCalendar
            entries={calendarEntries}
            month={calendarMonth}
            selectedDate={activeDate}
            onMonthChange={setCalendarMonth}
            onSelectDate={selectDay}
          />

          <section className="rounded-xl border bg-card p-4">
            <h2 className="font-serif text-lg font-semibold">
              {t('journal.insights.kindsOfEntries', 'Kinds of entries')}
            </h2>
            {stats && stats.categories.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {stats.categories.map((item) => (
                  <div
                    key={item.category}
                    className="flex items-center gap-2 text-sm"
                  >
                    <span className="w-28 shrink-0 truncate text-xs">
                      {journalCategoryLabel(t, item.category)}
                    </span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFE9DF] dark:bg-muted">
                      <span
                        className="block h-full rounded-full bg-[#2F4A3C] dark:bg-[#8FB09C]"
                        style={{
                          width: `${(item.count / Math.max(1, stats.totalEntries)) * 100}%`,
                        }}
                      />
                    </span>
                    <span className="w-5 text-right text-xs text-muted-foreground">
                      {item.count}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                {t('journal.insights.empty', 'Save an entry to see it here.')}
              </p>
            )}
          </section>

          <section
            aria-label={t('journal.overview.statsLabel', 'Journal stats')}
            className="grid grid-cols-2 gap-2"
          >
            {statCards.map((card) => {
              const Icon = 'icon' in card ? card.icon : null;
              const isWarm = 'tone' in card && card.tone === 'warm';
              return (
                <div
                  key={card.key}
                  className={cn(
                    'rounded-xl border p-3',
                    isWarm
                      ? 'border-[#EED8C2] bg-[#FCE7D4] text-[#4A2A12] dark:border-[#5A4232] dark:bg-[#3A2A1E] dark:text-[#F5D9BF]'
                      : 'bg-card'
                  )}
                >
                  <p
                    className={cn(
                      'flex items-center gap-1 text-[11px] font-medium',
                      isWarm
                        ? 'text-[#8A4B20] dark:text-[#E7B98F]'
                        : 'text-muted-foreground'
                    )}
                  >
                    {Icon && <Icon className="h-3 w-3" aria-hidden />}
                    {card.label}
                  </p>
                  <p className="mt-1.5 flex items-baseline gap-1">
                    <span className="font-serif text-2xl font-semibold leading-none">
                      {card.value}
                    </span>
                    {'unit' in card && card.unit && (
                      <span
                        className={cn(
                          'text-[11px]',
                          isWarm
                            ? 'text-[#8A4B20] dark:text-[#E7B98F]'
                            : 'text-muted-foreground'
                        )}
                      >
                        {card.unit}
                      </span>
                    )}
                  </p>
                </div>
              );
            })}
          </section>

          <section className="flex items-start gap-3 px-1">
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <div>
              <h2 className="font-serif text-sm font-semibold">
                {t('journal.privacyTitle', 'Your space. Your story.')}
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {t(
                  'journal.privacyHint',
                  'Your journal is personal and private. A little honesty goes a long way.'
                )}
              </p>
            </div>
          </section>
        </aside>
      </div>

      <JournalViewDialog
        entry={viewingEntry}
        canWrite={canWrite}
        onClose={() => setViewingEntry(null)}
        onEdit={openEdit}
        onDelete={renderDeleteHandler}
        onTag={selectTag}
      />

      {editorSession && (
        <JournalEditorDialog
          key={editorSession.id ?? 'new'}
          open={Boolean(editorSession)}
          initial={editorSession}
          canCustomizePrompts={canCustomizePrompts}
          typeSuggestions={typeSuggestions}
          onClose={() => setEditorSession(null)}
          onSaved={() => {
            setEditorSession(null);
            toast({
              title: t('journal.saved', 'Entry saved'),
            });
          }}
          onRequestDelete={(entryId) => {
            setDeletingEntry({
              id: entryId,
              title: editorSession.title,
            });
          }}
        />
      )}

      <ConfirmationDialog
        open={Boolean(deletingEntry)}
        onOpenChange={(open) => {
          if (!open) setDeletingEntry(null);
        }}
        onConfirm={() => void confirmDelete()}
        title={t('journal.deleteConfirmTitle', 'Delete this entry?')}
        description={t(
          'journal.deleteConfirmDescription',
          'This entry and its pictures will be removed. This cannot be undone.'
        )}
        variant="destructive"
        confirmLabel={t('journal.delete', 'Delete')}
        confirmDisabled={deleteMutation.isPending}
      />
    </div>
  );
};

const Journal = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  if (isActingOnBehalf) {
    return (
      <p className="p-6 text-center text-sm text-muted-foreground">
        {t(
          'journal.ownerOnly',
          'Journal is private. It is only available on your own account.'
        )}
      </p>
    );
  }
  return <JournalContent />;
};

export default Journal;
