import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  seasonStatus,
  toggleTrainingDay,
  type RunProgramResponse,
  type SeasonBlockResponse,
} from '@workspace/shared';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import WeekdayPicker from '@/components/WeekdayPicker';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { useSeasonPlan } from '@/hooks/Exercises/useSeasonPlan';
import { formatDayLabel, programName } from '@/utils/runPrograms';
import SeasonPlanForm from './SeasonPlanForm';
import { dayList, raceDistanceLabel, racePlanTitles } from './seasonText';

interface SeasonPlanCardProps {
  program: RunProgramResponse | null;
  /** Today, YYYY-MM-DD, in the user's timezone. */
  today: string;
}

/**
 * The season: blocks of training up to a race. Nothing starts by itself; when
 * a block ends the card offers the next one.
 */
const SeasonPlanCard = ({ program, today }: SeasonPlanCardProps) => {
  const { t } = useTranslation();
  const locale = t('i18n.locale', 'en-US');
  const { query, create, remove, update, start, skip } = useSeasonPlan();
  const [planning, setPlanning] = useState(false);
  const [asking, setAsking] = useState<'start' | 'remove' | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    run: number[];
    lifting: number[];
  } | null>(null);
  const plan = query.data;
  if (!plan) return null;
  const { season, lifting_plan } = plan;
  const busy = [create, remove, update, start, skip].some((m) => m.isPending);

  const title = (
    <CardTitle className="text-lg">
      {season
        ? t(
            'trainingPrograms.season.heading',
            'Season plan: {{race}} on {{date}}',
            {
              race: raceDistanceLabel(t, season.race_distance),
              date: formatDayLabel(season.race_date, locale, 'long'),
            }
          )
        : t('trainingPrograms.season.title', 'Season plan')}
    </CardTitle>
  );

  if (planning) {
    return (
      <Card data-testid="season-plan">
        <CardHeader>{title}</CardHeader>
        <CardContent>
          <SeasonPlanForm
            plan={plan}
            runDays={program?.run_days ?? []}
            today={today}
            busy={busy}
            onSave={(body) =>
              create.mutate(body, { onSuccess: () => setPlanning(false) })
            }
            onCancel={() => setPlanning(false)}
          />
        </CardContent>
      </Card>
    );
  }

  if (!season) {
    return (
      <Card data-testid="season-plan">
        <CardHeader>{title}</CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-muted-foreground">
            {t(
              'trainingPrograms.season.intro',
              'Training for a race? Sparky works back from race day and lines up the programs that get you there, one after the other.'
            )}
          </p>
          <Button size="sm" onClick={() => setPlanning(true)}>
            {t('trainingPrograms.season.plan', 'Plan a season')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { current, next, ready, over } = seasonStatus(
    season.blocks,
    program && {
      program_id: program.program_id,
      next_index: program.next_index,
      total: program.workouts?.length ?? 0,
    },
    today
  );
  const blockName = (block: SeasonBlockResponse) =>
    block.program_id
      ? programName(t, block.program_id)
      : t('trainingPrograms.season.titles.plan', '{{label}} race plan', {
          label: raceDistanceLabel(t, season.race_distance),
        });
  const badge = (block: SeasonBlockResponse) => {
    if (block === current && !over) {
      return (
        <Badge>{t('trainingPrograms.season.status.current', 'Now')}</Badge>
      );
    }
    if (block.status === 'started') {
      return (
        <Badge variant="secondary">
          {t('trainingPrograms.season.status.done', 'Done')}
        </Badge>
      );
    }
    if (block.status === 'skipped') {
      return (
        <Badge variant="outline">
          {t('trainingPrograms.season.status.skipped', 'Skipped')}
        </Badge>
      );
    }
    return block === next ? (
      <Badge variant="outline">
        {t('trainingPrograms.season.status.next', 'Next')}
      </Badge>
    ) : null;
  };

  const status = over
    ? t(
        'trainingPrograms.season.over',
        'Race day has passed. Plan a new season when you are ready.'
      )
    : !next
      ? t(
          'trainingPrograms.season.lastBlock',
          'This is the last block. Good luck on race day!'
        )
      : ready
        ? t(
            'trainingPrograms.season.ready',
            'It is time for the next block: {{name}}.',
            { name: blockName(next) }
          )
        : t(
            'trainingPrograms.season.upcoming',
            'The next block is planned for {{date}}. You can start it sooner.',
            { date: formatDayLabel(next.start_date, locale, 'long') }
          );

  return (
    <Card data-testid="season-plan">
      <CardHeader>{title}</CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">{status}</p>
        {start.isSuccess && start.data.lifting === 'failed' ? (
          <p role="alert" className="text-sm text-destructive">
            {t(
              'trainingPrograms.season.liftingFailed',
              'The block has started, but your lifting days could not be changed. Set them in your workout plan.'
            )}
          </p>
        ) : null}
        <ol className="divide-y">
          {season.blocks.map((block) => (
            <li key={block.id} className="space-y-3 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {blockName(block)}
                    {badge(block)}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'trainingPrograms.season.dates',
                      '{{start}} to {{end}}',
                      {
                        start: formatDayLabel(block.start_date, locale),
                        end: formatDayLabel(block.end_date, locale),
                      }
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('trainingPrograms.season.running', 'Running: {{days}}', {
                      days: dayList(block.run_days, locale),
                    })}
                    {block.lifting_days.length > 0
                      ? ` · ${t(
                          'trainingPrograms.season.lifting',
                          'Lifting: {{days}}',
                          { days: dayList(block.lifting_days, locale) }
                        )}`
                      : null}
                  </p>
                </div>
                {block.status === 'waiting' &&
                !over &&
                editing?.id !== block.id ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={t(
                      'trainingPrograms.season.changeDaysOf',
                      'Change the days of {{name}}',
                      { name: blockName(block) }
                    )}
                    onClick={() =>
                      setEditing({
                        id: block.id,
                        run: block.run_days,
                        lifting: block.lifting_days,
                      })
                    }
                  >
                    {t('trainingPrograms.season.changeDays', 'Change days')}
                  </Button>
                ) : null}
              </div>
              {editing?.id === block.id ? (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label>
                      {t('trainingPrograms.season.runDays', 'Run days')}
                    </Label>
                    <WeekdayPicker
                      label={t('trainingPrograms.season.runDays', 'Run days')}
                      days={editing.run}
                      onToggle={(day) =>
                        setEditing({
                          ...editing,
                          run: toggleTrainingDay(editing.run, day),
                        })
                      }
                    />
                  </div>
                  {lifting_plan ? (
                    <div className="space-y-2">
                      <Label>
                        {t(
                          'trainingPrograms.season.liftingDays',
                          'Lifting days'
                        )}
                      </Label>
                      <WeekdayPicker
                        label={t(
                          'trainingPrograms.season.liftingDays',
                          'Lifting days'
                        )}
                        days={editing.lifting}
                        onToggle={(day) =>
                          setEditing({
                            ...editing,
                            lifting: toggleTrainingDay(editing.lifting, day),
                          })
                        }
                      />
                    </div>
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={busy || editing.run.length < 2}
                      onClick={() =>
                        update.mutate(
                          {
                            id: block.id,
                            run_days: editing.run,
                            ...(lifting_plan && {
                              lifting_days: editing.lifting,
                            }),
                          },
                          { onSuccess: () => setEditing(null) }
                        )
                      }
                    >
                      {t('common.save', 'Save')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setEditing(null)}
                    >
                      {t('common.cancel', 'Cancel')}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {next ? (
            <Button
              size="sm"
              variant={ready ? 'default' : 'outline'}
              disabled={busy}
              onClick={() => setAsking('start')}
            >
              {t('trainingPrograms.season.start', 'Start {{name}}', {
                name: blockName(next),
              })}
            </Button>
          ) : null}
          {next && next.kind !== 'race' ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => skip.mutate(next.id)}
            >
              {t('trainingPrograms.season.skip', 'Skip this block')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setPlanning(true)}
          >
            {t('trainingPrograms.season.planAgain', 'Plan again')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setAsking('remove')}
          >
            {t('trainingPrograms.season.remove', 'Remove')}
          </Button>
        </div>
      </CardContent>
      <ConfirmationDialog
        open={asking === 'start' && next !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={t('trainingPrograms.season.startTitle', 'Start {{name}}?', {
          name: next ? blockName(next) : '',
        })}
        description={
          program
            ? t(
                'trainingPrograms.season.startReplaces',
                'It starts today and takes the place of the program you are following. Your place in that one is not kept.'
              )
            : t(
                'trainingPrograms.season.startMessage',
                'It starts today and becomes the program you follow.'
              )
        }
        confirmLabel={t('trainingPrograms.season.startConfirm', 'Start')}
        onConfirm={() => {
          if (next) {
            start.mutate({
              id: next.id,
              titles: racePlanTitles(t, season.race_distance),
            });
          }
          setAsking(null);
        }}
      />
      <ConfirmationDialog
        open={asking === 'remove'}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={t(
          'trainingPrograms.season.removeTitle',
          'Remove your season plan?'
        )}
        description={t(
          'trainingPrograms.season.removeMessage',
          'The blocks still to come are gone. The program you are following keeps running.'
        )}
        confirmLabel={t('trainingPrograms.season.remove', 'Remove')}
        onConfirm={() => {
          remove.mutate();
          setAsking(null);
        }}
      />
    </Card>
  );
};

export default SeasonPlanCard;
