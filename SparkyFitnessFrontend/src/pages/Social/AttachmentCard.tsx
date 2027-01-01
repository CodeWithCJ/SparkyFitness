import { useTranslation } from 'react-i18next';
import {
  achievementRankForLevel,
  type SocialAttachmentSnapshot,
} from '@workspace/shared';
import { Dumbbell, Flame, Trophy, Utensils, CalendarDays } from 'lucide-react';
import { usePreferences } from '@/contexts/PreferencesContext';
import { BadgeArt } from '@/pages/Achievements/BadgeArt';
import { earnedTitle, rankName } from '@/pages/Achievements/achievementCopy';
import { RouteMap } from './RouteMap';

type Of<K extends SocialAttachmentSnapshot['kind']> = Extract<
  SocialAttachmentSnapshot,
  { kind: K }
>;

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0">
    <div className="truncate text-xl font-semibold tabular-nums tracking-tight">
      {value}
    </div>
    <div className="text-xs text-muted-foreground">{label}</div>
  </div>
);

const Header = ({
  icon: Icon,
  title,
  detail,
}: {
  icon: typeof Dumbbell;
  title: string;
  detail?: string | null;
}) => (
  <div className="flex items-center gap-2">
    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
    <span className="truncate font-medium">{title}</span>
    {detail && (
      <span className="truncate text-sm text-muted-foreground">{detail}</span>
    )}
  </div>
);

const useFormat = () => {
  const {
    weightUnit,
    distanceUnit,
    energyUnit,
    convertWeight,
    convertDistance,
    convertEnergy,
  } = usePreferences();
  return {
    weight: (kg: number) =>
      `${Math.round(convertWeight(kg, 'kg', weightUnit) * 10) / 10} ${weightUnit}`,
    distance: (km: number) =>
      `${convertDistance(km, 'km', distanceUnit).toFixed(2)} ${distanceUnit === 'miles' ? 'mi' : 'km'}`,
    pace: (km: number, minutes: number) => {
      const units = convertDistance(km, 'km', distanceUnit);
      const perUnit = minutes / units;
      const whole = Math.floor(perUnit);
      const seconds = Math.round((perUnit - whole) * 60);
      return `${seconds === 60 ? whole + 1 : whole}:${String(seconds % 60).padStart(2, '0')} /${distanceUnit === 'miles' ? 'mi' : 'km'}`;
    },
    energy: (kcal: number) =>
      `${Math.round(convertEnergy(kcal, 'kcal', energyUnit))} ${energyUnit}`,
  };
};

const useDuration = () => {
  const { t } = useTranslation();
  return (minutes: number) =>
    minutes >= 60
      ? t('social.card.hoursMinutes', {
          defaultValue: '{{hours}} h {{minutes}} min',
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
        })
      : t('social.card.minutes', {
          defaultValue: '{{minutes}} min',
          minutes,
        });
};

