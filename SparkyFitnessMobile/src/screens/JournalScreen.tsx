import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useNavigation } from '@react-navigation/native';
import type { ParamListBase } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCSSVariable } from 'uniwind';
import {
  isJournalStandardCategory,
  journalPlainText,
  type JournalCategory,
  type JournalEntryResponse,
  type JournalEntryStatusFilter,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import DateNavigator from '../components/DateNavigator';
import FormInput from '../components/FormInput';
import WaitingMark from '../components/WaitingMark';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useHeaderActionColors } from '../hooks/useHeaderActionColors';
import { setNativeHeaderDatePickerOptions } from '../utils/nativeHeaderDatePicker';
import type { NativeHeaderNavigation } from '../utils/nativeHeaderItems';
import { formatDateLabel, getDateRelationToToday } from '../utils/dateUtils';
import {
  JournalEditorModal,
  type JournalEditorInitial,
} from '../components/journal/JournalEditorModal';
import { JournalViewModal } from '../components/journal/JournalViewModal';
import {
  JOURNAL_CATEGORIES_ORDER,
  JOURNAL_STARTERS,
  addDaysToDay,
  dayToDate,
  formatTime12,
  journalCategoryLabel,
  journalStarterCopy,
  monthLabel,
  todayDayString,
  weekdayLabel,
} from '../components/journal/journalConfig';
import {
  useDeleteJournalEntry,
  useJournalEntries,
  useJournalStats,
} from '../hooks/useJournal';
import { toastIfKeptOnPhone } from '../offline/savedOnPhoneToast';
import { queuedCount } from '../offline/wellnessQueue';

const PAST_DAYS = 730;
const FUTURE_DAYS = 366;

