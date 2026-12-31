import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MuscleBodyFigure } from '@/components/ExerciseCharts/MuscleBodyFigure';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { localizeMuscle } from '@/utils/exerciseTaxonomy';
import {
  daysBetween,
  defaultBodyFigure,
  isCanonicalMuscle,
  isDayString,
  muscleRecoveryList,
  todayInZone,
  type CanonicalMuscle,
  type MuscleRecoveryCorrections,
  type MuscleRecoveryLabel,
  type MuscleRecoveryResponse,
} from '@workspace/shared';

interface MuscleGroupRecoveryTrackerProps {
  recoveryData: {
    [muscleGroup: string]: string; // Maps muscle group to last workout YYYY-MM-DD
  } | null;
  /** Today's labels; without them the card lists the last trained days only. */
  recovery?: MuscleRecoveryResponse;
  /** The labels set by hand for today; already part of `recovery`. */
  corrections?: MuscleRecoveryCorrections;
  /** Missing while acting for someone else: the labels are then read-only. */
  onCorrect?: (
    muscle: CanonicalMuscle,
    label: MuscleRecoveryLabel | null
  ) => void;
}

const LABEL_DOT: Record<MuscleRecoveryLabel, string> = {
  fresh: 'bg-[#22c55e]',
  recovering: 'bg-[#eab308]',
  tired: 'bg-[#e11d48]',
};

const LABELS: readonly MuscleRecoveryLabel[] = ['fresh', 'recovering', 'tired'];

function labelText(t: TFunction, label: MuscleRecoveryLabel | null): string {
  switch (label) {
    case 'fresh':
      return t('muscleGroupRecovery.fresh', 'Fresh');
    case 'recovering':
      return t('muscleGroupRecovery.recovering', 'Recovering');
    case 'tired':
      return t('muscleGroupRecovery.tired', 'Tired');
    default:
      return t('muscleGroupRecovery.unknown', 'Unknown');
  }
}

/** A stored name that is no known muscle can be a coarse group such as "Legs". */
function muscleText(t: TFunction, muscle: string): string {
  return isCanonicalMuscle(muscle)
    ? localizeMuscle(t, muscle)
    : t(`muscleGroups.${muscle.toLowerCase()}`, muscle);
}

function lastTrainedText(t: TFunction, date: string, today: string): string {
  if (!isDayString(date) || !isDayString(today)) return date;
  const days = daysBetween(date, today);
  if (days <= 0) return t('muscleGroupRecovery.today', 'Today');
  if (days === 1) return t('muscleGroupRecovery.yesterday', 'Yesterday');
  return t('muscleGroupRecovery.daysAgo', `${days} days ago`, { count: days });
}

