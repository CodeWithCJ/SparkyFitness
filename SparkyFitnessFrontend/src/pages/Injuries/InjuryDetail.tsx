import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  PAIN_MAX,
  PAIN_MIN,
  isInjuryOpen,
  type InjuryDetail as InjuryDetailData,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useToday } from '@/hooks/useToday';
import {
  useDeleteInjury,
  useDeleteInjuryCheckin,
  useInjury,
  useUpdateInjury,
} from '@/hooks/Injuries/useInjuries';
import InjuryDialog from './InjuryDialog';
import { injuryName, momentLabel } from './labels';
import PainCheckin from './PainCheckin';
import SafetyNote from './SafetyNote';

const shortDay = (day: string) => day.slice(5);

const Chart = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactElement;
}) => (
  <div>
    <p className="text-sm font-medium">{title}</p>
    <div className="h-32">
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  </div>
);

const InjuryBody = ({ injury }: { injury: InjuryDetailData }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { timezone, distanceUnit, convertDistance } = usePreferences();
  const update = useUpdateInjury();
  const remove = useDeleteInjury();
  const removeCheckin = useDeleteInjuryCheckin();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const today = useToday(timezone);
  const open = isInjuryOpen(injury);

  const points = injury.checkins.map((c) => ({
    day: shortDay(c.entry_date),
    pain: c.pain,
  }));
  const weeks = injury.weeks.map((week) => ({
    day: shortDay(week.week_start),
    distance:
      Math.round(convertDistance(week.run_km, 'km', distanceUnit) * 10) / 10,
    sets: week.lifting_sets,
  }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{injuryName(t, injury)}</h1>
          <p className="text-sm text-muted-foreground">
            {injury.recovered_on
              ? t('injuries.range', '{{from}} to {{to}}', {
                  from: injury.started_on,
                  to: injury.recovered_on,
                })
              : t('injuries.since', 'Since {{date}}', {
                  date: injury.started_on,
                })}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant={open ? 'default' : 'outline'}
            disabled={update.isPending}
            onClick={() =>
              update.mutate({
                id: injury.id,
                body: {
                  recovered_on: open
                    ? today < injury.started_on
                      ? injury.started_on
                      : today
                    : null,
                },
              })
            }
          >
            {open
              ? t('injuries.markRecovered', 'Mark as recovered')
              : t('injuries.reopen', 'Reopen')}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('injuries.edit', 'Edit injury')}
            onClick={() => setEditing(true)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('injuries.delete', 'Delete injury')}
            onClick={() => setDeleting(true)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {injury.advice && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('injuries.adviceTitle', 'Advice you were given')}
            </CardTitle>
          </CardHeader>
          <CardContent className="whitespace-pre-wrap">
            {injury.advice}
          </CardContent>
        </Card>
      )}
      {(injury.feeling || injury.note) && (
        <Card>
          <CardContent className="space-y-1 pt-6 whitespace-pre-wrap">
            {injury.feeling && <p>{injury.feeling}</p>}
            {injury.note && (
              <p className="text-muted-foreground">{injury.note}</p>
            )}
          </CardContent>
        </Card>
      )}

      {open && (
        <Card>
          <CardContent className="pt-6">
            <PainCheckin injury={injury} date={today} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {t('injuries.overTime', 'Pain and training')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {points.length === 0 ? (
            <p className="text-muted-foreground">
              {t('injuries.noRatings', 'No ratings yet.')}
            </p>
          ) : (
            <Chart title={t('injuries.painChart', 'Pain, 0 to 10')}>
              <LineChart data={points}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="day" fontSize={11} />
                <YAxis
                  domain={[PAIN_MIN, PAIN_MAX]}
                  ticks={[0, 2, 4, 6, 8, 10]}
                  width={32}
                  fontSize={11}
                />
                <Tooltip />
                <Line
                  dataKey="pain"
                  name={t('injuries.pain', 'Pain')}
                  stroke="#f97316"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </LineChart>
            </Chart>
          )}
          <Chart
            title={t('injuries.runChart', 'Running per week ({{unit}})', {
              unit: distanceUnit,
            })}
          >
            <BarChart data={weeks}>
              <XAxis dataKey="day" fontSize={11} />
              <YAxis width={32} fontSize={11} />
              <Tooltip />
              <Bar
                dataKey="distance"
                name={distanceUnit}
                fill="#3b82f6"
                isAnimationActive={false}
              />
            </BarChart>
          </Chart>
          <Chart title={t('injuries.liftChart', 'Lifting sets per week')}>
            <BarChart data={weeks}>
              <XAxis dataKey="day" fontSize={11} />
              <YAxis width={32} fontSize={11} allowDecimals={false} />
              <Tooltip />
              <Bar
                dataKey="sets"
                name={t('injuries.sets', 'Sets')}
                fill="#8b5cf6"
                isAnimationActive={false}
              />
            </BarChart>
          </Chart>
          <p className="text-xs text-muted-foreground">
            {t(
              'injuries.togetherNote',
              'Shown side by side. A change in pain and training in the same week happened together; that does not show one caused the other.'
            )}
          </p>
        </CardContent>
      </Card>

      {injury.checkins.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('injuries.ratings', 'Ratings')}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y">
              {[...injury.checkins].reverse().map((checkin) => (
                <li
                  key={checkin.id}
                  className="flex items-center justify-between gap-2 px-6 py-2"
                >
                  <span>
                    {checkin.entry_date} · {momentLabel(t, checkin.moment)}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="font-medium">
                      {t('injuries.outOfTen', '{{pain}} of 10', {
                        pain: checkin.pain,
                      })}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('injuries.deleteRating', 'Delete rating')}
                      onClick={() =>
                        removeCheckin.mutate({
                          injuryId: injury.id,
                          checkinId: checkin.id,
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <SafetyNote />

      {editing && (
        <InjuryDialog injury={injury} onClose={() => setEditing(false)} />
      )}
      <ConfirmationDialog
        open={deleting}
        onOpenChange={setDeleting}
        onConfirm={() =>
          remove.mutate(injury.id, { onSuccess: () => navigate('/injuries') })
        }
        title={t('injuries.delete', 'Delete injury')}
        description={t(
          'injuries.deleteConfirm',
          'This removes the injury and all its ratings.'
        )}
      />
    </>
  );
};

const InjuryLoader = ({ id }: { id: string }) => {
  const { t } = useTranslation();
  const injury = useInjury(id);
  if (injury.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!injury.data) {
    return (
      <p role="alert" className="text-destructive">
        {t('injuries.loadFailed', 'Could not load your injuries.')}
      </p>
    );
  }
  return <InjuryBody injury={injury.data} />;
};

const InjuryDetail = () => {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { isActingOnBehalf } = useActiveUser();
  return (
    <div className="container mx-auto max-w-3xl space-y-4 p-4">
      <Link to="/injuries" className="inline-flex items-center text-sm">
        <ArrowLeft className="mr-1 h-4 w-4" />
        {t('injuries.title', 'Injuries')}
      </Link>
      {isActingOnBehalf ? (
        <p className="text-muted-foreground">
          {t(
            'injuries.ownerOnly',
            'Injuries are private to the person who logged them.'
          )}
        </p>
      ) : (
        <InjuryLoader id={id} />
      )}
    </div>
  );
};

export default InjuryDetail;
