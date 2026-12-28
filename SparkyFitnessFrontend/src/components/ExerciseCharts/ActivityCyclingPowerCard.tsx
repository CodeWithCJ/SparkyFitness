import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CYCLING_POWER_ZONE_COLORS,
  MAX_CYCLING_FTP_WATTS,
  MIN_CYCLING_FTP_WATTS,
  computeTimeInCyclingPowerZones,
  cyclingIntensity,
  cyclingPowerZoneFloors,
  cyclingTestResult,
  resolveCyclingFtp,
  summarizeCyclingPower,
  wattsPerKilogram,
  type PowerSample,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  PowerStat,
  PowerThresholdEditor,
  PowerZoneList,
} from '@/components/ExerciseCharts/PowerParts';
import { CyclingFtpTest } from '@/components/ExerciseCharts/CyclingFtpTest';
import { useCyclingFtp } from '@/hooks/Settings/usePreferences';
import {
  useCyclingFtpEstimate,
  useWeightOnDay,
} from '@/hooks/Exercises/useCyclingPowerInputs';
import { usePreferences } from '@/contexts/PreferencesContext';

interface Props {
  points: readonly PowerSample[];
  /** The ride's day (YYYY-MM-DD), for the weight that applied then. */
  entryDate: string;
}

/** Power for one ride: summary figures and, with a threshold, power zones. */
export const ActivityCyclingPowerCard = ({ points, entryDate }: Props) => {
  const summary = useMemo(() => summarizeCyclingPower(points), [points]);
  // Nothing is fetched for a ride without power.
  return summary ? (
    <CyclingPowerCard points={points} entryDate={entryDate} summary={summary} />
  ) : null;
};

const CyclingPowerCard = ({
  points,
  entryDate,
  summary,
}: Props & {
  summary: NonNullable<ReturnType<typeof summarizeCyclingPower>>;
}) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const { watts: setWatts, isSaving, save } = useCyclingFtp();
  const estimate = useCyclingFtpEstimate();
  const weightKg = useWeightOnDay(entryDate);
  const testResult = useMemo(() => cyclingTestResult(points), [points]);
  const resolved = resolveCyclingFtp(setWatts, estimate);
  const ftp = resolved?.watts ?? null;
  const zones = ftp ? computeTimeInCyclingPowerZones(points, ftp) : null;
  const intensity = cyclingIntensity(summary.normalizedWatts, ftp);
  const perKg = wattsPerKilogram(summary.averageWatts, weightKg);

  return (
    <Card className="mb-8" data-testid="activity-cycling-power-card">
      <CardHeader>
        <CardTitle className="text-sm">
          {t('reports.activityReport.ridePower.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-4">
          <PowerStat
            label={t('reports.activityReport.runPower.average')}
            value={`${summary.averageWatts} W`}
          />
          <PowerStat
            label={t('reports.activityReport.runPower.max')}
            value={`${summary.maxWatts} W`}
          />
          {summary.normalizedWatts !== null && (
            <PowerStat
              label={t('reports.activityReport.runPower.normalized')}
              value={`${summary.normalizedWatts} W`}
            />
          )}
          {intensity !== null && (
            <PowerStat
              label={t('reports.activityReport.ridePower.intensity')}
              value={intensity.toFixed(2)}
            />
          )}
          {perKg !== null && (
            <PowerStat
              label={t('reports.activityReport.ridePower.wattsPerKg')}
              value={`${perKg.toFixed(2)} W/kg`}
            />
          )}
        </div>
        {zones && ftp && (
          <div data-testid="activity-cycling-power-zones">
            <div className="text-sm font-semibold">
              {t('reports.activityReport.runPower.zones')}
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              {resolved?.source === 'estimated'
                ? t('reports.activityReport.ridePower.zonesBasis', {
                    watts: ftp,
                    date: formatDate(resolved.entryDate),
                  })
                : t('reports.activityReport.ridePower.zonesBasisSet', {
                    watts: ftp,
                  })}
            </p>
            <PowerZoneList
              seconds={zones}
              floors={cyclingPowerZoneFloors(ftp)}
              colors={CYCLING_POWER_ZONE_COLORS}
            />
          </div>
        )}
        {!ftp && (
          <p
            className="text-xs text-muted-foreground"
            data-testid="activity-cycling-power-no-ftp"
          >
            {t('reports.activityReport.ridePower.noThreshold')}
          </p>
        )}
        <PowerThresholdEditor
          testId="activity-cycling-ftp"
          setWatts={setWatts}
          min={MIN_CYCLING_FTP_WATTS}
          max={MAX_CYCLING_FTP_WATTS}
          isSaving={isSaving}
          save={save}
          inputLabel={t('reports.activityReport.ridePower.threshold')}
          setLabel={t('reports.activityReport.ridePower.setThreshold')}
          changeLabel={t('reports.activityReport.ridePower.changeThreshold')}
        />
        <CyclingFtpTest
          result={testResult}
          setWatts={setWatts}
          isSaving={isSaving}
          save={save}
        />
      </CardContent>
    </Card>
  );
};
