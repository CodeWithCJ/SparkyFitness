import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Medal, Plus, Trophy } from 'lucide-react';
import {
  ageGradeSexFromGender,
  daysBetween,
  formatRaceTime,
  raceAgeGrade,
  raceBests,
  racePaceSecondsPerKm,
  splitRaceLog,
  type Race,
  type RaceRun,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useRaceMutations, useRaces } from '@/hooks/Reports/useRaces';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { RaceDetailDialog } from './RaceDetailDialog';
import { RaceDialog } from './RaceDialog';
import { useRaceFormat } from './useRaceFormat';

interface FormState {
  race: Race | null;
  run?: RaceRun | null;
}

const SHOW_AGE_GRADE_KEY = 'races.showAgeGrade';

/** Your races, coming and past, with bests by distance. */
export const RacesCard = () => {
  const { t } = useTranslation();
  const format = useRaceFormat();
  const { data, isError } = useRaces();
  const { dismissPrompt } = useRaceMutations();
  const [form, setForm] = useState<FormState | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const { activeUserId } = useActiveUser();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);
  const [showAgeGrade, setShowAgeGrade] = useState(
    () => localStorage.getItem(SHOW_AGE_GRADE_KEY) === 'true'
  );

  // A server without the race log has no card to show.
  if (isError || !data) return null;

  const { coming, past } = splitRaceLog(data.races, data.today);
  const bests = raceBests(data.races);
  const bestIds = new Set(bests.map((best) => best.race.id));
  const open = data.races.find((race) => race.id === openId);
  const prompted = data.races.find(
    (race) => race.id === data.result_prompt?.race_id
  );

  // The list has no place to choose a standard, so it needs the profile's sex.
  const sex = ageGradeSexFromGender(profile?.gender);
  const gradeOf = (race: Race) =>
    sex ? raceAgeGrade(race, profile?.date_of_birth, sex) : null;
  const canGrade = data.races.some((race) => gradeOf(race) !== null);
  const toggleAgeGrade = (on: boolean) => {
    localStorage.setItem(SHOW_AGE_GRADE_KEY, String(on));
    setShowAgeGrade(on);
  };

  const row = (race: Race, right: string, sub: string) => (
    <li key={race.id}>
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left hover:bg-muted/50"
        onClick={() => setOpenId(race.id)}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-1 truncate text-sm font-medium">
            {format.name(race)}
            {bestIds.has(race.id) && (
              <Medal
                className="h-4 w-4 shrink-0 text-amber-500"
                aria-label={t('races.best', 'Personal best')}
              />
            )}
          </span>
          <span className="block text-xs text-muted-foreground">{sub}</span>
        </span>
        <span className="shrink-0 text-sm font-semibold">{right}</span>
      </button>
      {race.is_countdown && race.race_date >= data.today && (
        <Button
          asChild
          variant="link"
          size="sm"
          className="h-auto px-3 py-1 underline underline-offset-2"
        >
          <Link to="/exercises/training-programs">
            {t('races.planLink', 'Training plan')}
          </Link>
        </Button>
      )}
    </li>
  );

  const facts = (race: Race) => [
    format.day(race.race_date),
    race.distance_km ? format.distance(race.distance_km) : null,
  ];

  return (
    <Card data-testid="races-card">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="flex items-center text-base">
          <Trophy className="mr-2 h-4 w-4" />
          {t('races.title', 'Races')}
        </CardTitle>
        <Button size="sm" onClick={() => setForm({ race: null })}>
          <Plus className="mr-1 h-4 w-4" />
          {t('races.add', 'Add race')}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {prompted && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
            <span>
              {t('races.prompt.question', {
                name: format.name(prompted),
                defaultValue: 'How did {{name}} go? Add your official time.',
              })}
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                onClick={() =>
                  setForm({ race: prompted, run: data.result_prompt?.run })
                }
              >
                {t('races.prompt.add', 'Add result')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => dismissPrompt.mutate(prompted.id)}
              >
                {t('races.prompt.dismiss', 'Not now')}
              </Button>
            </span>
          </div>
        )}

        {data.races.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t(
              'races.empty',
              'No races yet. Add one that is coming up, or one you have run.'
            )}
          </p>
        )}

        {bests.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {bests.map(({ distance, race }) => (
              <button
                key={distance}
                type="button"
                className="rounded-lg border px-3 py-2 text-left hover:bg-muted/50"
                onClick={() => setOpenId(race.id)}
              >
                <span className="block text-xs text-muted-foreground">
                  {t('races.bestOf', {
                    distance: format.standardName(distance),
                    defaultValue: '{{distance}} best',
                  })}
                </span>
                <span className="block text-lg font-semibold">
                  {formatRaceTime(race.official_seconds ?? 0)}
                </span>
              </button>
            ))}
          </div>
        )}

        {canGrade && (
          <label className="flex items-center justify-end gap-2 text-sm">
            {t('races.ageGrade.showInList', 'Show age grade in the list')}
            <Switch checked={showAgeGrade} onCheckedChange={toggleAgeGrade} />
          </label>
        )}

        {coming.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold">
              {t('races.coming', 'Coming up')}
            </h3>
            <ul className="space-y-2">
              {coming.map((race) => {
                const days = daysBetween(data.today, race.race_date);
                return row(
                  race,
                  days === 0
                    ? t('races.today', 'Today')
                    : t('races.daysLeft', {
                        count: days,
                        defaultValue_one: 'in {{count}} day',
                        defaultValue_other: 'in {{count}} days',
                      }),
                  [
                    ...facts(race),
                    race.goal_seconds
                      ? t('races.goalShort', {
                          time: formatRaceTime(race.goal_seconds),
                          defaultValue: 'goal {{time}}',
                        })
                      : null,
                    race.is_countdown
                      ? t('races.countdown', 'countdown')
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                );
              })}
            </ul>
          </section>
        )}

        {past.map((group) => (
          <section key={group.year} className="space-y-2">
            <h3 className="text-sm font-semibold">{group.year}</h3>
            <ul className="space-y-2">
              {group.races.map((race) => {
                const pace = racePaceSecondsPerKm(race);
                const grade = showAgeGrade ? gradeOf(race) : null;
                return row(
                  race,
                  race.official_seconds
                    ? formatRaceTime(race.official_seconds)
                    : t('races.noTime', 'No time'),
                  [
                    ...facts(race),
                    pace ? format.pace(pace) : null,
                    race.place
                      ? t('races.placeShort', {
                          place: race.place,
                          defaultValue: 'position {{place}}',
                        })
                      : null,
                    grade !== null
                      ? t('races.ageGrade.line', {
                          percent: grade,
                          defaultValue: 'Age grade {{percent}}%',
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                );
              })}
            </ul>
          </section>
        ))}
      </CardContent>

      {form && (
        <RaceDialog
          race={form.race}
          suggestedRun={form.run}
          today={data.today}
          countdownDay={
            data.races.find((race) => race.is_countdown)?.race_date ?? null
          }
          onClose={() => setForm(null)}
        />
      )}
      {open && !form && (
        <RaceDetailDialog
          race={open}
          today={data.today}
          onEdit={() => setForm({ race: open })}
          onClose={() => setOpenId(null)}
        />
      )}
    </Card>
  );
};
