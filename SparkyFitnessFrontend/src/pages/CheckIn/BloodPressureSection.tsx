import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  addDays,
  bloodPressureBodyPositionSchema,
  classifyBloodPressure,
  homeBloodPressureAverage,
  instantHourMinute,
  instantToDay,
  isBloodPressureInFuture,
  localDateTimeToUtc,
  summarizeBloodPressure,
  todayInZone,
  type BloodPressureArm,
  type BloodPressureBodyPosition,
  type TimedBloodPressureReading,
} from '@workspace/shared';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/TimeInput';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useBloodPressureRange,
  useCreateBloodPressureMutation,
  useDeleteBloodPressureMutation,
  useUpdateBloodPressureMutation,
} from '@/hooks/CheckIn/useBloodPressure';
import {
  BLOOD_PRESSURE_CATEGORY_CLASSES,
  bloodPressureCategoryLabel,
} from './bloodPressureCopy';

interface BloodPressureSectionProps {
  selectedDate: string;
}

interface Reading extends TimedBloodPressureReading {
  id: string;
  at: number;
  pulse: number | null;
  arm: string | null;
  bodyPosition: string | null;
  note: string | null;
  manual: boolean;
}

interface FormState {
  systolic: string;
  diastolic: string;
  pulse: string;
  time: string;
  arm: BloodPressureArm | 'none';
  bodyPosition: BloodPressureBodyPosition | 'none';
  note: string;
}

const RANGE_DAYS = [7, 30, 90] as const;

const emptyForm = (time: string): FormState => ({
  systolic: '',
  diastolic: '',
  pulse: '',
  time,
  arm: 'none',
  bodyPosition: 'none',
  note: '',
});

const pad = (n: number) => String(n).padStart(2, '0');

