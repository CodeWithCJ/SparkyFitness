import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  RACE_BEST_DISTANCES,
  RACE_DISTANCE_METERS,
  raceStandardOf,
  type CreateRaceBody,
  type Race,
  type RaceRun,
  type RaceSurface,
} from '@workspace/shared';
import { DurationInput } from '@/components/DurationInput';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRaceMutations, useRaceRuns } from '@/hooks/Reports/useRaces';
import { useRaceFormat } from './useRaceFormat';

const SELECT_CLASS =
  'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

const positiveWhole = (text: string): number | null => {
  const value = Number(text);
  return text.trim() && Number.isInteger(value) && value > 0 ? value : null;
};

interface RaceDialogProps {
  /** The race being changed; null adds one. */
  race: Race | null;
  today: string;
  /** The day of the race the countdown is on, if any. */
  countdownDay: string | null;
  /** A run offered for this race, already chosen in the form. */
  suggestedRun?: RaceRun | null;
  onClose: () => void;
}

export const RaceDialog = ({
  countdownDay,
  race,
  today,
  suggestedRun,
  onClose,
}: RaceDialogProps) => {
  const { t } = useTranslation();
  const format = useRaceFormat();
  const { create, update } = useRaceMutations();

  const [name, setName] = useState(race?.name ?? '');
  const [date, setDate] = useState(race?.race_date ?? today);
  const [choice, setChoice] = useState<string>(() => {
    if (!race?.distance_km) return race ? '' : '10k';
    return raceStandardOf(race.distance_km) ?? 'other';
  });
  const [custom, setCustom] = useState(
    race?.distance_km
      ? String(Math.round((race.distance_km / format.perUnit) * 1000) / 1000)
      : ''
  );
  const [surface, setSurface] = useState<RaceSurface>(race?.surface ?? 'road');
  const [goal, setGoal] = useState(race?.goal_seconds ?? null);
  const [official, setOfficial] = useState(race?.official_seconds ?? null);
  const [place, setPlace] = useState(race?.place?.toString() ?? '');
  const [field, setField] = useState(race?.field_size?.toString() ?? '');
  const [category, setCategory] = useState(race?.category ?? '');
  const [notes, setNotes] = useState(race?.notes ?? '');
  const [runId, setRunId] = useState(
    race?.exercise_entry_id ?? suggestedRun?.id ?? ''
  );
  const [countdown, setCountdown] = useState<boolean | null>(
    race ? race.is_countdown : null
  );
  // The server counts a new race down when no race is ahead.
  const defaultCountdown =
    !race && (countdownDay === null || countdownDay < today);

  const run = date <= today;
  const { data: runs } = useRaceRuns(run ? date : '');

  const distanceKm = (): number | null => {
    if (choice === '') return null;
    // A standard race left as it is keeps the official distance already saved.
    if (race?.distance_km && raceStandardOf(race.distance_km) === choice) {
      return race.distance_km;
    }
    const standard = RACE_BEST_DISTANCES.find((key) => key === choice);
    if (standard) return RACE_DISTANCE_METERS[standard] / 1000;
    const value = Number(custom.replace(',', '.'));
    return value > 0 ? Math.round(value * format.perUnit * 1000) / 1000 : null;
  };

  const save = async () => {
    const body: CreateRaceBody = {
      name: name.trim() || null,
      race_date: date,
      distance_km: distanceKm(),
      surface,
      goal_seconds: goal ? Math.round(goal) : null,
      official_seconds: run && official ? Math.round(official) : null,
      place: run ? positiveWhole(place) : null,
      field_size: run ? positiveWhole(field) : null,
      category: category.trim() || null,
      notes: notes.trim() || null,
      exercise_entry_id: run && runId ? runId : null,
      ...(date >= today && countdown !== null && { countdown }),
    };
    try {
      if (race) await update.mutateAsync({ id: race.id, body });
      else await create.mutateAsync(body);
      onClose();
    } catch {
      // The request already showed what went wrong; keep the form open.
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {race
              ? t('races.editTitle', 'Edit race')
              : t('races.addTitle', 'Add a race')}
          </DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="race-name">{t('races.field.name', 'Name')}</Label>
            <Input
              id="race-name"
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('races.field.namePlaceholder', 'City 10K')}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="race-date">
              {t('races.field.date', 'Race day')}
            </Label>
            <Input
              id="race-date"
              type="date"
              value={date}
              onChange={(event) => {
                const day = event.target.value;
                setDate(day);
                // Back on the race's own day, the run it was linked to returns.
                setRunId(
                  (race && day === race.race_date && race.exercise_entry_id) ||
                    ''
                );
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="race-surface">
              {t('races.field.surface', 'Surface')}
            </Label>
            <select
              id="race-surface"
              className={SELECT_CLASS}
              value={surface}
              onChange={(event) =>
                setSurface(event.target.value as RaceSurface)
              }
            >
              <option value="road">{t('races.surface.road', 'Road')}</option>
              <option value="trail">{t('races.surface.trail', 'Trail')}</option>
              <option value="track">{t('races.surface.track', 'Track')}</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="race-distance">
              {t('races.field.distance', 'Distance')}
            </Label>
            <select
              id="race-distance"
              className={SELECT_CLASS}
              value={choice}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">{t('races.distance.none', 'Not set')}</option>
              {RACE_BEST_DISTANCES.map((key) => (
                <option key={key} value={key}>
                  {format.standardName(key)}
                </option>
              ))}
              <option value="other">
                {t('races.distance.other', 'Other distance')}
              </option>
            </select>
          </div>
          {choice === 'other' && (
            <div className="space-y-1">
              <Label htmlFor="race-custom">
                {t('races.field.customDistance', {
                  unit: format.unit,
                  defaultValue: 'Official distance ({{unit}})',
                })}
              </Label>
              <Input
                id="race-custom"
                inputMode="decimal"
                value={custom}
                onChange={(event) => setCustom(event.target.value)}
              />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="race-goal">
              {t('races.field.goal', 'Goal time')}
            </Label>
            <DurationInput
              id="race-goal"
              placeholder="h:mm:ss"
              seconds={goal}
              onSecondsChange={setGoal}
            />
          </div>
          {run && (
            <>
              <div className="space-y-1">
                <Label htmlFor="race-official">
                  {t('races.field.official', 'Official time')}
                </Label>
                <DurationInput
                  id="race-official"
                  placeholder="h:mm:ss"
                  seconds={official}
                  onSecondsChange={setOfficial}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="race-place">
                  {t('races.field.place', 'Finishing position')}
                </Label>
                <Input
                  id="race-place"
                  inputMode="numeric"
                  value={place}
                  onChange={(event) => setPlace(event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="race-field">
                  {t('races.field.fieldSize', 'Finishers')}
                </Label>
                <Input
                  id="race-field"
                  inputMode="numeric"
                  value={field}
                  onChange={(event) => setField(event.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="race-run">
                  {t('races.field.run', 'Run from your diary')}
                </Label>
                <select
                  id="race-run"
                  className={SELECT_CLASS}
                  value={runId}
                  onChange={(event) => setRunId(event.target.value)}
                >
                  <option value="">{t('races.run.none', 'No run')}</option>
                  {runs?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.distance_km
                        ? ` · ${Math.round((item.distance_km / format.perUnit) * 100) / 100} ${format.unit}`
                        : ''}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          <div className="space-y-1">
            <Label htmlFor="race-category">
              {t('races.field.category', 'Category')}
            </Label>
            <Input
              id="race-category"
              maxLength={50}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder={t('races.field.categoryPlaceholder', 'M40')}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="race-notes">
              {t('races.field.notes', 'Notes')}
            </Label>
            <Textarea
              id="race-notes"
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {date >= today && (
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Checkbox
                checked={countdown ?? defaultCountdown}
                onCheckedChange={(value) => setCountdown(value === true)}
              />
              {t('races.field.countdown', 'Count down to this race')}
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={() => void save()}
            disabled={!date || create.isPending || update.isPending}
          >
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
