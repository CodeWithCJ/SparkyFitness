import { useRef, useState } from 'react';
import { serverMayBeDown } from '../utils/serverErrors';
import { accountGeneration } from '../offline/accountGeneration';
import { toastIfKeptOnPhone } from '../offline/savedOnPhoneToast';
import { queuedCount } from '../offline/wellnessQueue';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { serverOnScreen } from '../hooks/serverOnScreen';
import { useCSSVariable } from 'uniwind';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { FooterSaveBar } from '../components/FormScreenChrome';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import TimeSheet, {
  dateToTimeString,
  type TimeSheetRef,
} from '../components/TimeSheet';
import Switch from '../components/ui/Switch';
import SeveritySlider from '../components/symptoms/SeveritySlider';
import SymptomLocationPicker from '../components/symptoms/SymptomLocationPicker';
import TreatmentsSection, {
  type MobileTreatmentDraft,
} from '../components/symptoms/TreatmentsSection';
import {
  useSymptomDefinitions,
  useSymptomEntriesDetailed,
  useSymptomEntry,
  useSymptomActions,
} from '../hooks/useSymptoms';
import { useAppLocale } from '../localization';
import { useToday } from '../hooks/useDeviceClock';
import { createInFlightGuard } from '../utils/duplicatePress';
import { getTodayDate, toLocalDateString } from '../utils/dateUtils';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types/navigation';
import {
  getBuiltInSymptomLabels,
  getSymptomNameLabel,
  sortBySymptomLabel,
  translateBuiltInSymptomLabel,
} from '../utils/symptomLabels';
import {
  BUILT_IN_OPTIONS,
  buildSymptomChoices,
  definitionBodyFromChoice,
  slugifySymptomName,
  type SymptomChoice,
  type SymptomScaleType,
  type SymptomImpact,
  type CreateSymptomEntryBody,
  CreateSymptomDefinitionBody,
} from '@workspace/shared';

type Props = NativeStackScreenProps<RootStackParamList, 'SymptomLog'>;

const IMPACT_OPTIONS: SymptomImpact[] = ['none', 'mild', 'moderate', 'severe'];
const BRISTOL_TYPES = [1, 2, 3, 4, 5, 6, 7] as const;

