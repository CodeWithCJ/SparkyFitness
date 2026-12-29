import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HEART_RATE_ZONE_COLORS,
  computeTimeInPowerZones,
  MAX_CRITICAL_POWER_WATTS,
  MIN_CRITICAL_POWER_WATTS,
  resolveCriticalPower,
  runningPowerZoneFloors,
  summarizeRunningDynamics,
  summarizeRunningPower,
  type RunSensorPoint,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  PowerStat as Stat,
  PowerThresholdEditor,
  PowerZoneList,
} from '@/components/ExerciseCharts/PowerParts';
import { useRunningCriticalPower } from '@/hooks/Settings/usePreferences';

interface Props {
  points: readonly RunSensorPoint[];
}

/** Power for one run: summary figures and, with a hard 20 minutes, power zones. */
export const ActivityPowerCard = ({ points }: Props) => {
  const { t } = useTranslation();
  const summary = useMemo(() => summarizeRunningPower(points), [points]);
  const { watts: setWatts, isSaving, save } = useRunningCriticalPower();
  const resolved = useMemo(
    () => resolveCriticalPower(setWatts, points),
    [setWatts, points]
  );
  const criticalPower = resolved?.watts ?? null;
  const zones = useMemo(
    () =>
      criticalPower ? computeTimeInPowerZones(points, criticalPower) : null,
    [points, criticalPower]
  );
  if (!summary) return null;
  const floors = criticalPower ? runningPowerZoneFloors(criticalPower) : [];
  const total = zones?.reduce((sum, s) => sum + s, 0) ?? 0;

  return (
    <Card className="mb-8" data-testid="activity-power-card">
      <CardHeader>
        <CardTitle className="text-sm">
          {t('reports.activityReport.runPower.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-4">
          <Stat
            label={t('reports.activityReport.runPower.average')}
            value={`${summary.averageWatts} W`}
          />
          <Stat
            label={t('reports.activityReport.runPower.max')}
            value={`${summary.maxWatts} W`}
          />
          {summary.normalizedWatts !== null && (
            <Stat
              label={t('reports.activityReport.runPower.normalized')}
              value={`${summary.normalizedWatts} W`}
            />
          )}
          {summary.variabilityIndex !== null && (
            <Stat
              label={t('reports.activityReport.runPower.variability')}
              value={summary.variabilityIndex.toFixed(2)}
            />
          )}
          {summary.decouplingPercent !== null && (
            <Stat
              label={t('reports.activityReport.runPower.decoupling')}
              value={`${summary.decouplingPercent}%`}
            />
          )}
        </div>
        {zones && criticalPower && total > 0 && (
          <div data-testid="activity-power-zones">
            <div className="text-sm font-semibold">
              {t('reports.activityReport.runPower.zones')}
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              {resolved?.source === 'set'
                ? t('reports.activityReport.runPower.zonesBasisSet', {
                    watts: criticalPower,
                  })
                : t('reports.activityReport.runPower.zonesBasis', {
                    watts: criticalPower,
                  })}
            </p>
            <PowerZoneList
              seconds={zones}
              floors={floors}
              colors={HEART_RATE_ZONE_COLORS}
            />
          </div>
        )}
        <PowerThresholdEditor
          testId="activity-critical-power"
          setWatts={setWatts}
          min={MIN_CRITICAL_POWER_WATTS}
          max={MAX_CRITICAL_POWER_WATTS}
          isSaving={isSaving}
          save={save}
          inputLabel={t('reports.activityReport.runPower.criticalPower')}
          setLabel={t('reports.activityReport.runPower.setCriticalPower')}
          changeLabel={t('reports.activityReport.runPower.changeCriticalPower')}
        />
      </CardContent>
    </Card>
  );
};

/** Ground contact, vertical oscillation, stride length and the vertical ratio. */
export const ActivityDynamicsCard = ({ points }: Props) => {
  const { t } = useTranslation();
  const summary = useMemo(() => summarizeRunningDynamics(points), [points]);
  if (!summary) return null;

  const rows: { key: string; label: string; value: string }[] = [];
  if (summary.groundContactMs !== null)
    rows.push({
      key: 'gct',
      label: t('reports.activityReport.runDynamics.groundContact'),
      value: `${summary.groundContactMs} ms`,
    });
  if (summary.verticalOscillationMm !== null)
    rows.push({
      key: 'vo',
      label: t('reports.activityReport.runDynamics.verticalOscillation'),
      value: `${summary.verticalOscillationMm} mm`,
    });
  if (summary.strideLengthCm !== null)
    rows.push({
      key: 'stride',
      label: t('reports.activityReport.runDynamics.strideLength'),
      value: `${summary.strideLengthCm} cm`,
    });
  if (summary.verticalRatioPercent !== null)
    rows.push({
      key: 'ratio',
      label: t('reports.activityReport.runDynamics.verticalRatio'),
      value: `${summary.verticalRatioPercent}%`,
    });
  if (summary.groundContactDriftPercent !== null)
    rows.push({
      key: 'drift',
      label: t('reports.activityReport.runDynamics.groundContactDrift'),
      value: `${summary.groundContactDriftPercent > 0 ? '+' : ''}${summary.groundContactDriftPercent}%`,
    });

  return (
    <Card className="mb-8" data-testid="activity-dynamics-card">
      <CardHeader>
        <CardTitle className="text-sm">
          {t('reports.activityReport.runDynamics.title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-3">
          {rows.map((row) => (
            <Stat key={row.key} label={row.label} value={row.value} />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {t('reports.activityReport.runDynamics.note')}
        </p>
      </CardContent>
    </Card>
  );
};
