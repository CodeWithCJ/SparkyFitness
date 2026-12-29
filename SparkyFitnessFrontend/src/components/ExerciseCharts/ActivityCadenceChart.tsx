import { useTranslation } from 'react-i18next';
import { ChartDataPoint } from '@/types/reports';
import { ActivitySensorChart } from './ActivitySensorChart';

interface ActivityCadenceChartProps {
  data: ChartDataPoint[];
  xAxisMode: string;
  getXAxisDataKey: () => string;
  getXAxisLabel: () => string;
  distanceUnit: string;
  /** A ride pedals in revolutions, not steps. */
  isCycling?: boolean;
}

export const ActivityCadenceChart = ({
  isCycling = false,
  ...props
}: ActivityCadenceChartProps) => {
  const { t } = useTranslation();
  return (
    <ActivitySensorChart
      {...props}
      dataKey="runCadence"
      title={
        isCycling
          ? t('reports.activityReport.rideCadenceRpm', 'Cadence (rpm)')
          : t('reports.activityReport.runCadenceSpM')
      }
      color="#387900"
    />
  );
};
