import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ageGradePercent,
  ageGradeSexFromGender,
  formatRaceTime,
  racePaceSecondsPerKm,
  raceRecoveryWeeks,
  type AgeGradeSex,
  type Race,
} from '@workspace/shared';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useRaceMutations } from '@/hooks/Reports/useRaces';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useRaceFormat } from './useRaceFormat';

// Loaded when asked for: it brings the map with it.
const ActivityReportVisualizer = lazy(
  () => import('@/pages/Reports/ActivityReportVisualizer')
);

const Fact = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-base font-semibold">{value}</dd>
  </div>
);

interface RaceDetailDialogProps {
  race: Race;
  today: string;
  onEdit: () => void;
  onClose: () => void;
}

export const RaceDetailDialog = ({
  race,
  today,
  onEdit,
  onClose,
}: RaceDetailDialogProps) => {
  const { t } = useTranslation();
  const format = useRaceFormat();
  const { activeUserId } = useActiveUser();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);
  const { remove } = useRaceMutations();
  const [chosenSex, setChosenSex] = useState<AgeGradeSex | null>(null);
  const [showRun, setShowRun] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const profileSex = ageGradeSexFromGender(profile?.gender);
  const sex = profileSex ?? chosenSex;
  const gradeInput =
    race.official_seconds && race.distance_km && profile?.date_of_birth
      ? {
          dateOfBirth: profile.date_of_birth,
          raceDate: race.race_date,
          distanceKm: race.distance_km,
          seconds: race.official_seconds,
          surface: race.surface,
        }
      : null;
  // Either sex tells whether the tables cover this race at all.
  const gradable =
    gradeInput && ageGradePercent({ ...gradeInput, sex: 'male' }) !== null;
  const grade =
    gradeInput && sex ? ageGradePercent({ ...gradeInput, sex }) : null;

  const pace = racePaceSecondsPerKm(race);
  const difference =
    race.official_seconds && race.goal_seconds
      ? race.official_seconds - race.goal_seconds
      : null;
  const weeks = race.official_seconds
    ? raceRecoveryWeeks(race.distance_km)
    : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{format.name(race)}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {[
            format.day(race.race_date),
            race.distance_km ? format.distance(race.distance_km) : null,
            t(`races.surface.${race.surface}`),
            race.category,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {race.official_seconds && (
            <Fact
              label={t('races.field.official', 'Official time')}
              value={formatRaceTime(race.official_seconds)}
            />
          )}
          {pace && (
            <Fact
              label={t('races.detail.pace', 'Pace')}
              value={format.pace(pace)}
            />
          )}
          {race.place && (
            <Fact
              label={t('races.field.place', 'Finishing position')}
              value={
                race.field_size
                  ? t('races.detail.placeOf', {
                      place: race.place,
                      total: race.field_size,
                      defaultValue: '{{place}} of {{total}}',
                    })
                  : String(race.place)
              }
            />
          )}
          {race.goal_seconds && (
            <Fact
              label={t('races.field.goal', 'Goal time')}
              value={formatRaceTime(race.goal_seconds)}
            />
          )}
          {difference !== null && (
            <Fact
              label={t('races.detail.againstGoal', 'Against goal')}
              value={
                difference <= 0
                  ? t('races.detail.underGoal', {
                      time: formatRaceTime(-difference),
                      defaultValue: '{{time}} under',
                    })
                  : t('races.detail.overGoal', {
                      time: formatRaceTime(difference),
                      defaultValue: '{{time}} over',
                    })
              }
            />
          )}
        </dl>

        {gradable && (
          <div className="rounded-md border p-3 text-sm">
            {grade !== null ? (
              <p className="font-semibold">
                {t('races.ageGrade.line', {
                  percent: grade,
                  defaultValue: 'Age grade {{percent}}%',
                })}
              </p>
            ) : (
              <label className="flex flex-wrap items-center gap-2">
                {t('races.ageGrade.choose', 'Age grade: compare with')}
                <select
                  className="rounded border bg-background px-2 py-1"
                  value=""
                  onChange={(event) =>
                    setChosenSex(event.target.value as AgeGradeSex)
                  }
                >
                  <option value="" disabled>
                    {t('races.ageGrade.pick', 'Choose')}
                  </option>
                  <option value="female">
                    {t('races.ageGrade.female', 'Female standards')}
                  </option>
                  <option value="male">
                    {t('races.ageGrade.male', 'Male standards')}
                  </option>
                </select>
              </label>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                'races.ageGrade.about',
                'Your time against the best for your age on race day. 2025 road tables, USATF Masters Long Distance Running.'
              )}
            </p>
          </div>
        )}

        {weeks && (
          <p className="text-sm">
            {t('races.detail.recovery', {
              count: weeks,
              defaultValue_one:
                'Take about {{count}} easy week before your next plan.',
              defaultValue_other:
                'Take about {{count}} easy weeks before your next plan.',
            })}
          </p>
        )}

        {race.notes && (
          <p className="whitespace-pre-wrap text-sm">{race.notes}</p>
        )}

        {race.run && (
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {[
                  race.run.name,
                  race.run.distance_km
                    ? `${Math.round((race.run.distance_km / format.perUnit) * 100) / 100} ${format.unit}`
                    : null,
                  race.run.duration_minutes
                    ? formatRaceTime(Math.round(race.run.duration_minutes * 60))
                    : null,
                  race.run.shoe,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <Button
                variant="outline"
                size="sm"
                aria-expanded={showRun}
                onClick={() => setShowRun(!showRun)}
              >
                {showRun
                  ? t('races.detail.hideRun', 'Hide run')
                  : t('races.detail.showRun', 'Splits and weather')}
              </Button>
            </div>
            {showRun && (
              <Suspense fallback={null}>
                <ActivityReportVisualizer
                  exerciseEntryId={race.run.id}
                  providerName={race.run.source || 'garmin'}
                />
              </Suspense>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          {race.race_date >= today && !race.is_countdown && (
            <span className="mr-auto text-xs text-muted-foreground">
              {t(
                'races.detail.notCounted',
                'Edit the race to count down to it.'
              )}
            </span>
          )}
          <Button variant="outline" onClick={() => setConfirming(true)}>
            {t('common.delete', 'Delete')}
          </Button>
          <Button onClick={onEdit}>{t('common.edit', 'Edit')}</Button>
        </DialogFooter>

        <ConfirmationDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t('races.delete.title', 'Delete this race?')}
          description={t(
            'races.delete.description',
            'The run stays in your diary.'
          )}
          variant="destructive"
          confirmLabel={t('common.delete', 'Delete')}
          onConfirm={() => {
            remove.mutate(race.id, { onSuccess: onClose });
          }}
        />
      </DialogContent>
    </Dialog>
  );
};