function stripJournalPhotoMarkdown(markdown: string): string {
  return markdown
    .replace(
      /!\[[^\]]*\]\(\/api\/v2\/journal\/photos\/file\/[0-9a-f-]+(?:\s+"[^"]*")?\)/gi,
      ''
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const JournalScreen: React.FC = () => {
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const today = useMemo(() => todayDayString(), []);
  const usesNativeHeader = useNativeIOSHeadersActive();
  const headerTitle = t('navigation.journal', { defaultValue: 'Journal' });
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const {
    defaultColor: nativeHeaderActionColor,
    saveColor: nativeHeaderSaveColor,
  } = useHeaderActionColors();
  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const datePastColor =
    (useCSSVariable('--color-date-past') as string) || '#f97316';
  const dateFutureColor =
    (useCSSVariable('--color-date-future') as string) || '#0ea5e9';
  const header = useScreenHeader({
    title: headerTitle,
    left: { kind: 'back' },
  });
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<JournalCategory | 'all'>('all');
  const [tag, setTag] = useState<string | null>(null);
  const [status, setStatus] = useState<JournalEntryStatusFilter>('published');
  const [selectedDate, setSelectedDate] = useState(today);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [calendarOpened, setCalendarOpened] = useState(false);
  const calendarRef = useRef<CalendarSheetRef>(null);
  const [viewing, setViewing] = useState<JournalEntryResponse | null>(null);
  const [editing, setEditing] = useState<JournalEditorInitial | null>(null);
  const deleteMutation = useDeleteJournalEntry();
  const queuedBeforeRef = useRef(0);
  useEffect(() => {
    if (editing) queuedBeforeRef.current = queuedCount();
  }, [editing]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const hasFilters =
    Boolean(search) ||
    category !== 'all' ||
    Boolean(tag) ||
    status !== 'published';

  const baseFilters = useMemo(
    () => ({
      category: category === 'all' ? undefined : category,
      tag: tag ?? undefined,
      search: search || undefined,
    }),
    [category, tag, search]
  );

  const timelineFilters = useMemo(
    () => ({
      startDate: selectedDate,
      endDate: selectedDate,
      status,
      limit: 200,
      ...baseFilters,
    }),
    [selectedDate, status, baseFilters]
  );
  const { entries, isLoading, isError, refetch } =
    useJournalEntries(timelineFilters);

  const calendarFilters = useMemo(
    () => ({
      startDate: addDaysToDay(today, -PAST_DAYS),
      endDate: addDaysToDay(today, FUTURE_DAYS),
      status,
      limit: 200,
      ...baseFilters,
    }),
    [today, status, baseFilters]
  );
  const calendarQuery = useJournalEntries(calendarFilters, calendarOpened);
  const markedDates = useMemo(
    () =>
      Array.from(
        new Set(calendarQuery.entries.map((entry) => entry.entry_date))
      ),
    [calendarQuery.entries]
  );

  const openCalendar = useCallback(() => {
    setCalendarOpened(true);
    calendarRef.current?.present();
  }, []);

  const syncNativeHeaderDatePicker = useCallback(() => {
    if (!usesNativeHeader) return;
    const relation = getDateRelationToToday(selectedDate);
    const dateTintColor =
      relation === 'past'
        ? datePastColor
        : relation === 'future'
          ? dateFutureColor
          : nativeHeaderActionColor;
    setNativeHeaderDatePickerOptions(
      navigation as unknown as NativeHeaderNavigation,
      {
        headerPresentation: {
          title: headerTitle,
          // Large title sits below the back button and date controls, so the
          // title is not squeezed out on narrow iPhones.
          headerLargeTitleEnabled: true,
        },
        selectedDate,
        onPreviousDate: () => setSelectedDate((day) => addDaysToDay(day, -1)),
        onDatePress: openCalendar,
        onNextDate: () => setSelectedDate((day) => addDaysToDay(day, 1)),
        tintColor:
          nativeHeaderActionColor || nativeHeaderSaveColor || accentColor,
        dateTintColor,
        accessibilityLabel: t('familyDiary.chooseDate', {
          defaultValue: 'Choose date',
        }),
        previousDayLabel: t('common.previousDay', {
          defaultValue: ': previous day',
        }),
        nextDayLabel: t('common.nextDay', {
          defaultValue: ': next day',
        }),
        dateLabel: `${formatDateLabel(selectedDate, t, dateLocale)} ▾`,
        t,
        locale: dateLocale,
      }
    );
  }, [
    usesNativeHeader,
    selectedDate,
    datePastColor,
    dateFutureColor,
    nativeHeaderActionColor,
    nativeHeaderSaveColor,
    accentColor,
    navigation,
    headerTitle,
    openCalendar,
    t,
    dateLocale,
  ]);

  useLayoutEffect(() => {
    syncNativeHeaderDatePicker();
  }, [syncNativeHeaderDatePicker]);

  const {
    stats,
    isError: statsError,
    refetch: refetchStats,
  } = useJournalStats(today);
  const showDayEmpty = !hasFilters && status === 'published';

  const filterCategories = useMemo(() => {
    const custom = (stats?.categories ?? [])
      .map((item) => item.category)
      .filter((item) => !isJournalStandardCategory(item));
    return [...JOURNAL_CATEGORIES_ORDER, ...Array.from(new Set(custom))];
  }, [stats]);

  const openNew = (starter = '') => {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setEditing({
      entry_date: selectedDate,
      entry_time: time,
      category: 'reflection',
      title: '',
      entry_text: starter,
      tags: tag ? [tag] : [],
      is_draft: status === 'drafts',
      photos: [],
    });
  };

  const openEdit = (entry: JournalEntryResponse) => {
    setViewing(null);
    setEditing({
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
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setEditing({
      entry_date: today,
      entry_time: time,
      category: entry.category,
      title: entry.title,
      entry_text: stripJournalPhotoMarkdown(entry.entry_text),
      tags: entry.tags,
      is_draft: false,
      photos: [],
    });
  };

  const confirmDelete = (entry: JournalEntryResponse) => {
    Alert.alert(
      t('journal.deleteConfirmTitle', {
        defaultValue: 'Delete this entry?',
      }),
      t('journal.deleteConfirmDescription', {
        defaultValue:
          'This entry and its pictures will be removed. This cannot be undone.',
      }),
      [
        {
          text: t('journal.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('journal.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            void deleteMutation
              .mutateAsync(entry.id)
              .then(() => {
                if (viewing?.id === entry.id) setViewing(null);
                if (editing?.id === entry.id) setEditing(null);
              })
              .catch((error: unknown) => {
                Toast.show({
                  type: 'error',
                  text1: t('journal.deleteError', {
                    defaultValue: 'Failed to delete the journal entry.',
                  }),
                  text2: error instanceof Error ? error.message : undefined,
                });
              });
          },
        },
      ]
    );
  };

  const selectTag = (nextTag: string) => {
    setTag(nextTag);
    setViewing(null);
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setCategory('all');
    setTag(null);
    setStatus('published');
  };

  const renderEntryCard = (
    entry: JournalEntryResponse,
    index: number,
    list: JournalEntryResponse[]
  ) => {
    const name =
      entry.title.trim() ||
      t('journal.untitled', { defaultValue: 'Untitled entry' });
    const excerpt = journalPlainText(entry.entry_text);
    const date = dayToDate(entry.entry_date);
    const entryIsToday = entry.entry_date === today;
    const repeat = list[index - 1]?.entry_date === entry.entry_date;
    const isFirst = index === 0;
    const isLast = index === list.length - 1;
    return (
      <View key={entry.id} className="flex-row items-stretch">
        <View className="w-[68px] shrink-0 items-end pr-1.5 pt-3">
          {!repeat ? (
            <Text
              className={`w-full text-right text-[10px] font-semibold uppercase ${
                entryIsToday ? 'text-accent-primary' : 'text-text-muted'
              }`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {entryIsToday
                ? t('journal.today', { defaultValue: 'Today' })
                : `${weekdayLabel(entry.entry_date)} ${date.getDate()}`}
            </Text>
          ) : null}
          <Text
            className="w-full text-right text-[11px] font-medium text-text-primary"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {formatTime12(entry.entry_time)}
          </Text>
        </View>
        <View className="relative w-4 shrink-0">
          {!isFirst ? (
            <View className="absolute left-[7.5px] top-0 h-[20px] w-px bg-border-subtle" />
          ) : null}
          {!isLast ? (
            <View className="absolute bottom-0 left-[7.5px] top-[30px] w-px bg-border-subtle" />
          ) : null}
          <View
            className={`absolute left-[3px] top-[20px] h-2.5 w-2.5 rounded-full border-2 ${
              entryIsToday
                ? 'border-accent-primary bg-accent-primary'
                : 'border-accent-primary bg-background'
            }`}
          />
          <View className="absolute left-[8px] top-[24px] h-px w-2 bg-border-subtle" />
        </View>
        <View className="mb-3 min-w-0 flex-1 rounded-xl border border-border-subtle bg-raised p-3.5">
          <TouchableOpacity
            accessibilityRole="button"
            activeOpacity={0.75}
            onPress={() => setViewing(entry)}
          >
            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-2">
                <Text
                  className="flex-1 text-lg font-semibold text-text-primary"
                  numberOfLines={1}
                >
                  {name}
                </Text>
                {entry.is_draft && (
                  <Text className="rounded-md bg-background px-2 py-0.5 text-[10px] font-medium text-text-secondary">
                    {t('journal.draft', { defaultValue: 'Draft' })}
                  </Text>
                )}
              </View>
              {excerpt ? (
                <Text
                  className="mt-1 text-sm text-text-secondary"
                  numberOfLines={2}
                >
                  {excerpt}
                </Text>
              ) : null}
              <View className="mt-2 flex-row flex-wrap items-center gap-2">
                <WaitingMark id={entry.id} />
                <View className="self-start rounded-md bg-background px-2 py-0.5">
                  <Text className="text-[10px] font-medium text-text-secondary">
                    {journalCategoryLabel(t, entry.category)}
                  </Text>
                </View>
                {entry.photos.length > 0 ? (
                  <Text className="text-xs text-text-muted">
                    {t('journal.pictureCount', {
                      defaultValue: '{{count}} pictures',
                      defaultValue_one: '{{count}} picture',
                      defaultValue_other: '{{count}} pictures',
                      count: entry.photos.length,
                    })}
                  </Text>
                ) : null}
              </View>
            </View>
          </TouchableOpacity>
          {entry.tags.length > 0 && (
            <View className="mt-2 flex-row flex-wrap gap-1.5">
              {entry.tags.map((item) => (
                <TouchableOpacity
                  key={item}
                  accessibilityRole="button"
                  onPress={() => selectTag(item)}
                  className="rounded-md bg-background px-2 py-0.5"
                >
                  <Text className="text-[11px] font-medium text-text-primary">
                    {item}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <View className="mt-2.5 flex-row gap-4 border-t border-border-subtle pt-2">
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`${t('journal.editEntry', { defaultValue: 'Edit entry' })} ${name}`}
              onPress={() => openEdit(entry)}
            >
              <Text className="text-xs font-medium text-accent-primary">
                {t('journal.editEntry', { defaultValue: 'Edit entry' })}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => duplicateEntry(entry)}
            >
              <Text className="text-xs font-medium text-accent-primary">
                {t('journal.duplicate', { defaultValue: 'Duplicate' })}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => confirmDelete(entry)}
            >
              <Text className="text-xs font-medium text-red-500">
                {t('journal.delete', { defaultValue: 'Delete' })}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  const renderEntryList = (list: JournalEntryResponse[]) => {
    const groups: { month: string; items: JournalEntryResponse[] }[] = [];
    for (const entry of list) {
      const month = monthLabel(entry.entry_date);
      const last = groups[groups.length - 1];
      if (last && last.month === month) last.items.push(entry);
      else groups.push({ month, items: [entry] });
    }
    return groups.map((group) => (
      <View key={group.month} className="mb-2">
        <View className="mb-2 flex-row items-baseline gap-2">
          <Text className="text-lg font-semibold text-text-primary">
            {group.month}
          </Text>
          <Text className="text-xs text-text-muted">
            {group.items.length === 1
              ? t('journal.entryCountOne', { defaultValue: '1 entry' })
              : t('journal.entryCountMany', {
                  defaultValue: '{{count}} entries',
                  defaultValue_one: '{{count}} entry',
                  defaultValue_other: '{{count}} entries',
                  count: group.items.length,
                })}
          </Text>
        </View>
        {group.items.map((entry, index) =>
          renderEntryCard(entry, index, group.items)
        )}
      </View>
    ));
  };

  const statCards = [
    {
      key: 'streak',
      label: t('journal.overview.streak', { defaultValue: 'Streak' }),
      value: stats?.streakDays ?? 0,
      unit: t('journal.overview.daysUnit', { defaultValue: 'days' }),
    },
    {
      key: 'entries',
      label: t('journal.overview.entries', { defaultValue: 'Entries' }),
      value: stats?.totalEntries ?? 0,
    },
    {
      key: 'week',
      label: t('journal.insights.thisWeek', { defaultValue: 'This week' }),
      value: stats?.weekEntries ?? 0,
    },
    {
      key: 'words',
      label: t('journal.insights.words', { defaultValue: 'Words written' }),
      value: stats?.wordsWritten ?? 0,
    },
  ];

  return (
    <View className="flex-1 bg-background">
      {header}
      {!usesNativeHeader && (
        <View className="px-4 pt-3 pb-1">
          <DateNavigator
            selectedDate={selectedDate}
            onPreviousDay={() =>
              setSelectedDate((day) => addDaysToDay(day, -1))
            }
            onNextDay={() => setSelectedDate((day) => addDaysToDay(day, 1))}
            onToday={() => setSelectedDate(today)}
            onDatePress={openCalendar}
            compact
            skipHorizontalPadding
          />
        </View>
      )}
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 110 }}
        contentInsetAdjustmentBehavior={
          usesNativeHeader ? 'automatic' : 'never'
        }
        keyboardShouldPersistTaps="handled"
      >
        <View className="mb-4 flex-row flex-wrap justify-between gap-y-2">
          {statCards.map((card) => (
            <View
              key={card.key}
              className="w-[48%] rounded-xl border border-border-subtle bg-raised p-3"
            >
              <Text className="text-xs font-medium text-text-muted">
                {card.label}
              </Text>
              <View className="mt-1 flex-row items-baseline gap-1">
                <Text
                  className="shrink text-2xl font-bold text-text-primary"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {card.value}
                </Text>
                {'unit' in card && card.unit ? (
                  <Text
                    className="shrink-0 text-xs text-text-muted"
                    numberOfLines={1}
                  >
                    {card.unit}
                  </Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>

        <View className="mb-4 rounded-xl border border-border-subtle bg-raised p-4">
          <Text className="text-[11px] font-semibold uppercase tracking-widest text-text-muted">
            {t('journal.startPage', { defaultValue: 'Start a page' })}
          </Text>
          <Text className="mt-1 text-xl font-semibold text-text-primary">
            {t('journal.startPageHint', {
              defaultValue: 'How would you like to begin?',
            })}
          </Text>
          <View className="mt-3 gap-2">
            {JOURNAL_STARTERS.map((starter) => {
              const copy = journalStarterCopy(t, starter);
              return (
                <TouchableOpacity
                  key={starter.key}
                  accessibilityRole="button"
                  onPress={() => openNew(starter.content)}
                  className="flex-row items-center justify-between gap-3 rounded-lg border border-border-subtle bg-background px-3 py-2.5"
                >
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-semibold text-text-primary">
                      {copy.name}
                    </Text>
                    <Text className="text-xs text-text-muted">{copy.hint}</Text>
                  </View>
                  <Text className="text-base text-text-muted">→</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <View className="mb-3 flex-row items-center gap-2">
          <FormInput
            accessibilityLabel={t('journal.searchLabel', {
              defaultValue: 'Search entries',
            })}
            placeholder={t('journal.searchThoughts', {
              defaultValue: 'Search your thoughts...',
            })}
            value={searchInput}
            onChangeText={setSearchInput}
            className="flex-1"
          />
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => setFiltersOpen((open) => !open)}
            className={`h-11 flex-row items-center rounded-lg border px-3 ${
              hasFilters ? 'border-accent-primary' : 'border-border-subtle'
            }`}
          >
            <Text className="text-sm font-medium text-text-primary">
              {t('journal.filters', { defaultValue: 'Filters' })}
            </Text>
            {hasFilters ? (
              <View className="ml-1.5 h-1.5 w-1.5 rounded-full bg-accent-primary" />
            ) : null}
          </TouchableOpacity>
        </View>

        {filtersOpen ? (
          <View className="mb-3 rounded-xl border border-border-subtle bg-raised p-3">
            <Text className="mb-1.5 text-xs font-semibold text-text-muted">
              {t('journal.editor.typeLabel', { defaultValue: 'Entry type' })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
              className="mb-3"
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ selected: category === 'all' }}
                onPress={() => setCategory('all')}
                className={`rounded-full border px-3 py-1 ${
                  category === 'all'
                    ? 'border-accent-primary bg-accent-primary/15'
                    : 'border-border-subtle'
                }`}
              >
                <Text className="text-xs text-text-primary">
                  {t('journal.allTypes', { defaultValue: 'All types' })}
                </Text>
              </TouchableOpacity>
              {filterCategories.map((item) => (
                <TouchableOpacity
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: category === item }}
                  onPress={() => setCategory(item)}
                  className={`rounded-full border px-3 py-1 ${
                    category === item
                      ? 'border-accent-primary bg-accent-primary/15'
                      : 'border-border-subtle'
                  }`}
                >
                  <Text className="text-xs text-text-primary">
                    {journalCategoryLabel(t, item)}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {stats && stats.tags.length > 0 ? (
              <>
                <Text className="mb-1.5 text-xs font-semibold text-text-muted">
                  {t('journal.editor.tagsTitle', { defaultValue: 'Tags' })}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                  className="mb-3"
                >
                  {stats.tags.slice(0, 12).map((item) => (
                    <TouchableOpacity
                      key={item.tag}
                      accessibilityRole="button"
                      accessibilityState={{ selected: tag === item.tag }}
                      onPress={() => setTag(tag === item.tag ? null : item.tag)}
                      className={`rounded-full px-3 py-1 ${
                        tag === item.tag ? 'bg-accent-primary' : 'bg-background'
                      }`}
                    >
                      <Text
                        className={`text-xs font-medium ${
                          tag === item.tag ? 'text-white' : 'text-text-primary'
                        }`}
                      >
                        {item.tag}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </>
            ) : null}
            <Text className="mb-1.5 text-xs font-semibold text-text-muted">
              {t('journal.filtersStatus', { defaultValue: 'Show' })}
            </Text>
            <View className="flex-row gap-2">
              {(['published', 'drafts'] as const).map((item) => (
                <TouchableOpacity
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: status === item }}
                  onPress={() => setStatus(item)}
                  className={`rounded-lg border px-3 py-1.5 ${
                    status === item
                      ? 'border-accent-primary bg-accent-primary/15'
                      : 'border-border-subtle'
                  }`}
                >
                  <Text
                    className={`text-xs font-medium ${
                      status === item
                        ? 'text-accent-primary'
                        : 'text-text-secondary'
                    }`}
                  >
                    {item === 'published'
                      ? t('journal.filtersPublished', {
                          defaultValue: 'Published',
                        })
                      : t('journal.nav.drafts', { defaultValue: 'Drafts' })}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}

        {hasFilters ? (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={clearFilters}
            className="mb-3 self-start"
          >
            <Text className="text-xs font-medium text-accent-primary">
              {t('journal.clearFilters', { defaultValue: 'Clear filters' })}
            </Text>
          </TouchableOpacity>
        ) : null}

        {isLoading ? (
          <Text className="py-6 text-center text-sm text-text-muted">
            {t('journal.loading', { defaultValue: 'Loading entries...' })}
          </Text>
        ) : isError ? (
          <View className="mb-4 items-center rounded-xl border border-border-subtle bg-raised p-5">
            <Text className="text-sm text-text-secondary">
              {t('journal.loadError', {
                defaultValue: 'Failed to load journal entries.',
              })}
            </Text>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => void refetch()}
              className="mt-3 rounded-lg border border-border-subtle px-3 py-1.5"
            >
              <Text className="text-sm font-medium text-accent-primary">
                {t('journal.retry', { defaultValue: 'Try again' })}
              </Text>
            </TouchableOpacity>
          </View>
        ) : entries.length === 0 ? (
          <View className="mb-4 items-center rounded-xl border border-dashed border-border-subtle p-6">
            <Text className="text-base font-semibold text-text-primary">
              {status === 'drafts'
                ? t('journal.draftsEmpty', { defaultValue: 'No drafts.' })
                : hasFilters
                  ? t('journal.emptyFiltered', {
                      defaultValue: 'No entries match your search or filters.',
                    })
                  : t('journal.noEntriesOnDay', {
                      defaultValue: 'No entries saved on this day.',
                    })}
            </Text>
            <Text className="mt-1 text-center text-sm text-text-muted">
              {status === 'drafts'
                ? t('journal.draftsEmptyHint', {
                    defaultValue:
                      'Entries saved as drafts appear here until you finish them.',
                  })
                : hasFilters
                  ? t('journal.emptyFilteredHint', {
                      defaultValue: 'Try another search or clear the filters.',
                    })
                  : t('journal.emptyHint', {
                      defaultValue:
                        'Write about your day, how you feel or a small win.',
                    })}
            </Text>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => openNew()}
              className="mt-4 rounded-lg bg-accent-primary px-4 py-2"
            >
              <Text className="text-sm font-semibold text-white">
                {showDayEmpty
                  ? t('journal.writeForDay', {
                      defaultValue: 'Write for this day',
                    })
                  : t('journal.newEntry', { defaultValue: 'New entry' })}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View className="mb-4">{renderEntryList(entries)}</View>
        )}

        <View className="mb-4 rounded-xl border border-border-subtle bg-raised p-4">
          <Text className="text-base font-semibold text-text-primary">
            {statsError
              ? t('journal.loadError', {
                  defaultValue: 'Failed to load journal entries.',
                })
              : t('journal.insights.kindsOfEntries', {
                  defaultValue: 'Kinds of entries',
                })}
          </Text>
          {statsError ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => void refetchStats()}
              className="mt-2 self-start rounded-lg border border-border-subtle px-3 py-1.5"
            >
              <Text className="text-xs font-medium text-accent-primary">
                {t('journal.retry', { defaultValue: 'Try again' })}
              </Text>
            </TouchableOpacity>
          ) : stats && stats.categories.length > 0 ? (
            <View className="mt-3 gap-2.5">
              {stats.categories.map((item) => (
                <View
                  key={item.category}
                  className="flex-row items-center gap-2"
                >
                  <Text
                    className="w-28 text-xs text-text-secondary"
                    numberOfLines={1}
                  >
                    {journalCategoryLabel(t, item.category)}
                  </Text>
                  <View className="h-1.5 flex-1 overflow-hidden rounded-full bg-background">
                    <View
                      className="h-full rounded-full bg-accent-primary"
                      style={{
                        width: `${(item.count / Math.max(1, stats.totalEntries)) * 100}%`,
                      }}
                    />
                  </View>
                  <Text className="w-5 text-right text-xs text-text-muted">
                    {item.count}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text className="mt-2 text-sm text-text-muted">
              {t('journal.insights.empty', {
                defaultValue: 'Save an entry to see it here.',
              })}
            </Text>
          )}
        </View>

        <View className="flex-row items-start gap-2 px-1">
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-semibold text-text-primary">
              {t('journal.privacyTitle', {
                defaultValue: 'Your space. Your story.',
              })}
            </Text>
            <Text className="mt-0.5 text-xs leading-relaxed text-text-muted">
              {t('journal.privacyHint', {
                defaultValue:
                  'Your journal is personal and private. A little honesty goes a long way.',
              })}
            </Text>
          </View>
        </View>
      </ScrollView>

      <CalendarSheet
        ref={calendarRef}
        selectedDate={selectedDate}
        onSelectDate={setSelectedDate}
        markedDates={markedDates}
      />

      {viewing && (
        <JournalViewModal
          key={viewing.id}
          entry={viewing}
          onClose={() => setViewing(null)}
          onEdit={openEdit}
          onDelete={confirmDelete}
          onTag={selectTag}
        />
      )}

      {editing && (
        <JournalEditorModal
          key={editing.id ?? `new-${editing.entry_date}-${editing.entry_time}`}
          visible
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            if (toastIfKeptOnPhone(queuedBeforeRef.current, t)) return;
            Toast.show({
              type: 'success',
              text1: t('journal.saved', { defaultValue: 'Entry saved' }),
            });
          }}
        />
      )}
    </View>
  );
};

export default JournalScreen;