const Macros = ({
  nutrition,
}: {
  nutrition: {
    calories?: number;
    protein?: number;
    carbs?: number;
    fat?: number;
  };
}) => {
  const { t } = useTranslation();
  const format = useFormat();
  const macros = [
    ['protein', t('social.card.protein', 'Protein'), 'bg-sky-500', 4],
    ['carbs', t('social.card.carbs', 'Carbs'), 'bg-amber-500', 4],
    ['fat', t('social.card.fat', 'Fat'), 'bg-rose-500', 9],
  ] as const;
  const energy = macros.reduce(
    (sum, [key, , , factor]) => sum + (nutrition[key] ?? 0) * factor,
    0
  );
  return (
    <div className="space-y-2">
      {nutrition.calories !== undefined && (
        <div className="text-2xl font-semibold tabular-nums tracking-tight">
          {format.energy(nutrition.calories)}
        </div>
      )}
      {energy > 0 && (
        <>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
            {macros.map(([key, , color, factor]) => (
              <div
                key={key}
                className={color}
                style={{
                  width: `${(((nutrition[key] ?? 0) * factor) / energy) * 100}%`,
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {macros.map(([key, label, color]) => (
              <span key={key} className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${color}`} />
                <span className="text-muted-foreground">{label}</span>
                <span className="font-medium tabular-nums">
                  {Math.round(nutrition[key] ?? 0)} g
                </span>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

const Workout = ({ card }: { card: Of<'workout'> }) => {
  const { t } = useTranslation();
  const format = useFormat();
  const duration = useDuration();
  const distance = card.distance_km;
  return (
    <div className="space-y-3">
      <Header icon={Dumbbell} title={card.name} />
      <div className="grid grid-cols-3 gap-3">
        {distance ? (
          <>
            <Stat
              label={t('social.card.distance', 'Distance')}
              value={format.distance(distance)}
            />
            <Stat
              label={t('social.card.time', 'Time')}
              value={duration(card.duration_minutes)}
            />
            {card.duration_minutes > 0 && (
              <Stat
                label={t('social.card.pace', 'Pace')}
                value={format.pace(distance, card.duration_minutes)}
              />
            )}
          </>
        ) : (
          <>
            <Stat
              label={t('social.card.time', 'Time')}
              value={duration(card.duration_minutes)}
            />
            {card.volume_kg ? (
              <Stat
                label={t('social.card.volume', 'Volume')}
                value={format.weight(card.volume_kg)}
              />
            ) : null}
            {card.exercises && (
              <Stat
                label={t('social.card.exercises', 'Exercises')}
                value={String(card.exercises.length)}
              />
            )}
          </>
        )}
      </div>
      {card.route && <RouteMap route={card.route} />}
      {card.exercises && !distance && (
        <ul className="divide-y text-sm">
          {card.exercises.slice(0, 6).map((exercise, index) => (
            <li
              key={`${exercise.name}-${index}`}
              className="flex items-center justify-between gap-3 py-1.5"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{exercise.name}</span>
                {exercise.is_record && (
                  <Trophy
                    className="h-3.5 w-3.5 shrink-0 text-amber-500"
                    aria-label={t('social.card.record', 'Personal record')}
                  />
                )}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {exercise.set_count > 0 && `${exercise.set_count} × `}
                {[
                  exercise.top_reps ? `${exercise.top_reps}` : null,
                  exercise.top_weight_kg
                    ? format.weight(exercise.top_weight_kg)
                    : null,
                ]
                  .filter(Boolean)
                  .join(' @ ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        {card.record_count > 0 && (
          <span className="flex items-center gap-1.5">
            <Trophy className="h-4 w-4 text-amber-500" />
            {t('social.card.records', {
              count: card.record_count,
              defaultValue_one: '{{count}} personal record',
              defaultValue_other: '{{count}} personal records',
            })}
          </span>
        )}
        {card.calories !== undefined && (
          <span className="flex items-center gap-1.5">
            <Flame className="h-4 w-4" />
            {format.energy(card.calories)}
          </span>
        )}
        {card.avg_heart_rate ? (
          <span>
            {t('social.card.heartRate', 'Avg heart rate {{bpm}} bpm', {
              bpm: card.avg_heart_rate,
            })}
          </span>
        ) : null}
      </div>
      {card.notes && (
        <p className="whitespace-pre-wrap text-sm">{card.notes}</p>
      )}
    </div>
  );
};

/** Named here from its ids, so the reader sees it in their own language. */
const Award = ({ card }: { card: Of<'award'> }) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const level = t('achievements.level', 'Level {{level}}', {
    level: card.level,
  });
  const badge = card.badge
    ? { badge: card.badge, tier: card.tier, event: card.event }
    : null;
  return (
    <div className="flex items-center gap-4">
      {badge ? (
        <BadgeArt {...badge} />
      ) : (
        <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full border-4 border-primary text-2xl font-bold tabular-nums">
          {card.level}
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-lg font-semibold">
          {badge ? earnedTitle(t, badge) : level}
        </p>
        <p className="text-sm text-muted-foreground">
          {[
            badge ? level : rankName(t, achievementRankForLevel(card.level)),
            formatDate(card.date),
          ].join(' · ')}
        </p>
      </div>
    </div>
  );
};

export const AttachmentCard = ({
  snapshot,
}: {
  snapshot: SocialAttachmentSnapshot;
}) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const format = useFormat();
  const duration = useDuration();
  return (
    <div className="rounded-xl border bg-muted/30 p-4">
      {snapshot.kind === 'workout' && <Workout card={snapshot} />}
      {snapshot.kind === 'food' && (
        <div className="space-y-3">
          <Header
            icon={Utensils}
            title={snapshot.name}
            detail={[
              snapshot.brand,
              `${snapshot.quantity} ${snapshot.unit ?? ''}`.trim(),
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          {snapshot.nutrition && <Macros nutrition={snapshot.nutrition} />}
        </div>
      )}
      {snapshot.kind === 'meal' && (
        <div className="space-y-3">
          <Header icon={Utensils} title={snapshot.name} />
          {snapshot.nutrition && <Macros nutrition={snapshot.nutrition} />}
          {snapshot.items && (
            <ul className="divide-y text-sm">
              {snapshot.items.slice(0, 8).map((item, index) => (
                <li
                  key={`${item.name}-${index}`}
                  className="flex justify-between gap-3 py-1.5"
                >
                  <span className="truncate">{item.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {Math.round(item.quantity * 10) / 10} {item.unit}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {snapshot.kind === 'award' && <Award card={snapshot} />}
      {snapshot.kind === 'day' && (
        <div className="space-y-3">
          <Header icon={CalendarDays} title={formatDate(snapshot.date)} />
          {snapshot.nutrition && <Macros nutrition={snapshot.nutrition} />}
          <div className="grid grid-cols-3 gap-3">
            {snapshot.exercise_minutes !== undefined && (
              <Stat
                label={t('social.card.exercise', 'Exercise')}
                value={duration(snapshot.exercise_minutes)}
              />
            )}
            {snapshot.body_weight_kg ? (
              <Stat
                label={t('social.card.bodyWeight', 'Body weight')}
                value={format.weight(snapshot.body_weight_kg)}
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