export default function SymptomLogScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = useAppLocale();
  const builtInLabels = getBuiltInSymptomLabels(t);
  const tr = (label: string) =>
    translateBuiltInSymptomLabel(builtInLabels, label);
  const labelFor = (choice: SymptomChoice) =>
    getSymptomNameLabel(builtInLabels, choice.name, choice.displayName);
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const { entryId, date } = route.params || {};

  const today = useToday();
  // A new entry's day is the day the form opened on, like `openedAt` below, so
  // a form saved after midnight does not pair the new day with an old start.
  const [openedOn] = useState(getTodayDate);
  const targetDate = date || openedOn;

  const { definitions, isLoaded: definitionsLoaded } = useSymptomDefinitions();
  // The same list the web offers: hidden symptoms left out, one chip each.
  const choices = sortBySymptomLabel(
    buildSymptomChoices(definitions),
    labelFor,
    locale,
    (choice) => choice.isPinned
  );
  const sortOptions = (items: readonly string[]) =>
    sortBySymptomLabel(items, tr, locale);
  const { entries } = useSymptomEntriesDetailed({
    fromDate: targetDate,
    toDate: targetDate,
    enabled: !entryId,
  });

  const { entry: fetchedEntry, isLoading: isEntryLoading } =
    useSymptomEntry(entryId);
  const existingEntry =
    fetchedEntry ?? (entryId ? entries.find((e) => e.id === entryId) : null);

  // Form State
  const [symptomName, setSymptomName] = useState(
    existingEntry?.symptom_name_snapshot ?? ''
  );
  const [symptomId, setSymptomId] = useState<string | null>(
    existingEntry?.symptom_id ?? null
  );
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [isEpisodic, setIsEpisodic] = useState(
    Boolean(existingEntry?.started_at)
  );
  const [scaleType, setScaleType] = useState<SymptomScaleType>('1-10');
  const [severity, setSeverity] = useState<number | null>(
    existingEntry?.severity ?? 5
  );
  const [bodyLocations, setBodyLocations] = useState<string[]>(
    existingEntry?.body_locations ?? []
  );
  const [qualities, setQualities] = useState<string[]>(
    existingEntry?.qualities ?? []
  );
  const [associatedSymptoms, setAssociatedSymptoms] = useState<string[]>(
    existingEntry?.associated_symptoms ?? []
  );
  const [triggers, setTriggers] = useState<string[]>(
    existingEntry?.triggers ?? []
  );
  const [impact, setImpact] = useState<SymptomImpact | null>(
    existingEntry?.impact ?? null
  );
  const [contextText, setContextText] = useState(
    existingEntry?.context_text ?? ''
  );
  const [startedAt, setStartedAt] = useState<string | null>(
    existingEntry?.started_at ?? null
  );
  // The moment of a quick log (#3705); null keeps "now". An edit starts from the
  // stored moment so saving a note never moves the entry.
  const [loggedAt, setLoggedAt] = useState<string | null>(
    existingEntry && !existingEntry.started_at
      ? (existingEntry.logged_at ?? null)
      : null
  );
  const [bristolType, setBristolType] = useState<number | null>(
    existingEntry?.bristol_type ?? null
  );
  // Stable fallback for the pickers until a start is chosen.
  const [openedAt] = useState(() => Date.now());
  // What an untouched quick log is saved as: now on today, midday of the
  // target diary day otherwise (the same fallback the payload uses).
  // A day ahead has no past midday, so it keeps the current time.
  const quickLogFallback =
    targetDate >= openedOn
      ? openedAt
      : new Date(`${targetDate}T12:00:00`).getTime();
  const calendarSheetRef = useRef<CalendarSheetRef>(null);
  const timeSheetRef = useRef<TimeSheetRef>(null);
  const endedAt = existingEntry?.ended_at ?? null;
  const [treatments, setTreatments] = useState<MobileTreatmentDraft[]>(() =>
    existingEntry?.treatments
      ? existingEntry.treatments.map((t) => ({
          name_snapshot: t.name_snapshot,
          kind: t.kind,
          effectiveness: t.effectiveness ?? 'unknown',
          notes: t.notes,
        }))
      : []
  );

  const [hydrated, setHydrated] = useState(false);
  if (existingEntry && !hydrated) {
    // One-time form initialization from the async-loaded entry.
    setHydrated(true);
    setSymptomName(existingEntry.symptom_name_snapshot ?? '');
    setSymptomId(existingEntry.symptom_id ?? null);
    setIsEpisodic(Boolean(existingEntry.started_at));
    if (existingEntry.severity !== null) {
      setSeverity(existingEntry.severity);
    }
    setBodyLocations(existingEntry.body_locations ?? []);
    setQualities(existingEntry.qualities ?? []);
    setAssociatedSymptoms(existingEntry.associated_symptoms ?? []);
    setTriggers(existingEntry.triggers ?? []);
    setImpact(existingEntry.impact ?? null);
    setContextText(existingEntry.context_text ?? '');
    setStartedAt(existingEntry.started_at ?? null);
    setLoggedAt(
      existingEntry.started_at ? null : (existingEntry.logged_at ?? null)
    );
    setBristolType(existingEntry.bristol_type ?? null);
    if (existingEntry.symptom_id && definitions.length > 0) {
      const def = definitions.find((d) => d.id === existingEntry.symptom_id);
      if (def?.scale_type) {
        setScaleType(def.scale_type as SymptomScaleType);
      }
    }
    if (existingEntry.treatments) {
      setTreatments(
        existingEntry.treatments.map((t) => ({
          name_snapshot: t.name_snapshot,
          kind: t.kind,
          effectiveness: t.effectiveness ?? 'unknown',
          notes: t.notes,
        }))
      );
    }
  }

  const { logEntry, updateEntry, endEpisode, removeEntry, saveDefinition } =
    useSymptomActions();

  const matchesChoice = (c: SymptomChoice) =>
    symptomName === c.displayName ||
    symptomName === c.name ||
    (symptomName.trim() !== '' && slugifySymptomName(symptomName) === c.name);
  // Only a tapped chip counts as a pick; typed text stays free text.
  const selectedChoice = choices.find((c) => c.name === pickedName);

  // The Bristol scale belongs to bowel symptoms (the same sections rule as the
  // web). An entry that already holds a type keeps showing it.
  const showBristol =
    (
      selectedChoice ??
      // By id first: a renamed definition no longer matches the stored name.
      choices.find((c) => symptomId != null && c.definitionId === symptomId) ??
      choices.find(matchesChoice)
    )?.sections.bristol === true || bristolType !== null;

  const getImpactLabel = (imp: SymptomImpact) => {
    switch (imp) {
      case 'none':
        return t('symptoms.impacts.none', { defaultValue: 'None' });
      case 'mild':
        return t('symptoms.impacts.mild', { defaultValue: 'Mild' });
      case 'moderate':
        return t('symptoms.impacts.moderate', { defaultValue: 'Moderate' });
      case 'severe':
        return t('symptoms.impacts.severe', { defaultValue: 'Severe' });
    }
  };

  // The moment being picked: an episode's start, or a quick log's time. Neither
  // can be in the future, so a picked moment is clamped to now.
  const applyWhen = (d: Date) => {
    const now = new Date();
    const iso = (d > now ? now : d).toISOString();
    if (isEpisodic) setStartedAt(iso);
    else setLoggedAt(iso);
  };
  const whenIso = isEpisodic ? startedAt : loggedAt;

  // The start counts as moved only when it differs from the one the form
  // opened with, to the minute: the time sheet reports Done even when nothing
  // moved, and a change that is undone leaves the diary day alone.
  const originalStartMinute = Math.floor(
    new Date(existingEntry?.started_at ?? openedAt).getTime() / 60000
  );
  const startMoved =
    startedAt !== null &&
    Math.floor(new Date(startedAt).getTime() / 60000) !== originalStartMinute;

  // Back-dating offset handler
  const handleBackdate = (minutesBack: number) => {
    applyWhen(new Date(Date.now() - minutesBack * 60 * 1000));
  };

  // The sheets report Done even when nothing moved; keeping the same minute
  // keeps the stored seconds, so saving does not shift the moment.
  const sameMinute = (a: Date, b: Date) =>
    Math.floor(a.getTime() / 60000) === Math.floor(b.getTime() / 60000);
  const shownMoment = () =>
    new Date(whenIso ?? (isEpisodic ? openedAt : quickLogFallback));

  const handlePickStartDate = (day: string) => {
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    const d = new Date(whenIso ?? (isEpisodic ? openedAt : quickLogFallback));
    d.setFullYear(year, month - 1, dayOfMonth);
    if (sameMinute(d, shownMoment())) return;
    applyWhen(d);
  };

  const handlePickStartTime = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number);
    const d = new Date(whenIso ?? (isEpisodic ? openedAt : quickLogFallback));
    d.setHours(hours, minutes, 0, 0);
    if (sameMinute(d, shownMoment())) return;
    applyWhen(d);
  };

  const startDate = new Date(
    whenIso ?? (isEpisodic ? openedAt : quickLogFallback)
  );
  const startDateLabel = startDate.toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const startTimeLabel = startDate.toLocaleTimeString(locale, {
    hour: 'numeric',
    minute: '2-digit',
  });

  const handleSelectSymptom = (
    name: string,
    defId?: string,
    defScale?: SymptomScaleType,
    episodic?: boolean
  ) => {
    // A Bristol type belongs to the symptom it was chosen for. A renamed
    // definition keeps its id, so ids decide when both are known.
    const sameSymptom =
      defId && symptomId ? defId === symptomId : name === symptomName;
    if (!sameSymptom) setBristolType(null);
    setSymptomName(name);
    setSymptomId(defId || null);
    if (defScale) setScaleType(defScale);
    if (episodic !== undefined) setIsEpisodic(episodic);
  };

  const toggleItem = (
    list: string[],
    setList: (l: string[]) => void,
    item: string
  ) => {
    if (list.includes(item)) {
      setList(list.filter((i) => i !== item));
    } else {
      setList([...list, item]);
    }
  };

  const saveEntry = async () => {
    const startedUnder = accountGeneration();
    // The definition and the log go to the server the screen is showing.
    const serverConfig = serverOnScreen(queryClient) ?? undefined;
    if (!symptomName.trim()) {
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        t('symptoms.nameRequired', {
          defaultValue: 'Please enter a name for the symptom.',
        })
      );
      return;
    }

    // A tapped chip can disappear while the symptoms load (hidden elsewhere).
    if (!existingEntry && pickedName !== null && !selectedChoice) {
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        t('symptoms.pickedUnavailable', {
          defaultValue: 'That symptom is no longer available. Pick another.',
        })
      );
      return;
    }

    // A built-in becomes a saved definition the first time it is logged, as on
    // the web, so the entry can point at it.
    let entrySymptomId = symptomId;
    let definition: CreateSymptomDefinitionBody | undefined;
    if (!entrySymptomId && !existingEntry && selectedChoice) {
      entrySymptomId = selectedChoice.definitionId;
      // Saving a built-in overwrites a saved definition of the same name, so
      // it waits until the saved ones have loaded; a later load could not link
      // an entry already logged without its id.
      if (!entrySymptomId && !definitionsLoaded) {
        Alert.alert(
          t('common.error', { defaultValue: 'Error' }),
          t('symptoms.definitionsNotLoaded', {
            defaultValue:
              'Your symptoms have not finished loading. Try again in a moment.',
          })
        );
        return;
      }
      if (!entrySymptomId) {
        const body = definitionBodyFromChoice(selectedChoice);
        try {
          const saved = await saveDefinition.mutateAsync({
            ...body,
            quietWhenUnreachable: true,
            ...(serverConfig && { serverConfig }),
          });
          entrySymptomId = saved.id;
        } catch (error) {
          if (!serverMayBeDown(error)) return;
          // Saved along with the log once the server can be reached.
          definition = body;
        }
      }
    }

    // When opened on a future diary day, the untouched picker displays today's
    // moment (`openedAt`), so keep `entry_date` on `openedOn` to match it.
    const effectiveDate =
      existingEntry?.entry_date ??
      (!isEpisodic && !loggedAt && targetDate > openedOn
        ? openedOn
        : targetDate);
    const payload: CreateSymptomEntryBody = {
      symptom_name_snapshot:
        !existingEntry && selectedChoice
          ? selectedChoice.displayName
          : symptomName.trim(),
      symptom_id: entrySymptomId,
      severity,
      // A moved start, or a picked moment for a quick log, re-derives the day on
      // the server, in the profile timezone.
      entry_date:
        isEpisodic && startMoved
          ? undefined
          : !isEpisodic && loggedAt && loggedAt !== existingEntry?.logged_at
            ? undefined
            : effectiveDate,
      // A new quick log left alone on another diary day is saved at the midday
      // the form shows. On today the server stamps the save time.
      ...(!isEpisodic && loggedAt
        ? { logged_at: loggedAt }
        : !isEpisodic && !existingEntry && targetDate < openedOn
          ? { logged_at: new Date(quickLogFallback).toISOString() }
          : {}),
      bristol_type: showBristol ? bristolType : null,
      started_at: isEpisodic
        ? startedAt || new Date(openedAt).toISOString()
        : null,
      ended_at: endedAt,
      body_locations: bodyLocations,
      qualities,
      associated_symptoms: associatedSymptoms,
      triggers,
      impact,
      context_text: contextText.trim() || null,
      treatments: treatments.map((t) => ({
        name_snapshot: t.name_snapshot,
        kind: t.kind,
        effectiveness: t.effectiveness === 'unknown' ? null : t.effectiveness,
        notes: t.notes || null,
      })),
    };

    const queuedBefore = queuedCount();
    if (existingEntry) {
      await updateEntry.mutateAsync({ id: existingEntry.id, body: payload });
      toastIfKeptOnPhone(queuedBefore, t);
    } else {
      await logEntry.mutateAsync({
        ...payload,
        ...(definition && { definition, queueOnly: true }),
        startedUnder,
        ...(serverConfig && { serverConfig }),
      });
      toastIfKeptOnPhone(queuedBefore, t);
    }
    navigation.goBack();
  };

  // One save at a time, covering the definition request and the log together.
  const [saveGuard] = useState(createInFlightGuard);
  const handleSave = async () => {
    if (!saveGuard.tryEnter()) return;
    try {
      await saveEntry();
    } finally {
      saveGuard.leave();
    }
  };

  const handleEndNow = async () => {
    if (!existingEntry) return;
    await endEpisode.mutateAsync({
      id: existingEntry.id,
      body: {
        ended_at: new Date().toISOString(),
        treatments: treatments.map((t) => ({
          name_snapshot: t.name_snapshot,
          kind: t.kind,
          effectiveness: t.effectiveness === 'unknown' ? null : t.effectiveness,
          notes: t.notes || null,
        })),
      },
    });
    navigation.goBack();
  };

  const handleDelete = () => {
    if (!existingEntry) return;
    Alert.alert(
      t('symptoms.deleteTitle', { defaultValue: 'Delete Symptom Log' }),
      t('symptoms.deleteConfirm', {
        defaultValue: 'Are you sure you want to delete this entry?',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: async () => {
            await removeEntry.mutateAsync(existingEntry.id);
            navigation.goBack();
          },
        },
      ]
    );
  };

  const whenButtons = (
    <View className="flex-row gap-2">
      <TouchableOpacity
        onPress={() => calendarSheetRef.current?.present()}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={t('symptoms.startDateA11y', {
          defaultValue: 'Start date, {{date}}',
          date: startDateLabel,
        })}
        className="flex-1 bg-background border border-border rounded-xl px-3 py-2.5"
      >
        <Text className="text-xs text-text-muted">
          {t('symptoms.startDate', { defaultValue: 'Date' })}
        </Text>
        <Text
          className="text-sm font-semibold text-accent-primary"
          numberOfLines={1}
        >
          {startDateLabel}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={() => timeSheetRef.current?.present()}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={t('symptoms.startTimeA11y', {
          defaultValue: 'Start time, {{time}}',
          time: startTimeLabel,
        })}
        className="flex-1 bg-background border border-border rounded-xl px-3 py-2.5"
      >
        <Text className="text-xs text-text-muted">
          {t('symptoms.startTime', { defaultValue: 'Time' })}
        </Text>
        <Text
          className="text-sm font-semibold text-accent-primary"
          numberOfLines={1}
        >
          {startTimeLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );

  const header = useScreenHeader({
    title: existingEntry
      ? t('symptoms.editTitle', { defaultValue: 'Edit Symptom' })
      : t('symptoms.logTitle', { defaultValue: 'Log Symptom' }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: existingEntry
      ? [
          {
            kind: 'icon',
            sfSymbol: 'trash',
            ionicon: 'trash-outline',
            onPress: handleDelete,
            accessibilityLabel: t('common.delete', { defaultValue: 'Delete' }),
            identifier: 'symptom-log-delete',
          },
          {
            kind: 'primary',
            label: t('common.save', { defaultValue: 'Save' }),
            onPress: handleSave,
            busy:
              Boolean(entryId && !existingEntry && isEntryLoading) ||
              saveDefinition.isPending ||
              logEntry.isPending ||
              updateEntry.isPending,
            identifier: 'symptom-log-save',
          },
        ]
      : [
          {
            kind: 'icon',
            sfSymbol: 'clock.arrow.circlepath',
            ionicon: 'time-outline',
            onPress: () =>
              navigation.navigate('SymptomHistory', {
                symptomId: symptomId ?? undefined,
              }),
            accessibilityLabel: t('symptoms.history', {
              defaultValue: 'History',
            }),
            identifier: 'symptom-log-history',
          },
          {
            kind: 'primary',
            label: t('common.save', { defaultValue: 'Save' }),
            onPress: handleSave,
            busy:
              Boolean(entryId && !existingEntry && isEntryLoading) ||
              saveDefinition.isPending ||
              logEntry.isPending ||
              updateEntry.isPending,
            identifier: 'symptom-log-save',
          },
        ],
  });

  const mapKind =
    symptomName.toLowerCase().includes('head') ||
    symptomName.toLowerCase().includes('migraine')
      ? 'head'
      : 'body';

  return (
    <View className="flex-1 bg-background">
      {header}

      {entryId && !existingEntry && isEntryLoading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#3b82f6" />
        </View>
      ) : (
        <>
          <ScrollView
            className="flex-1 px-4 py-3 space-y-6"
            keyboardShouldPersistTaps="handled"
          >
            {/* Symptom Selection Chips */}
            <View className="space-y-2">
              <Text className="text-xs font-bold text-text-muted uppercase tracking-wider">
                {t('symptoms.symptom', { defaultValue: 'Symptom' })}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {choices.map((choice) => {
                  const selected = symptomId
                    ? choice.definitionId === symptomId
                    : matchesChoice(choice);
                  return (
                    <TouchableOpacity
                      key={choice.name}
                      onPress={() => {
                        handleSelectSymptom(
                          choice.displayName,
                          choice.definitionId ?? undefined,
                          choice.scaleType,
                          choice.isEpisodic
                        );
                        setPickedName(choice.name);
                      }}
                      className={`px-3 py-2 rounded-xl border ${
                        selected
                          ? 'bg-accent-primary border-accent-primary'
                          : 'bg-surface border-border'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          selected ? 'text-white' : 'text-text-primary'
                        }`}
                      >
                        {labelFor(choice)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Custom Symptom Name Input */}
              <TextInput
                placeholder={t('symptoms.orCustomName', {
                  defaultValue: 'Or type custom symptom...',
                })}
                placeholderTextColor={textMuted || '#94a3b8'}
                value={symptomName}
                onChangeText={(text) => {
                  handleSelectSymptom(text);
                  setPickedName(null);
                }}
                className="bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary mt-2"
              />
            </View>

            {/* Ongoing vs Quick Log & Timing */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-3">
              <View className="flex-row justify-between items-center">
                <Text className="text-sm font-semibold text-text-primary">
                  {t('symptoms.ongoingEpisode', {
                    defaultValue: 'Track as ongoing episode',
                  })}
                </Text>
                <Switch value={isEpisodic} onValueChange={setIsEpisodic} />
              </View>

              {!isEpisodic && (
                <View className="space-y-2 pt-2 border-t border-border/50">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-xs text-text-muted">
                      {t('symptoms.loggedWhen', { defaultValue: 'When:' })}
                    </Text>
                    {loggedAt && (
                      <TouchableOpacity
                        onPress={() => setLoggedAt(new Date().toISOString())}
                        className="px-2.5 py-1 rounded-lg bg-background border border-border"
                      >
                        <Text className="text-xs font-medium text-text-primary">
                          {t('symptoms.timing.now', { defaultValue: 'Now' })}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  {whenButtons}
                </View>
              )}

              {isEpisodic && (
                <View className="space-y-2 pt-2 border-t border-border/50">
                  <Text className="text-xs text-text-muted">
                    {t('symptoms.startedWhen', {
                      defaultValue: 'Started when:',
                    })}
                  </Text>
                  <View className="flex-row gap-1.5 flex-wrap">
                    <TouchableOpacity
                      onPress={() => handleBackdate(0)}
                      className="px-2.5 py-1.5 rounded-lg bg-background border border-border"
                    >
                      <Text className="text-xs font-medium text-text-primary">
                        {t('symptoms.timing.now', { defaultValue: 'Now' })}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleBackdate(15)}
                      className="px-2.5 py-1.5 rounded-lg bg-background border border-border"
                    >
                      <Text className="text-xs font-medium text-text-primary">
                        {t('symptoms.timing.m15', { defaultValue: '-15m' })}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleBackdate(60)}
                      className="px-2.5 py-1.5 rounded-lg bg-background border border-border"
                    >
                      <Text className="text-xs font-medium text-text-primary">
                        {t('symptoms.timing.h1', { defaultValue: '-1h' })}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleBackdate(180)}
                      className="px-2.5 py-1.5 rounded-lg bg-background border border-border"
                    >
                      <Text className="text-xs font-medium text-text-primary">
                        {t('symptoms.timing.h3', { defaultValue: '-3h' })}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleBackdate(1440)}
                      className="px-2.5 py-1.5 rounded-lg bg-background border border-border"
                    >
                      <Text className="text-xs font-medium text-text-primary">
                        {t('symptoms.timing.d1', { defaultValue: '-1d' })}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {whenButtons}

                  {existingEntry && !endedAt && (
                    <TouchableOpacity
                      onPress={handleEndNow}
                      className="bg-amber-500/20 border border-amber-500/40 py-2.5 rounded-xl items-center mt-2"
                    >
                      <Text className="text-xs font-bold text-amber-500">
                        {t('symptoms.endEpisodeNow', {
                          defaultValue: 'End Episode Now',
                        })}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>

            {/* Severity */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl">
              <SeveritySlider
                scaleType={scaleType}
                value={severity}
                onChange={setSeverity}
              />
            </View>

            {/* Bristol stool type, for bowel symptoms (#3799) */}
            {showBristol && (
              <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
                <Text className="text-sm font-semibold text-text-primary">
                  {t('symptoms.bristol.title', {
                    defaultValue: 'Bristol stool type',
                  })}
                </Text>
                <View className="flex-row gap-1.5">
                  {BRISTOL_TYPES.map((type) => {
                    const isSelected = bristolType === type;
                    return (
                      <TouchableOpacity
                        key={type}
                        onPress={() => setBristolType(isSelected ? null : type)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={t('symptoms.bristol.typeA11y', {
                          defaultValue: 'Bristol type {{n}}',
                          n: type,
                        })}
                        className={`flex-1 py-2 rounded-xl items-center border ${
                          isSelected
                            ? 'bg-accent-primary border-accent-primary'
                            : 'bg-background border-border'
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            isSelected ? 'text-white' : 'text-text-primary'
                          }`}
                        >
                          {t('symptoms.bristol.type', {
                            defaultValue: 'T{{n}}',
                            n: type,
                          })}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <Text className="text-xs text-text-muted">
                  {t('symptoms.bristol.help', {
                    defaultValue:
                      'T1 is hard lumps, T4 is smooth and soft, T7 is liquid. Tap again to clear.',
                  })}
                </Text>
              </View>
            )}

            {/* Location Picker */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.location', { defaultValue: 'Location' })}
              </Text>
              <SymptomLocationPicker
                kind={mapKind}
                selected={bodyLocations}
                onToggle={(label) =>
                  toggleItem(bodyLocations, setBodyLocations, label)
                }
              />
            </View>

            {/* Qualities / Descriptors */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.qualities', { defaultValue: 'Pain Qualities' })}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {sortOptions(BUILT_IN_OPTIONS.quality).map((q) => {
                  const isSelected = qualities.includes(q);
                  return (
                    <TouchableOpacity
                      key={q}
                      onPress={() => toggleItem(qualities, setQualities, q)}
                      className={`px-3 py-1.5 rounded-full border ${
                        isSelected
                          ? 'bg-accent-primary/20 border-accent-primary'
                          : 'bg-background border-border'
                      }`}
                    >
                      <Text
                        className={`text-xs ${
                          isSelected
                            ? 'text-accent-primary font-semibold'
                            : 'text-text-primary'
                        }`}
                      >
                        {tr(q)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Associated Symptoms / Aura */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.associated', {
                  defaultValue: 'Associated Symptoms / Aura',
                })}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {sortOptions(BUILT_IN_OPTIONS.associated).map((item) => {
                  const isSelected = associatedSymptoms.includes(item);
                  return (
                    <TouchableOpacity
                      key={item}
                      onPress={() =>
                        toggleItem(
                          associatedSymptoms,
                          setAssociatedSymptoms,
                          item
                        )
                      }
                      className={`px-3 py-1.5 rounded-full border ${
                        isSelected
                          ? 'bg-accent-primary/20 border-accent-primary'
                          : 'bg-background border-border'
                      }`}
                    >
                      <Text
                        className={`text-xs ${
                          isSelected
                            ? 'text-accent-primary font-semibold'
                            : 'text-text-primary'
                        }`}
                      >
                        {tr(item)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Triggers */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.triggers', { defaultValue: 'Triggers' })}
              </Text>
              <View className="flex-row flex-wrap gap-1.5">
                {sortOptions(BUILT_IN_OPTIONS.trigger).map((trig) => {
                  const isSelected = triggers.includes(trig);
                  return (
                    <TouchableOpacity
                      key={trig}
                      onPress={() => toggleItem(triggers, setTriggers, trig)}
                      className={`px-3 py-1.5 rounded-full border ${
                        isSelected
                          ? 'bg-amber-600/20 border-amber-500'
                          : 'bg-background border-border'
                      }`}
                    >
                      <Text
                        className={`text-xs ${
                          isSelected
                            ? 'text-amber-500 font-semibold'
                            : 'text-text-primary'
                        }`}
                      >
                        {tr(trig)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Treatments & Relief */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.treatments', {
                  defaultValue: 'Treatments & Relief',
                })}
              </Text>
              <TreatmentsSection
                treatments={treatments}
                onChange={setTreatments}
              />
            </View>

            {/* Impact on Day */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.impact', { defaultValue: 'Impact on Day' })}
              </Text>
              <View className="flex-row gap-1.5">
                {IMPACT_OPTIONS.map((opt) => {
                  const isSelected = impact === opt;
                  return (
                    <TouchableOpacity
                      key={opt}
                      onPress={() => setImpact(isSelected ? null : opt)}
                      className={`flex-1 py-2 rounded-xl items-center border ${
                        isSelected
                          ? 'bg-accent-primary border-accent-primary'
                          : 'bg-background border-border'
                      }`}
                    >
                      <Text
                        className={`text-xs font-semibold ${
                          isSelected ? 'text-white' : 'text-text-primary'
                        }`}
                      >
                        {getImpactLabel(opt)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Notes */}
            <View className="bg-surface border border-border p-3.5 rounded-2xl space-y-2">
              <Text className="text-sm font-semibold text-text-primary">
                {t('symptoms.notes', { defaultValue: 'Notes & Observations' })}
              </Text>
              <TextInput
                multiline
                numberOfLines={3}
                placeholder={t('symptoms.notesPlaceholder', {
                  defaultValue: 'Any additional notes or observations...',
                })}
                placeholderTextColor={textMuted || '#94a3b8'}
                value={contextText}
                onChangeText={setContextText}
                className="bg-background border border-border rounded-xl p-3 text-sm text-text-primary min-h-[80px]"
              />
            </View>

            <View className="h-20" />
          </ScrollView>

          {/* Sticky Save Bar */}
          <FooterSaveBar
            onPress={handleSave}
            busy={
              Boolean(entryId && !existingEntry && isEntryLoading) ||
              saveDefinition.isPending ||
              logEntry.isPending ||
              updateEntry.isPending
            }
            label={
              existingEntry
                ? t('common.save', { defaultValue: 'Save' })
                : t('symptoms.logSymptom', { defaultValue: 'Log Symptom' })
            }
          />
          <CalendarSheet
            ref={calendarSheetRef}
            selectedDate={toLocalDateString(startDate)}
            onSelectDate={handlePickStartDate}
            maxDate={today}
          />
          <TimeSheet
            ref={timeSheetRef}
            value={dateToTimeString(startDate)}
            onSelectTime={handlePickStartTime}
            commitOn="done"
          />
        </>
      )}
    </View>
  );
}