const RecoveryDot = ({ label }: { label: MuscleRecoveryLabel | null }) => (
  <span
    aria-hidden="true"
    className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${
      label ? LABEL_DOT[label] : 'bg-muted-foreground/40'
    }`}
  />
);

type RecoveryLabelControl = Pick<
  MuscleGroupRecoveryTrackerProps,
  'corrections' | 'onCorrect'
>;

/** A muscle's label; the person can set their own for today. */
const RecoveryLabel = ({
  muscle,
  label,
  corrections = {},
  onCorrect,
}: RecoveryLabelControl & {
  muscle: string;
  label: MuscleRecoveryLabel | null;
}) => {
  const { t } = useTranslation();
  const content = (
    <>
      <RecoveryDot label={label} />
      {labelText(t, label)}
    </>
  );
  if (!onCorrect || !isCanonicalMuscle(muscle)) {
    return (
      <span className="flex items-center gap-1.5 text-foreground">
        {content}
      </span>
    );
  }
  const corrected = corrections[muscle] !== undefined;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-1.5 rounded text-foreground underline decoration-dotted underline-offset-4"
          aria-label={t(
            'muscleGroupRecovery.changeLabel',
            '{{muscle}}: {{label}}. Change for today',
            { muscle: localizeMuscle(t, muscle), label: labelText(t, label) }
          )}
        >
          {content}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>
            {t(
              'muscleGroupRecovery.correctTitle',
              '{{muscle}}: how rested today?',
              { muscle: localizeMuscle(t, muscle) }
            )}
          </DropdownMenuLabel>
          {LABELS.map((option) => (
            <DropdownMenuItem
              key={option}
              onClick={() => onCorrect(muscle, option)}
            >
              <span className="flex items-center gap-1.5">
                <RecoveryDot label={option} />
                {labelText(t, option)}
              </span>
            </DropdownMenuItem>
          ))}
          {corrected && (
            <DropdownMenuItem onClick={() => onCorrect(muscle, null)}>
              {t('muscleGroupRecovery.useEstimate', 'Use the estimate')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {corrected && (
        <span>{t('muscleGroupRecovery.setByYou', 'Set by you for today')}</span>
      )}
    </>
  );
};

const RecoveryFigure = ({
  recovery,
  ...control
}: RecoveryLabelControl & { recovery: MuscleRecoveryResponse }) => {
  const { t } = useTranslation();
  // The report can be a family member's, so the figure is the viewed user's.
  const { activeUserId } = useActiveUser();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const describeMuscle = useCallback(
    (key: string) => {
      const label =
        recovery.muscles.find((row) => row.muscle === key)?.label ?? null;
      return {
        className: label ? `recovery-${label}` : 'heat-0',
        label: `${localizeMuscle(t, key)} · ${labelText(t, label)}`,
      };
    },
    [recovery, t]
  );

  return (
    <div className="mb-4 flex flex-col items-center">
      <MuscleBodyFigure
        figure={defaultBodyFigure(profile?.gender)}
        describeMuscle={describeMuscle}
        pickedKey={pickedKey}
        onPick={setPickedKey}
      />
      {pickedKey ? (
        <div
          role="status"
          className="mt-3 flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-sm shadow-md"
        >
          {localizeMuscle(t, pickedKey)}
          <RecoveryLabel
            muscle={pickedKey}
            label={
              recovery.muscles.find((row) => row.muscle === pickedKey)?.label ??
              null
            }
            {...control}
          />
        </div>
      ) : (
        <p className="mt-3 text-[10px] text-muted-foreground">
          {t('muscleHeatmap.tap', 'Tap a muscle')}
        </p>
      )}
      <div className="mt-3 flex items-center gap-3 text-xs text-muted-foreground">
        {LABELS.map((label) => (
          <span key={label} className="flex items-center gap-1.5">
            <RecoveryDot label={label} />
            {labelText(t, label)}
          </span>
        ))}
      </div>
    </div>
  );
};

const MuscleGroupRecoveryTracker = ({
  recoveryData,
  recovery,
  corrections,
  onCorrect,
}: MuscleGroupRecoveryTrackerProps) => {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const today = todayInZone(timezone);
  const rows = muscleRecoveryList(recoveryData ?? {}, recovery);
  const notCounted = recovery?.unknown_exercises ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t('muscleGroupRecovery.title', 'Muscle Group Recovery')}
        </CardTitle>
        {recovery && (
          <p className="text-xs text-muted-foreground">
            {t(
              'muscleGroupRecovery.subtitle',
              'An estimate for right now from the last 7 days of lifting and running'
            )}
          </p>
        )}
      </CardHeader>
      <CardContent>
        {rows.length === 0 && notCounted.length === 0 ? (
          <p>
            {t(
              'muscleGroupRecovery.noRecoveryData',
              'No muscle group recovery data available.'
            )}
          </p>
        ) : (
          <>
            {recovery && (
              <RecoveryFigure
                recovery={recovery}
                corrections={corrections}
                onCorrect={onCorrect}
              />
            )}
            <ul className="space-y-2">
              {rows.map((row) => (
                <li
                  key={row.muscle}
                  className="flex items-center justify-between gap-3"
                >
                  <span className="font-medium capitalize">
                    {muscleText(t, row.muscle)}
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-x-2 text-sm text-muted-foreground">
                    {recovery && (
                      <RecoveryLabel
                        muscle={row.muscle}
                        label={row.label}
                        corrections={corrections}
                        onCorrect={onCorrect}
                      />
                    )}
                    {row.cause && (
                      <span>
                        {row.cause === 'running'
                          ? t('muscleGroupRecovery.fromRunning', 'From running')
                          : t(
                              'muscleGroupRecovery.fromLifting',
                              'From lifting'
                            )}
                      </span>
                    )}
                    <span>{lastTrainedText(t, row.lastDate, today)}</span>
                  </span>
                </li>
              ))}
            </ul>
            {notCounted.length > 0 && (
              <div className="mt-4 text-sm">
                <p className="font-medium">
                  {t('muscleGroupRecovery.notCounted', 'Not counted')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'muscleGroupRecovery.notCountedHint',
                    'These exercises have no known muscle. Set their muscles in the exercise library to count them.'
                  )}
                </p>
                <ul className="mt-1 space-y-1 text-muted-foreground">
                  {notCounted.map((name) => (
                    <li key={name} className="flex justify-between gap-3">
                      <span>{name}</span>
                      <span>{labelText(t, null)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default MuscleGroupRecoveryTracker;
