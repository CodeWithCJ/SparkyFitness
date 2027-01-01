import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  buildSeasonPlan,
  RACE_DISTANCES,
  RACE_LEVELS,
  seasonBlocksInput,
  toggleTrainingDay,
  type CreateSeasonPlanBody,
  type RaceDistance,
  type RaceLevel,
  type SeasonBlock,
  type SeasonPlanResponse,
} from '@workspace/shared';
import WeekdayPicker from '@/components/WeekdayPicker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatDayLabel } from '@/utils/runPrograms';
import SeasonBlocksEditor from './SeasonBlocksEditor';
import { raceDistanceLabel, raceLevelLabel } from './seasonText';

interface SeasonPlanFormProps {
  plan: SeasonPlanResponse;
  /** The run days of the program being followed, to start from. */
  runDays: readonly number[];
  /** Today, YYYY-MM-DD, in the user's timezone. */
  today: string;
  busy: boolean;
  onSave: (body: CreateSeasonPlanBody) => void;
  onCancel: () => void;
}

/** The race and the days to train, with the blocks they lead to. */
const SeasonPlanForm = ({
  plan: { season, defaults, lifting_plan },
  runDays: programDays,
  today,
  busy,
  onSave,
  onCancel,
}: SeasonPlanFormProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const race = season?.blocks.at(-1);
  const [distance, setDistance] = useState<RaceDistance>(
    season?.race_distance ?? defaults.race_distance ?? '10k'
  );
  const [level, setLevel] = useState<RaceLevel>(
    defaults.level ?? season?.level ?? 'some'
  );
  const [raceDay, setRaceDay] = useState(
    season && season.race_date > today
      ? season.race_date
      : (defaults.race_date ?? addDays(today, 7 * 20))
  );
  const [runDays, setRunDays] = useState<number[]>([
    ...(race?.run_days ?? (programDays.length > 1 ? programDays : [0, 2, 4])),
  ]);
  const [liftingDays, setLiftingDays] = useState<number[]>([
    ...(race?.lifting_days ?? lifting_plan?.training_days ?? []),
  ]);
  // The blocks as the person changed them; null while they are the suggested
  // ones. They belong to the answers above, so another answer drops them.
  const [edited, setEdited] = useState<SeasonBlock[] | null>(null);
  const answer =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setEdited(null);
    };
  const preview = raceDay
    ? buildSeasonPlan({ distance, level, raceDay, today, runDays })
    : null;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          race_date: raceDay,
          race_distance: distance,
          level,
          run_days: runDays,
          ...(lifting_plan && { lifting_days: liftingDays }),
          ...(edited && { blocks: seasonBlocksInput(edited) }),
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="season-distance">
            {t('trainingPrograms.season.form.distance', 'Race')}
          </Label>
          <Select
            value={distance}
            onValueChange={(value) =>
              answer(setDistance)(value as RaceDistance)
            }
          >
            <SelectTrigger id="season-distance">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RACE_DISTANCES.map((id) => (
                <SelectItem key={id} value={id}>
                  {raceDistanceLabel(t, id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="season-race-day">
            {t('trainingPrograms.season.form.raceDay', 'Race day')}
          </Label>
          <Input
            id="season-race-day"
            type="date"
            min={today}
            value={raceDay}
            onChange={(e) => answer(setRaceDay)(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="season-level">
            {t('trainingPrograms.season.form.level', 'How much you run now')}
          </Label>
          <Select
            value={level}
            onValueChange={(value) => answer(setLevel)(value as RaceLevel)}
          >
            <SelectTrigger id="season-level">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RACE_LEVELS.map((id) => (
                <SelectItem key={id} value={id}>
                  {raceLevelLabel(t, id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-2">
        <Label>{t('trainingPrograms.season.runDays', 'Run days')}</Label>
        <WeekdayPicker
          label={t('trainingPrograms.season.runDays', 'Run days')}
          days={runDays}
          onToggle={(day) =>
            answer(setRunDays)(toggleTrainingDay(runDays, day))
          }
        />
        <p className="text-xs text-muted-foreground">
          {t(
            'trainingPrograms.season.form.runDaysHint',
            'The weekday of your race is always added, so your long runs land on it.'
          )}
        </p>
      </div>
      {lifting_plan ? (
        <div className="space-y-2">
          <Label>
            {t('trainingPrograms.season.liftingDays', 'Lifting days')}
          </Label>
          <WeekdayPicker
            label={t('trainingPrograms.season.liftingDays', 'Lifting days')}
            days={liftingDays}
            onToggle={(day) =>
              setLiftingDays((days) => toggleTrainingDay(days, day))
            }
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'trainingPrograms.season.form.liftingDaysHint',
              'Set on {{plan}} when a block starts. After saving you can pick other days for each block.',
              { plan: lifting_plan.name }
            )}
          </p>
        </div>
      ) : null}

      <div
        className="space-y-2 rounded-md border p-3"
        aria-live="polite"
        data-testid="season-preview"
      >
        {preview === null ? (
          <p className="text-sm text-muted-foreground">
            {t('trainingPrograms.season.form.noDay', 'Pick your race day.')}
          </p>
        ) : preview.problem === 'tooFewDays' ? (
          <p className="text-sm">
            {t(
              'trainingPrograms.season.form.tooFewDays',
              'Pick at least two days to run.'
            )}
          </p>
        ) : preview.problem === 'tooShort' ? (
          <p className="text-sm">
            {t(
              'trainingPrograms.season.form.tooShort',
              'There is not enough time to get ready: this race takes at least {{weeks}} weeks from where you are. The earliest race day is {{date}}.',
              {
                weeks: preview.minWeeks,
                date: formatDayLabel(preview.earliestRaceDay, locale, 'long'),
              }
            )}
          </p>
        ) : (
          <>
            <SeasonBlocksEditor
              blocks={edited ?? preview.blocks}
              frame={{ distance, level, raceDay, from: today }}
              onChange={setEdited}
            />
            {edited ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEdited(null)}
              >
                {t(
                  'trainingPrograms.season.form.suggested',
                  'Back to the suggested plan'
                )}
              </Button>
            ) : null}
          </>
        )}
      </div>
      {season ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'trainingPrograms.season.form.replaces',
            'Saving replaces your season plan. The program you are following keeps running until you start a block.'
          )}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={busy || !preview || preview.problem !== null}
        >
          {t('trainingPrograms.season.form.save', 'Save season plan')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {t('common.cancel', 'Cancel')}
        </Button>
      </div>
    </form>
  );
};

export default SeasonPlanForm;
