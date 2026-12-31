import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  Pencil,
  Plus,
  Trash2,
  Activity,
  CircleDashed,
  Clock,
  Droplet,
  Droplets,
  Dumbbell,
  Hourglass,
  NotebookPen,
  Palette,
  Scale,
  Shapes,
  Timer,
} from 'lucide-react';
import {
  BOWEL_AMOUNTS,
  BOWEL_COLOURS,
  BOWEL_COLOUR_SWATCHES,
  BOWEL_MAX_DURATION_SECONDS,
  BOWEL_MAX_PAIN,
  BOWEL_STRAINING_LEVELS,
  BOWEL_URGENCY_LEVELS,
  formatRaceTime,
  instantForDay,
  instantHourMinute,
  knownBowelCount,
  instantToDay,
  localDateTimeToUtc,
  needsBowelWarning,
  todayInZone,
  type BowelAmount,
  type BowelColour,
  type BowelContext,
  type BowelMovementResponse,
} from '@workspace/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { TimeInput } from '@/components/ui/TimeInput';
import { ToastAction } from '@/components/ui/toast';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { BristolPicker } from '@/components/bowel/BristolPicker';
import { DurationInput } from '@/components/DurationInput';
import {
  AmountDot,
  FieldLabel,
  LevelBars,
} from '@/components/bowel/BowelGlyphs';
import { BristolDrawing } from '@/components/bowel/BristolDrawing';
import { BowelWarning } from '@/components/bowel/BowelWarning';
import BowelCalendar from './BowelCalendar';
import {
  amountLabel,
  bristolLabel,
  colourLabel,
  strainingLabel,
  urgencyLabel,
} from '@/components/bowel/bowelLabels';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  useBowelContext,
  useBowelDaySummary,
  useBowelImportPreview,
  useCreateBowelMovementMutation,
  useDeleteBowelMovementMutation,
  useImportBowelMutation,
  useNoBowelMovementMutation,
  useUpdateBowelMovementMutation,
} from '@/hooks/CheckIn/useBowelTracking';

interface BowelSectionProps {
  selectedDate: string;
  onDateChange: (day: string) => void;
}

interface FormState {
  time: string;
  bristol: number | null;
  amount: BowelAmount | null;
  colour: BowelColour | null;
  urgency: number | null;
  pain: string;
  straining: number;
  incomplete: boolean;
  blood: boolean;
  mucus: boolean;
  durationSeconds: number | null;
  notes: string;
}

const FLAG_ICONS = {
  incomplete: CircleDashed,
  blood: Droplet,
  mucus: Droplets,
};

const Chip = ({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    className={cn(
      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      selected
        ? 'border-primary bg-primary/10 text-primary'
        : 'bg-background text-muted-foreground hover:bg-muted'
    )}
  >
    {children}
  </button>
);

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-lg border p-3">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div className="text-xl font-semibold mt-1">{value}</div>
  </div>
);

/** The food, drink, sleep and medication logged around one movement. */
const AroundThisTime = ({ context }: { context: BowelContext }) => {
  const { t } = useTranslation();
  const lines = context.days.map((day) => {
    const parts = [
      day.foods.join(', '),
      day.water_ml !== null
        ? t('bowel.context.water', '{{litres}} L water', {
            litres: (day.water_ml / 1000).toFixed(1),
          })
        : '',
      day.fibre_g !== null
        ? t('bowel.context.fibre', '{{grams}} g fibre', {
            grams: Math.round(day.fibre_g),
          })
        : '',
      day.workouts.join(', '),
    ].filter(Boolean);
    return {
      date: day.date,
      label:
        day.label === 'day_of'
          ? t('bowel.context.dayOf', 'That day')
          : t('bowel.context.dayBefore', 'Day before'),
      text: parts.join(' · ') || t('bowel.context.nothing', 'Nothing logged'),
    };
  });
  return (
    <div className="mt-2 space-y-1 text-xs text-muted-foreground">
      {lines.map((line) => (
        <p key={line.date}>
          <span className="font-medium text-foreground">{line.label}: </span>
          {line.text}
        </p>
      ))}
      {context.sleep_minutes !== null && (
        <p>
          {t('bowel.context.sleep', 'Sleep before: {{hours}} h {{minutes}} m', {
            hours: Math.floor(context.sleep_minutes / 60),
            minutes: context.sleep_minutes % 60,
          })}
        </p>
      )}
      {context.medications.length > 0 && (
        <p>
          {t('bowel.context.medications', 'Medication in the 24 h before: ')}
          {context.medications
            .map((m) => (m.dose ? `${m.name} ${m.dose}` : m.name))
            .join(', ')}
        </p>
      )}
    </div>
  );
};

