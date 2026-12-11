import React from 'react';
import { hasNoMeasuredExpenditure } from '@workspace/shared';
import ExpenditureLineChart from '../ExpenditureLineChart';
import { useAdaptiveTdeeRange } from '../../hooks/useAdaptiveTdeeRange';
import type { TrendRange } from '../../utils/trendRange';

type ExpenditureReportCardProps = {
  startDate: string;
  endDate: string;
  chartRange: TrendRange;
};

/**
 * The expenditure estimate over the report's window. Like the other estimate cards it
 * renders nothing until the estimate has something learned from the person's own logs,
 * so a report for someone who has not logged enough shows no empty box.
 */
const ExpenditureReportCard: React.FC<ExpenditureReportCardProps> = ({
  startDate,
  endDate,
  chartRange,
}) => {
  const { days, granularity, isLoading, isError } = useAdaptiveTdeeRange({
    startDate,
    endDate,
  });
  if (!isLoading && (isError || hasNoMeasuredExpenditure(days))) return null;
  return (
    <ExpenditureLineChart
      data={days}
      isLoading={isLoading}
      isError={isError}
      xLabels={chartRange === '7d' ? '7d' : '30d90d'}
      granularity={granularity}
      testIDPrefix="measurements-expenditure"
    />
  );
};

export default ExpenditureReportCard;
