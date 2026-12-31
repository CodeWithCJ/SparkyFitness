import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateRangePickerWithPresets } from '@/components/ui/DateRangeWithPresets';
import { Button } from '@/components/ui/button';
import {
  BarChart3,
  TrendingUp,
  Dumbbell,
  BedDouble,
  Activity,
  Table as TableIcon,
  Pill,
  HeartPulse,
  Heart,
  GitCompareArrows,
  SlidersHorizontal,
  type LucideIcon,
  Toilet,
} from 'lucide-react';
import { filterByFeature, type FeatureKey } from '@workspace/shared';
import Tooth from '@/components/icons/Tooth';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';

interface ReportsControlsProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
  showDateRange: boolean;
  /** First day on record; offers the "All time" range when set. */
  allTimeStart?: string | null;
  /** Shown under the date range, beside the report pills. */
  action?: ReactNode;
}

const ReportsControls = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  activeTab,
  onTabChange,
  showDateRange,
  allTimeStart,
  action,
}: ReportsControlsProps) => {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();

  // A report of an optional feature names it in `feature`; its pill leaves
  // while that feature is off (Settings > Features).
  const reportTypes: {
    id: string;
    label: string;
    icon: LucideIcon;
    feature?: FeatureKey;
  }[] = [
    {
      id: 'charts',
      label: t('reports.nutrientsTab', 'Nutrients'),
      icon: BarChart3,
    },
    {
      id: 'measurements',
      label: t('reports.measurementsTab', 'Measurements'),
      icon: Activity,
    },
    {
      id: 'heart-rate',
      label: t('reports.heartRateTab', 'Heart Rate'),
      icon: Heart,
    },
    {
      id: 'fasting',
      label: t('reports.fasting.insightsTab', 'Fasting'),
      icon: TrendingUp,
      feature: 'fasting',
    },
    {
      id: 'oral-care',
      label: t('reports.oralCareTab', 'Oral care'),
      icon: Tooth,
      feature: 'oralCare',
    },
    {
      id: 'bowel',
      label: t('reports.bowelTab', 'Bowel'),
      icon: Toilet,
      feature: 'bowelTracking',
    },
    {
      id: 'exercise-charts',
      label: t('reports.exerciseProgressTab', 'Exercise'),
      icon: Dumbbell,
    },
    {
      id: 'sleep-analytics',
      label: t('reports.sleepTab', 'Sleep'),
      icon: BedDouble,
    },
    {
      id: 'stress-analytics',
      label: t('reports.stressTab', 'Stress'),
      icon: Activity,
    },
    {
      id: 'medications-reports',
      label: t('reports.medicationsTab', 'Medications'),
      icon: Pill,
      feature: 'medications',
    },
    {
      id: 'symptoms-reports',
      label: t('reports.symptomsTab', 'Symptoms'),
      icon: HeartPulse,
      feature: 'symptoms',
    },
    {
      id: 'table',
      label: t('reports.tableTab', 'Table'),
      icon: TableIcon,
    },
    {
      id: 'custom',
      label: t('reports.customTab', 'Custom'),
      icon: SlidersHorizontal,
    },
    {
      id: 'compare',
      label: t('reports.compareTab', 'Compare'),
      icon: GitCompareArrows,
    },
  ];

  return (
    <div className="w-full flex flex-col lg:flex-row items-center gap-4 lg:gap-6">
      {/* Navigation Pills */}
      <div className="flex flex-wrap items-center justify-center lg:justify-start gap-1 flex-1">
        {filterByFeature(reportTypes, isShown).map((type) => {
          const Icon = type.icon;
          const isActive = activeTab === type.id;
          return (
            <Button
              key={type.id}
              variant={isActive ? 'secondary' : 'ghost'}
              size="sm"
              onClick={() => onTabChange(type.id)}
              className={`rounded-full px-4 h-9 gap-2 transition-all ${
                isActive
                  ? 'bg-slate-200/60 dark:bg-muted shadow-sm text-foreground'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-xs font-semibold">{type.label}</span>
            </Button>
          );
        })}
      </div>

      {(showDateRange || action) && (
        <>
          {/* Vertical Divider (Desktop Only) */}
          <div className="hidden lg:block w-px h-6 bg-border" />

          <div className="shrink-0 flex flex-col items-center lg:items-end gap-2">
            {/* Secondary Filter: Date Picker */}
            {showDateRange && (
              <DateRangePickerWithPresets
                startDate={startDate}
                endDate={endDate}
                onStartDateChange={onStartDateChange}
                onEndDateChange={onEndDateChange}
                allTimeStart={allTimeStart}
              />
            )}
            {action}
          </div>
        </>
      )}
    </div>
  );
};

export default ReportsControls;