export const BloodPressureSection = ({
  selectedDate,
}: BloodPressureSectionProps) => {
  const { t } = useTranslation();
  const { timezone, formatTime } = usePreferences();
  const { isActingOnBehalf } = useActiveUser();

  const [days, setDays] = useState<(typeof RANGE_DAYS)[number]>(30);
  const startDate = addDays(selectedDate, -(days - 1));
  const { data, isLoading, isError, refetch } = useBloodPressureRange(
    startDate,
    selectedDate
  );
  const createReading = useCreateBloodPressureMutation();
  const updateReading = useUpdateBloodPressureMutation();
  const deleteReading = useDeleteBloodPressureMutation();

  // The time a new reading starts at: now for today, noon for another day, so
  // a new reading never starts in the future.
  const defaultTimeFor = (day: string) => {
    if (day !== todayInZone(timezone)) return '12:00';
    const { hour, minute } = instantHourMinute(new Date(), timezone);
    return `${pad(hour)}:${pad(minute)}`;
  };
  const [form, setForm] = useState<FormState>(() =>
    emptyForm(defaultTimeFor(selectedDate))
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  // The day of the reading being edited: it keeps its own day, whichever day
  // is selected above.
  const [editingDate, setEditingDate] = useState<string | null>(null);
  // Whether the reading being edited came from a device or health app. It is
  // kept with the edit, not looked up in the list, so changing the range the
  // list shows cannot flip it.
  const [editingSynced, setEditingSynced] = useState(false);
  // The context fields as the edit started, so a synced reading sends only
  // what the person changed: the server treats every key it receives as a
  // deliberate choice that a later sync must not overwrite.
  const [originalForm, setOriginalForm] = useState<FormState | null>(null);
  // Counts every change to the draft, so a save that finishes after the person
  // moved on can tell the draft is no longer the one it saved.
  const draftVersion = useRef(0);
  // Counts the edit sessions (a reading picked, or the form reset), so a save
  // that finishes later only moves the baseline of the edit it belongs to.
  const editSession = useRef(0);
  const patchForm = (patch: Partial<FormState>) => {
    draftVersion.current += 1;
    if (patch.time !== undefined) setTimeTouched(true);
    setForm((current) => ({ ...current, ...patch }));
  };
  const [toDelete, setToDelete] = useState<string | null>(null);

  const defaultTime = () => defaultTimeFor(selectedDate);
  // Another day was picked: a new reading's untouched time follows it. Set
  // during render (the documented way to reset state when a prop changes), not
  // in an effect, so the form never shows the old day's time for a frame.
  const [formDay, setFormDay] = useState(selectedDate);
  const [timeTouched, setTimeTouched] = useState(false);
  if (formDay !== selectedDate) {
    setFormDay(selectedDate);
    if (!editingId && !timeTouched) {
      setForm((current) => ({
        ...current,
        time: defaultTimeFor(selectedDate),
      }));
    }
  }

  const readings = useMemo<Reading[]>(() => {
    const rows: Reading[] = [];
    for (const row of data ?? []) {
      const systolic =
        row.systolic_mmhg === null ? NaN : Number(row.systolic_mmhg);
      const diastolic =
        row.diastolic_mmhg === null ? NaN : Number(row.diastolic_mmhg);
      if (!Number.isFinite(systolic) || !Number.isFinite(diastolic)) continue;
      const at = new Date(row.timestamp).getTime();
      rows.push({
        id: row.id,
        at,
        date: instantToDay(at, timezone),
        hour: instantHourMinute(at, timezone).hour,
        systolic,
        diastolic,
        pulse:
          row.pulse_bpm === null || row.pulse_bpm === undefined
            ? null
            : Number(row.pulse_bpm),
        arm: row.arm ?? null,
        bodyPosition: row.body_position ?? null,
        note: row.note ?? null,
        manual: row.source_provider === 'manual',
      });
    }
    return rows.sort((a, b) => a.at - b.at);
  }, [data, timezone]);

  const summary = useMemo(() => summarizeBloodPressure(readings), [readings]);
  const home = useMemo(() => homeBloodPressureAverage(readings), [readings]);
  const latest = readings.length ? readings[readings.length - 1] : null;

  const resetForm = () => {
    draftVersion.current += 1;
    editSession.current += 1;
    setTimeTouched(false);
    setForm(emptyForm(defaultTime()));
    setEditingId(null);
    setEditingDate(null);
    setEditingSynced(false);
    setOriginalForm(null);
  };

  const startEdit = (reading: Reading) => {
    const { hour, minute } = instantHourMinute(reading.at, timezone);
    draftVersion.current += 1;
    editSession.current += 1;
    setEditingId(reading.id);
    setEditingDate(reading.date);
    setEditingSynced(!reading.manual);
    const startForm: FormState = {
      systolic: String(reading.systolic),
      diastolic: String(reading.diastolic),
      pulse: reading.pulse === null ? '' : String(reading.pulse),
      time: `${pad(hour)}:${pad(minute)}`,
      arm:
        reading.arm === 'left' || reading.arm === 'right'
          ? reading.arm
          : 'none',
      bodyPosition: bloodPressureBodyPositionSchema.safeParse(
        reading.bodyPosition
      ).success
        ? (reading.bodyPosition as BloodPressureBodyPosition)
        : 'none',
      note: reading.note ?? '',
    };
    setOriginalForm(startForm);
    setForm(startForm);
  };

  const systolicValue = Number(form.systolic);
  const diastolicValue = Number(form.diastolic);
  const pulseValue = form.pulse.trim() === '' ? null : Number(form.pulse);
  // A reading from a device keeps its values and time (the next sync would
  // write them back); only the context the person adds can change.
  const formDate = editingId && editingDate ? editingDate : selectedDate;
  const formInstant = localDateTimeToUtc(`${formDate}T${form.time}`, timezone);
  // Clearing the time field leaves an incomplete date-time, which is an
  // Invalid Date; it must not reach toISOString().
  const timeValid = form.time !== '' && Number.isFinite(formInstant.getTime());
  const inFuture = timeValid && isBloodPressureInFuture(formInstant);
  const formValid = editingSynced
    ? pulseValue === null || (pulseValue >= 20 && pulseValue <= 300)
    : timeValid &&
      !inFuture &&
      form.systolic.trim() !== '' &&
      form.diastolic.trim() !== '' &&
      systolicValue >= 30 &&
      systolicValue <= 300 &&
      diastolicValue >= 10 &&
      diastolicValue <= 200 &&
      systolicValue > diastolicValue &&
      (pulseValue === null || (pulseValue >= 20 && pulseValue <= 300));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!formValid || isActingOnBehalf) return;
    const submittedVersion = draftVersion.current;
    const submittedSession = editSession.current;
    const context = {
      pulse_bpm: pulseValue,
      arm: form.arm === 'none' ? null : form.arm,
      body_position: form.bodyPosition === 'none' ? null : form.bodyPosition,
      note: form.note.trim() === '' ? null : form.note.trim(),
    };
    try {
      if (editingId && editingSynced) {
        const was = originalForm;
        const changed: Partial<typeof context> = {};
        if (!was || form.pulse.trim() !== was.pulse.trim())
          changed.pulse_bpm = context.pulse_bpm;
        if (!was || form.arm !== was.arm) changed.arm = context.arm;
        if (!was || form.bodyPosition !== was.bodyPosition)
          changed.body_position = context.body_position;
        if (!was || form.note.trim() !== was.note.trim())
          changed.note = context.note;
        // Nothing changed: there is nothing to save.
        if (Object.keys(changed).length > 0) {
          await updateReading.mutateAsync({ id: editingId, body: changed });
          // The saved values are now what the reading holds, so the next
          // comparison in this same edit starts from them (a draft kept after
          // this save, such as a note cleared meanwhile, still counts as a
          // change). Another edit's baseline is left alone.
          if (editSession.current === submittedSession) {
            setOriginalForm((current) =>
              current
                ? {
                    ...current,
                    ...(changed.pulse_bpm !== undefined && {
                      pulse: form.pulse,
                    }),
                    ...(changed.arm !== undefined && { arm: form.arm }),
                    ...(changed.body_position !== undefined && {
                      bodyPosition: form.bodyPosition,
                    }),
                    ...(changed.note !== undefined && { note: form.note }),
                  }
                : current
            );
          }
        }
      } else {
        const values = {
          systolic_mmhg: systolicValue,
          diastolic_mmhg: diastolicValue,
          ...context,
        };
        if (editingId) {
          // Only a changed time moves the reading: the form holds whole
          // minutes, so resending an unchanged time would drop the seconds a
          // reading was logged with and could collide with another reading.
          const timeChanged = !originalForm || form.time !== originalForm.time;
          await updateReading.mutateAsync({
            id: editingId,
            body: timeChanged
              ? { ...values, timestamp: formInstant.toISOString() }
              : values,
          });
          if (editSession.current === submittedSession) {
            setOriginalForm(form);
          }
        } else {
          await createReading.mutateAsync({
            ...values,
            timestamp: formInstant.toISOString(),
          });
        }
      }
    } catch {
      // The mutation reports the failure; the draft stays for another try.
      return;
    }
    // Reset only if the draft is still the one that was saved: a reading picked
    // for editing, or a field changed, while the save ran is the person's new
    // draft and is kept.
    if (draftVersion.current === submittedVersion) resetForm();
  };

  const chartData = readings.map((r) => ({
    at: r.at,
    systolic: r.systolic,
    diastolic: r.diastolic,
  }));

  const readingText = (r: { systolic: number; diastolic: number }) =>
    `${r.systolic}/${r.diastolic}`;

  const categoryBadge = (r: { systolic: number; diastolic: number }) => {
    const category = classifyBloodPressure(r);
    return (
      <Badge
        variant="secondary"
        className={BLOOD_PRESSURE_CATEGORY_CLASSES[category]}
      >
        {bloodPressureCategoryLabel(t, category)}
      </Badge>
    );
  };

  const averageCard = (
    label: string,
    average: { systolic: number; diastolic: number; count: number } | null
  ) => (
    <div className="rounded-lg border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      {average ? (
        <>
          <div className="text-xl font-semibold">{readingText(average)}</div>
          <div className="text-xs text-muted-foreground">
            {t('bloodPressure.readingCount', '{{count}} readings', {
              count: average.count,
            })}
          </div>
        </>
      ) : (
        <div className="text-xl font-semibold text-muted-foreground">–</div>
      )}
    </div>
  );

  const positionLabel = (value: string) =>
    t(`bloodPressure.positions.${value}`, value);
  const armLabel = (value: string) => t(`bloodPressure.arms.${value}`, value);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            {editingId
              ? t('bloodPressure.editTitle', 'Edit reading')
              : t('bloodPressure.addTitle', 'Log a reading')}
          </CardTitle>
          <CardDescription>
            {t(
              'bloodPressure.addDescription',
              'Logged on the selected day. mmHg.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isActingOnBehalf ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'bloodPressure.actingOnBehalf',
                'Readings can only be logged on your own account.'
              )}
            </p>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="grid grid-cols-2 gap-3 md:grid-cols-4"
            >
              <div className="space-y-1">
                <Label htmlFor="bp-systolic">
                  {t('bloodPressure.systolic', 'Systolic')}
                </Label>
                <Input
                  id="bp-systolic"
                  inputMode="numeric"
                  disabled={editingSynced}
                  value={form.systolic}
                  onChange={(e) => patchForm({ systolic: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bp-diastolic">
                  {t('bloodPressure.diastolic', 'Diastolic')}
                </Label>
                <Input
                  id="bp-diastolic"
                  inputMode="numeric"
                  disabled={editingSynced}
                  value={form.diastolic}
                  onChange={(e) => patchForm({ diastolic: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bp-pulse">
                  {t('bloodPressure.pulse', 'Pulse (bpm)')}
                </Label>
                <Input
                  id="bp-pulse"
                  inputMode="numeric"
                  value={form.pulse}
                  onChange={(e) => patchForm({ pulse: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label id="bp-time-label">
                  {t('bloodPressure.time', 'Time')}
                </Label>
                <TimeInput
                  aria-labelledby="bp-time-label"
                  disabled={editingSynced}
                  value={form.time}
                  onChange={(value) => patchForm({ time: value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="bp-arm">{t('bloodPressure.arm', 'Arm')}</Label>
                <Select
                  value={form.arm}
                  onValueChange={(value) =>
                    patchForm({ arm: value as FormState['arm'] })
                  }
                >
                  <SelectTrigger id="bp-arm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {t('bloodPressure.notSet', 'Not set')}
                    </SelectItem>
                    <SelectItem value="left">{armLabel('left')}</SelectItem>
                    <SelectItem value="right">{armLabel('right')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="bp-position">
                  {t('bloodPressure.position', 'Position')}
                </Label>
                <Select
                  value={form.bodyPosition}
                  onValueChange={(value) =>
                    patchForm({
                      bodyPosition: value as FormState['bodyPosition'],
                    })
                  }
                >
                  <SelectTrigger id="bp-position">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {t('bloodPressure.notSet', 'Not set')}
                    </SelectItem>
                    {bloodPressureBodyPositionSchema.options.map((option) => (
                      <SelectItem key={option} value={option}>
                        {positionLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="bp-note">
                  {t('bloodPressure.note', 'Note')}
                </Label>
                <Textarea
                  id="bp-note"
                  rows={1}
                  maxLength={500}
                  value={form.note}
                  onChange={(e) => patchForm({ note: e.target.value })}
                />
              </div>
              {editingSynced && (
                <p className="col-span-2 text-xs text-muted-foreground md:col-span-4">
                  {t(
                    'bloodPressure.syncedEditNote',
                    'This reading came from a device or health app. Its values and time stay as measured; you can add the arm, position, pulse and a note.'
                  )}
                </p>
              )}
              {!editingSynced && inFuture && (
                <p className="col-span-2 text-xs text-destructive md:col-span-4">
                  {t(
                    'bloodPressure.futureTime',
                    'The time cannot be in the future.'
                  )}
                </p>
              )}
              <div className="col-span-2 flex gap-2 md:col-span-4">
                <Button
                  type="submit"
                  disabled={
                    !formValid ||
                    createReading.isPending ||
                    updateReading.isPending
                  }
                >
                  {editingId
                    ? t('common.saveChanges', 'Save changes')
                    : t('bloodPressure.save', 'Save reading')}
                </Button>
                {editingId && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    {t('common.cancel', 'Cancel')}
                  </Button>
                )}
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>{t('bloodPressure.trendTitle', 'Trend')}</CardTitle>
            <CardDescription>
              {t(
                'bloodPressure.disclaimer',
                'For your information only, not a diagnosis. Talk to a clinician about your readings.'
              )}
            </CardDescription>
          </div>
          <Select
            value={String(days)}
            onValueChange={(value) =>
              setDays(Number(value) as (typeof RANGE_DAYS)[number])
            }
          >
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGE_DAYS.map((option) => (
                <SelectItem key={option} value={String(option)}>
                  {t('bloodPressure.lastDays', 'Last {{count}} days', {
                    count: option,
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="space-y-4">
          {isError ? (
            <div className="flex items-center gap-3 text-sm">
              <span>
                {t(
                  'bloodPressure.loadFailed',
                  'Could not load your blood pressure readings.'
                )}
              </span>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                {t('common.retry', 'Retry')}
              </Button>
            </div>
          ) : isLoading ? (
            <p className="text-sm text-muted-foreground">
              {t('common.loading', 'Loading…')}
            </p>
          ) : readings.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t('bloodPressure.empty', 'No readings in this period yet.')}
            </p>
          ) : (
            <>
              {latest && (
                <div className="flex items-center gap-3">
                  <span className="text-3xl font-semibold">
                    {readingText(latest)}
                  </span>
                  <span className="text-sm text-muted-foreground">mmHg</span>
                  {categoryBadge(latest)}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {averageCard(
                  t('bloodPressure.average', 'Average'),
                  summary.overall
                )}
                {averageCard(
                  t('bloodPressure.morning', 'Morning average'),
                  summary.morning
                )}
                {averageCard(
                  t('bloodPressure.evening', 'Evening average'),
                  summary.evening
                )}
                {averageCard(
                  t('bloodPressure.homeAverage', 'Home average'),
                  home ? home.average : null
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {home
                  ? home.atOrAboveHomeThreshold
                    ? t(
                        'bloodPressure.homeAtOrAbove',
                        'Home average over {{count}} days (first day left out) is at or above 135/85.',
                        { count: home.daysUsed }
                      )
                    : t(
                        'bloodPressure.homeBelow',
                        'Home average over {{count}} days (first day left out) is below 135/85.',
                        { count: home.daysUsed }
                      )
                  : t(
                      'bloodPressure.homeNeedsDays',
                      'The home average needs readings on at least 5 different days.'
                    )}
              </p>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis
                      dataKey="at"
                      type="number"
                      scale="time"
                      domain={['dataMin', 'dataMax']}
                      tickFormatter={(value: number) =>
                        instantToDay(value, timezone).slice(5)
                      }
                    />
                    <YAxis domain={['dataMin - 10', 'dataMax + 10']} />
                    <Tooltip
                      labelFormatter={(value) =>
                        `${instantToDay(Number(value), timezone)} ${formatTime(new Date(Number(value)).toISOString(), { asInstant: true })}`
                      }
                    />
                    <Legend />
                    <ReferenceLine y={130} strokeDasharray="4 4" />
                    <ReferenceLine y={80} strokeDasharray="4 4" />
                    <Line
                      type="monotone"
                      dataKey="systolic"
                      name={t('bloodPressure.systolic', 'Systolic')}
                      stroke="#dc2626"
                      dot
                    />
                    <Line
                      type="monotone"
                      dataKey="diastolic"
                      name={t('bloodPressure.diastolic', 'Diastolic')}
                      stroke="#2563eb"
                      dot
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {readings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{t('bloodPressure.history', 'History')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {[...readings].reverse().map((reading) => (
              <div
                key={reading.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">
                      {readingText(reading)}
                    </span>
                    {categoryBadge(reading)}
                    {reading.pulse !== null && (
                      <span className="text-xs text-muted-foreground">
                        {t('bloodPressure.pulseValue', '{{value}} bpm', {
                          value: reading.pulse,
                        })}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {reading.date}{' '}
                    {formatTime(new Date(reading.at).toISOString(), {
                      asInstant: true,
                    })}
                    {reading.arm ? ` · ${armLabel(reading.arm)}` : ''}
                    {reading.bodyPosition
                      ? ` · ${positionLabel(reading.bodyPosition)}`
                      : ''}
                    {reading.note ? ` · ${reading.note}` : ''}
                  </div>
                </div>
                {!isActingOnBehalf && (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('common.edit', 'Edit')}
                      onClick={() => startEdit(reading)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('common.delete', 'Delete')}
                      onClick={() => setToDelete(reading.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <AlertDialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('bloodPressure.deleteTitle', 'Delete this reading?')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'bloodPressure.deleteDescription',
                'A reading that came from a device can come back on the next sync.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {t('common.cancel', 'Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (toDelete) deleteReading.mutate(toDelete);
                setToDelete(null);
              }}
            >
              {t('common.delete', 'Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