export const BowelSection = ({
  selectedDate,
  onDateChange,
}: BowelSectionProps) => {
  const { t } = useTranslation();
  const { timezone, formatTime, formatDateInUserTimezone } = usePreferences();
  const { isActingOnBehalf } = useActiveUser();
  const { toast } = useToast();

  const {
    data: summary,
    isLoading,
    isError,
    refetch,
  } = useBowelDaySummary(selectedDate);
  const createMovement = useCreateBowelMovementMutation();
  const updateMovement = useUpdateBowelMovementMutation();
  const deleteMovement = useDeleteBowelMovementMutation();
  const noMovement = useNoBowelMovementMutation();
  const { data: importPreview } = useBowelImportPreview(!isActingOnBehalf);
  const importEntries = useImportBowelMutation();

  const [editing, setEditing] = useState<BowelMovementResponse | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [openContext, setOpenContext] = useState<string | null>(null);

  const { data: context } = useBowelContext(
    openContext ? [openContext] : [],
    openContext !== null
  );

  const isToday = selectedDate === todayInZone(timezone);
  const clock = (instant: string | Date) => {
    const { hour, minute } = instantHourMinute(instant, timezone);
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  };

  const quickLog = async (bristol: number | null) => {
    const saved = await createMovement.mutateAsync({
      entry_date: selectedDate,
      occurred_at: instantForDay(selectedDate, timezone).toISOString(),
      bristol_type: bristol,
    });
    toast({
      title:
        bristol === null
          ? t('bowel.toast.saved', 'Movement saved')
          : t('bowel.toast.savedType', 'Type {{type}} saved', {
              type: bristol,
            }),
      action: (
        <ToastAction
          altText={t('bowel.toast.undo', 'Undo')}
          onClick={() => deleteMovement.mutate(saved.id)}
        >
          {t('bowel.toast.undo', 'Undo')}
        </ToastAction>
      ),
    });
  };

  const openCreate = () => {
    setEditing(null);
    setForm({
      time: isToday ? clock(new Date()) : '12:00',
      bristol: null,
      amount: null,
      colour: null,
      urgency: null,
      pain: '',
      straining: 0,
      incomplete: false,
      blood: false,
      mucus: false,
      durationSeconds: null,
      notes: '',
    });
  };

  const openEdit = (movement: BowelMovementResponse) => {
    setEditing(movement);
    setForm({
      time: clock(movement.occurred_at),
      bristol: movement.bristol_type,
      amount: movement.amount,
      colour: movement.colour,
      urgency: movement.urgency,
      pain: movement.pain === null ? '' : String(movement.pain),
      straining: movement.straining,
      incomplete: movement.incomplete,
      blood: movement.blood,
      mucus: movement.mucus,
      durationSeconds: movement.duration_seconds,
      notes: movement.notes ?? '',
    });
  };

  const closeForm = () => {
    setForm(null);
    setEditing(null);
  };

  const painValue = form && form.pain !== '' ? Number(form.pain) : null;
  const durationSeconds = form?.durationSeconds ?? null;
  const formInvalid =
    !form ||
    !form.time ||
    (durationSeconds !== null &&
      (durationSeconds < 1 || durationSeconds > BOWEL_MAX_DURATION_SECONDS));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || formInvalid) return;
    const day = editing?.entry_date ?? selectedDate;
    const body = {
      entry_date: day,
      // Rebuilt only when the time was changed: the picker has no seconds.
      occurred_at:
        editing && form.time === clock(editing.occurred_at)
          ? editing.occurred_at
          : localDateTimeToUtc(
              // The time shown is on the entry's own date here, which travel
              // can leave a day away from the day it is filed under.
              `${editing ? instantToDay(new Date(editing.occurred_at), timezone) : day}T${form.time}`,
              timezone
            ).toISOString(),
      bristol_type: form.bristol,
      amount: form.amount,
      colour: form.colour,
      urgency: form.urgency,
      pain: painValue,
      straining: form.straining,
      incomplete: form.incomplete,
      blood: form.blood,
      mucus: form.mucus,
      duration_seconds: durationSeconds,
      notes: form.notes.trim() || null,
    };
    if (editing) {
      await updateMovement.mutateAsync({ id: editing.id, data: body });
    } else {
      await createMovement.mutateAsync(body);
    }
    closeForm();
  };

  const entryDetails = (movement: BowelMovementResponse) =>
    [
      formatTime(movement.occurred_at, { asInstant: true }),
      movement.amount && amountLabel(t, movement.amount),
      movement.colour && colourLabel(t, movement.colour),
      movement.urgency !== null && urgencyLabel(t, movement.urgency),
      movement.pain !== null &&
        t('bowel.entry.pain', 'Pain {{pain}}/10', { pain: movement.pain }),
      movement.straining > 0 && strainingLabel(t, movement.straining),
      movement.incomplete && t('bowel.fields.incomplete', 'Incomplete'),
      movement.blood && t('bowel.fields.blood', 'Blood'),
      movement.mucus && t('bowel.fields.mucus', 'Mucus'),
      movement.duration_seconds !== null &&
        t('bowel.entry.duration', 'Took {{time}}', {
          time: formatRaceTime(movement.duration_seconds),
        }),
    ]
      .filter(Boolean)
      .join(' · ');

  const last = summary?.last;
  // A day that has not loaded is not a day with nothing logged.
  const lastText = !summary
    ? '-'
    : !last
      ? t('bowel.stats.none', 'None yet')
      : last.entry_date === selectedDate
        ? formatTime(last.occurred_at, { asInstant: true })
        : t('bowel.stats.daysAgo', '{{count}} days ago', {
            count: summary?.days_since_last ?? 0,
          });

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-6">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 pb-3">
            <div>
              <CardTitle className="text-lg">
                {t('bowel.title', 'Bowel movements')}
              </CardTitle>
              <CardDescription>
                {t(
                  'bowel.description',
                  'Tap a type to save it now. Every detail is optional.'
                )}
              </CardDescription>
            </div>
            <div className="flex gap-2">
              <Button
                variant={summary?.no_movement ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={summary?.no_movement ?? false}
                disabled={!summary || summary.count > 0 || noMovement.isPending}
                onClick={() =>
                  noMovement.mutate({
                    date: selectedDate,
                    marked: !summary?.no_movement,
                  })
                }
              >
                {isToday
                  ? t('bowel.noMovementToday', 'No movement today')
                  : t('bowel.noMovementDay', 'No movement this day')}
              </Button>
              <Button size="sm" className="gap-1" onClick={openCreate}>
                <Plus className="h-4 w-4" />
                {t('bowel.log', 'Log')}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <Stat
                label={
                  isToday
                    ? t('bowel.stats.today', 'Today')
                    : t('bowel.stats.thisDay', 'This day')
                }
                value={
                  !summary
                    ? '-'
                    : summary.no_movement
                      ? t('bowel.stats.noMovement', 'No movement')
                      : summary.count
                        ? String(summary.count)
                        : t('bowel.stats.notLogged', 'Not logged')
                }
              />
              <Stat
                label={t('bowel.stats.last', 'Last one')}
                value={lastText}
              />
              <Stat
                label={t('bowel.stats.week', 'Last 7 days')}
                value={summary ? String(summary.last_7_days_count) : '-'}
              />
            </div>

            {summary && (
              <div className="grid grid-cols-7 gap-1 text-center">
                {summary.week.map((day) => {
                  const count = knownBowelCount(day);
                  return (
                    <div key={day.date} className="rounded-md border py-1">
                      <div className="text-[10px] text-muted-foreground">
                        {formatDateInUserTimezone(day.date, 'EEE')}
                      </div>
                      <div className="text-sm font-medium">
                        {count === null ? (
                          <span className="text-muted-foreground/40">·</span>
                        ) : count === 0 ? (
                          '–'
                        ) : (
                          count
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <BristolPicker
              value={null}
              onChange={(type) => quickLog(type)}
              disabled={createMovement.isPending}
            />
            <div className="flex justify-end">
              <Button
                variant="link"
                size="sm"
                disabled={createMovement.isPending}
                onClick={() => quickLog(null)}
              >
                {t('bowel.notSure', 'Save without a type')}
              </Button>
            </div>

            {!isActingOnBehalf && (importPreview?.available ?? 0) > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
                <span>
                  {t(
                    'bowel.import.offer',
                    '{{count}} symptom entries have a Bristol type. Copy them here? The originals stay.',
                    { count: importPreview?.available }
                  )}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={importEntries.isPending}
                  onClick={() => importEntries.mutate()}
                >
                  {t('bowel.import.action', 'Copy entries')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">
              {t('bowel.entries', 'Entries')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t('bowel.loading', 'Loading...')}
              </p>
            ) : isError ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-sm text-destructive">
                  {t('bowel.loadError', 'Failed to load this day.')}
                </p>
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  {t('common.retry', 'Retry')}
                </Button>
              </div>
            ) : !summary || summary.entries.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground border border-dashed rounded-xl">
                {summary?.no_movement
                  ? t('bowel.emptyMarked', 'Marked as no movement')
                  : t('bowel.empty', 'Nothing logged for this day')}
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {summary.entries.map((movement) => {
                  const expanded = openContext === movement.id;
                  const around = expanded
                    ? context?.find((c) => c.entry_id === movement.id)
                    : undefined;
                  return (
                    <div key={movement.id} className="py-3 space-y-2">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="inline-flex h-16 w-24 shrink-0 items-center justify-center rounded-lg bg-muted">
                            <BristolDrawing
                              type={movement.bristol_type}
                              className="h-auto w-20"
                            />
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-sm">
                              {movement.bristol_type === null
                                ? t('bowel.typeUnknown', 'Type not noted')
                                : t(
                                    'bowel.typeNumbered',
                                    'Type {{type}}: {{name}}',
                                    {
                                      type: movement.bristol_type,
                                      name: bristolLabel(
                                        t,
                                        movement.bristol_type
                                      ),
                                    }
                                  )}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {entryDetails(movement)}
                            </div>
                            {movement.notes && (
                              <div className="text-xs italic text-muted-foreground">
                                {movement.notes}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground"
                            onClick={() => openEdit(movement)}
                            aria-label={t('bowel.edit', 'Edit')}
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setToDelete(movement.id)}
                            aria-label={t('bowel.delete', 'Delete')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      {needsBowelWarning(movement) && <BowelWarning />}
                      <button
                        type="button"
                        aria-expanded={expanded}
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          setOpenContext(expanded ? null : movement.id)
                        }
                      >
                        <ChevronDown
                          className={cn('h-3 w-3', expanded && 'rotate-180')}
                        />
                        {t('bowel.context.title', 'Around this time')}
                      </button>
                      {around && <AroundThisTime context={around} />}
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <BowelCalendar
        key={selectedDate.slice(0, 7)}
        selectedDate={selectedDate}
        onDateChange={onDateChange}
      />

      <Dialog
        open={form !== null}
        onOpenChange={(open) => !open && closeForm()}
      >
        <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t('bowel.dialog.editTitle', 'Edit entry')
                : t('bowel.dialog.createTitle', 'Log a bowel movement')}
            </DialogTitle>
          </DialogHeader>
          {form && (
            <form onSubmit={handleSubmit} className="space-y-4 pt-2">
              <div className="space-y-2">
                <FieldLabel icon={Shapes}>
                  {t('bowel.fields.type', 'Type')}
                </FieldLabel>
                <BristolPicker
                  value={form.bristol}
                  onChange={(bristol) => setForm({ ...form, bristol })}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Clock} id="bowel-time-label">
                  {t('bowel.fields.time', 'Time')}
                </FieldLabel>
                <TimeInput
                  aria-labelledby="bowel-time-label"
                  value={form.time}
                  onChange={(time) => setForm({ ...form, time })}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Scale}>
                  {t('bowel.fields.amount', 'Amount')}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {BOWEL_AMOUNTS.map((amount) => (
                    <Chip
                      key={amount}
                      selected={form.amount === amount}
                      onClick={() =>
                        setForm({
                          ...form,
                          amount: form.amount === amount ? null : amount,
                        })
                      }
                    >
                      <AmountDot step={BOWEL_AMOUNTS.indexOf(amount)} />
                      {amountLabel(t, amount)}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Palette}>
                  {t('bowel.fields.colour', 'Colour')}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {BOWEL_COLOURS.map((colour) => (
                    <Chip
                      key={colour}
                      selected={form.colour === colour}
                      onClick={() =>
                        setForm({
                          ...form,
                          colour: form.colour === colour ? null : colour,
                        })
                      }
                    >
                      <span
                        aria-hidden
                        className="h-4 w-4 rounded-full border border-foreground/30"
                        style={{
                          backgroundColor: BOWEL_COLOUR_SWATCHES[colour],
                        }}
                      />
                      {colourLabel(t, colour)}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Timer}>
                  {t('bowel.fields.urgency', 'Urgency')}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {BOWEL_URGENCY_LEVELS.map((level) => (
                    <Chip
                      key={level}
                      selected={form.urgency === level}
                      onClick={() =>
                        setForm({
                          ...form,
                          urgency: form.urgency === level ? null : level,
                        })
                      }
                    >
                      <LevelBars level={level} max={3} />
                      {urgencyLabel(t, level)}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Dumbbell}>
                  {t('bowel.fields.straining', 'Straining')}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {BOWEL_STRAINING_LEVELS.map((level) => (
                    <Chip
                      key={level}
                      selected={form.straining === level}
                      onClick={() => setForm({ ...form, straining: level })}
                    >
                      <LevelBars level={level} max={2} />
                      {strainingLabel(t, level)}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Activity}>
                  {t('bowel.fields.pain', 'Pain (0-10)')}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {Array.from({ length: BOWEL_MAX_PAIN + 1 }, (_, level) => (
                    <Chip
                      key={level}
                      selected={form.pain === String(level)}
                      onClick={() =>
                        setForm({
                          ...form,
                          pain:
                            form.pain === String(level) ? '' : String(level),
                        })
                      }
                    >
                      {level}
                    </Chip>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel icon={Hourglass} htmlFor="bowel-duration">
                  {t('bowel.fields.duration', 'Time spent (m:ss)')}
                </FieldLabel>
                <DurationInput
                  id="bowel-duration"
                  seconds={form.durationSeconds}
                  onSecondsChange={(seconds) =>
                    setForm({ ...form, durationSeconds: seconds })
                  }
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(
                  [
                    ['incomplete', t('bowel.fields.incomplete', 'Incomplete')],
                    ['blood', t('bowel.fields.blood', 'Blood')],
                    ['mucus', t('bowel.fields.mucus', 'Mucus')],
                  ] as const
                ).map(([key, label]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between rounded-lg border p-2"
                  >
                    <FieldLabel icon={FLAG_ICONS[key]} htmlFor={`bowel-${key}`}>
                      {label}
                    </FieldLabel>
                    <Switch
                      id={`bowel-${key}`}
                      checked={form[key]}
                      onCheckedChange={(checked) =>
                        setForm({ ...form, [key]: checked })
                      }
                    />
                  </div>
                ))}
              </div>
              {needsBowelWarning(form) && <BowelWarning />}
              <div className="space-y-2">
                <FieldLabel icon={NotebookPen} htmlFor="bowel-notes">
                  {t('bowel.fields.notes', 'Notes')}
                </FieldLabel>
                <Textarea
                  id="bowel-notes"
                  rows={2}
                  maxLength={2000}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeForm}>
                  {t('common.cancel', 'Cancel')}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    formInvalid ||
                    createMovement.isPending ||
                    updateMovement.isPending
                  }
                >
                  {t('common.save', 'Save')}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('bowel.deleteTitle', 'Delete this entry?')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('bowel.deleteBody', 'This cannot be undone.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t('common.cancel', 'Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (toDelete) deleteMovement.mutate(toDelete);
                setToDelete(null);
              }}
            >
              {t('bowel.delete', 'Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
