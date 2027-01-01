import { ReportsShareMenu } from '@/components/share/ScreenShares';
import { useNutritionAverages } from '@/hooks/Reports/useNutritionAverages';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3 } from 'lucide-react';
import { FastingReport } from '@/pages/Reports/FastingReport';
import MedicationReports from '@/pages/Reports/MedicationReports';
import SymptomsReport from '@/pages/Symptoms/SymptomsReport';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { FeatureRoute } from '@/components/FeatureRoute';
import {
  NUTRITION_MINIMUM_PERCENTAGES,
  withoutHiddenCategories,
  type CustomReportPlacement,
} from '@workspace/shared';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useIsMobile } from '@/hooks/use-mobile';
import ZoomableChart from '@/components/ZoomableChart';
import ReportsControls from '@/pages/Reports/ReportsControls';
import { DoctorReportButton } from '@/pages/Reports/DoctorReport/DoctorReportButton';
import { YearInReviewButton } from '@/pages/Reports/YearInReview/YearInReviewButton';
import WidgetGrid from '@/components/widgets/WidgetGrid';
import {
  DERIVED_BODY_CHART_WIDGET_KEYS,
  generateReportsMeasurementsDefaultLayouts,
  useMeasurementChartWidgets,
} from '@/pages/Reports/MeasurementChartsGrid';
import {
  generateReportsNutrientsDefaultLayouts,
  isNutrientWidgetKey,
  nutrientKeyFromWidgetKey,
  useNutritionChartWidgets,
} from '@/pages/Reports/NutritionChartsGrid';
import ReportsTables, {
  type TableFilterValue,
} from '@/pages/Reports/ReportsTables';
import ExerciseReportsDashboard from '@/pages/Reports/ExerciseReportsDashboard';
import SleepReport from '@/pages/Reports/SleepReport';
import { RacesCard } from '@/pages/Reports/Races/RacesCard';
import BodyBatteryCard from '@/pages/Reports/BodyBatteryCard';
import AppleHealthNightCard from '@/pages/Reports/AppleHealthNightCard';
import { WeightPlateauCard } from '@/pages/Reports/WeightPlateauCard';
import { MaintenanceRangeCard } from '@/pages/Goals/MaintenanceRangeCard';
import { useMaintenanceRange } from '@/hooks/Onboarding/useMaintenanceRange';
import RespirationCard from '@/pages/Reports/RespirationCard';
import HeartRateAnalyticsCard from '@/pages/Reports/HeartRateAnalyticsCard';

import StressChart from '@/pages/Reports/StressChart';
import { debug, info } from '@/utils/logging';

import MoodChart from '@/pages/Reports/MoodChart';
import OralCareReport from '@/pages/Reports/OralCareReport';
import BowelReport from '@/pages/Reports/BowelReport';
import { useCustomNutrients } from '@/hooks/Foods/useCustomNutrients';
import { useMoodEntries } from '@/hooks/CheckIn/useMood';
import {
  useCalorieBalanceRange,
  useExerciseDashboardData,
  useRawStressData,
  useReportsData,
} from '@/hooks/Reports/useReports';
import { useFastingDataRange } from '@/hooks/Fasting/useFasting';
import {
  useFirstMeasurementDay,
  useLatestCheckInMeasurements,
} from '@/hooks/CheckIn/useCheckIn';
import { useMedicationMarks } from '@/hooks/Reports/useMedicationMarks';
import { Checkbox } from '@/components/ui/checkbox';
import type { Medication } from '@/types/medications';
import {
  exportBodyMeasurements,
  exportCustomMeasurement,
  exportExerciseEntries,
  exportFoodDiary,
} from '@/utils/reportUtil';
import { ChartErrorBoundary } from '../Errors/ChartErrorFallback';
import { CustomCategoriesResponse, parseBodyFatGoal } from '@workspace/shared';
import { useDailyGoalsRange } from '@/hooks/Goals/useGoals';
import { useSearchParams } from 'react-router-dom';
import { CompareReport } from '@/pages/Reports/Compare/CompareReport';
import CustomReportsTab from '@/pages/Reports/CustomReports/CustomReportsTab';
import { customReportWidgetKey } from '@/utils/dashboardLayout';
import { CustomReportWidget } from '@/pages/Reports/CustomReports/CustomReportWidget';
import { useCustomReportList } from '@/hooks/Reports/useCustomReports';

const NO_MEDICATIONS: Medication[] = [];

/**
 * Reports > Fasting with its own data, so the other reports never wait for it
 * and nothing is fetched while fasting is off (Settings > Features).
 */
const FastingReportTab = ({
  startDate,
  endDate,
}: {
  startDate: string;
  endDate: string;
}) => {
  const { t } = useTranslation();
  const { data: fastingData = [], isLoading } = useFastingDataRange(
    startDate,
    endDate
  );

  if (isLoading) {
    return <div>{t('reports.loadingReports', 'Loading reports...')}</div>;
  }
  return <FastingReport fastingData={fastingData} />;
};

const Reports = () => {
  const { t } = useTranslation();
  const { activeUserId, isActingOnBehalf } = useActiveUser();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);
  const {
    formatDateInUserTimezone,
    loggingLevel,
    energyUnit,
    convertEnergy,
    convertWeight,
    convertMeasurement,
    weightUnit: defaultWeightUnit,
    measurementUnit: defaultMeasurementUnit,
    showNetCarbs,
    nutrientDisplayPreferences,
  } = usePreferences();
  const isMobile = useIsMobile();
  const platform = isMobile ? 'mobile' : 'desktop';

  // Suppress specific Recharts warning in hidden tabs
  useEffect(() => {
    const originalConsoleWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      if (
        typeof args[0] === 'string' &&
        args[0].includes(
          'The width(-1) and height(-1) of chart should be greater than 0'
        )
      ) {
        return;
      }
      originalConsoleWarn(...args);
    };

    return () => {
      // Restore original console.warn on component unmount
      console.warn = originalConsoleWarn;
    };
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();

  const [startDate, setStartDate] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('startDate')) return params.get('startDate')!;
    const date = new Date();
    date.setDate(date.getDate() - 14);
    return formatDateInUserTimezone(date, 'yyyy-MM-dd');
  });

  const [endDate, setEndDate] = useState(
    searchParams.get('endDate') ??
      formatDateInUserTimezone(new Date(), 'yyyy-MM-dd')
  );

  const [activeTab, setActiveTab] = useState(
    searchParams.get('tab') || 'charts'
  );
  const { data: customReports = [] } = useCustomReportList(
    activeTab !== 'compare' && activeTab !== 'table'
  );

  const [selectedTable, setSelectedTable] = useState<TableFilterValue>('all');

  const handleTabChange = (value: string) => {
    setActiveTab(value);
    setSearchParams((prev) => {
      prev.set('tab', value);
      return prev;
    });
  };

  const { data: customNutrients = [], isLoading: customNutrientsLoading } =
    useCustomNutrients();
  const { data: moodData = [], isLoading: moodLoading } = useMoodEntries(
    startDate,
    endDate
  );
  const { data: rawStressData = [], isLoading: stressLoading } =
    useRawStressData(activeUserId);
  const { data: exerciseDashboardData, isLoading: dashboardLoading } =
    useExerciseDashboardData(startDate, endDate, activeUserId);

  const { data: reportsData, isLoading: reportsLoading } = useReportsData(
    startDate,
    endDate,
    activeUserId
  );

  // Folded into `loading` below so the calorie chart never paints raw goals first and
  // then jumps once the balance lands.
  const {
    data: calorieBalanceByDate,
    isLoading: calorieBalanceLoading,
    isError: calorieBalanceError,
  } = useCalorieBalanceRange(startDate, endDate, activeUserId);

  // Der globale Ladezustand
  const loading =
    !startDate ||
    !endDate ||
    customNutrientsLoading ||
    moodLoading ||
    stressLoading ||
    dashboardLoading ||
    reportsLoading ||
    calorieBalanceLoading;

  const {
    nutritionData = [],
    tabularData = [],
    exerciseEntries = [],
    measurementData = [],
    customCategories: allCustomCategories = [],
    customMeasurementsData = [],
    sleepAnalyticsData = [],
    medications = [],
    medicationEntries = [],
    symptomEntries = [],
    injections = [],
    titrationSteps = [],
  } = reportsData || {};
  // The reproductive Health categories leave the charts and tables while
  // cycle is turned off (Settings > Features); their data is kept.
  const { hiddenCustomCategories, isExplicitlyOff } = useWebFeatures();
  // Symptom logs shown in the Medications report leave it only while Symptoms
  // is turned off on purpose, never while the choices load or for someone
  // acting on the owner's behalf; their data is kept.
  const showSymptomData = !isExplicitlyOff('symptoms');
  const customCategories = useMemo(
    () =>
      withoutHiddenCategories(
        allCustomCategories,
        hiddenCustomCategories
      ).filter(
        (category) =>
          !category.is_archived ||
          customMeasurementsData.some((m) => m.category_id === category.id)
      ),
    [allCustomCategories, hiddenCustomCategories, customMeasurementsData]
  );
  // A table that is no longer listed falls back to all tables.
  const shownTable: TableFilterValue =
    selectedTable.startsWith('category:') &&
    !customCategories.some(
      (category) => `category:${category.id}` === selectedTable
    )
      ? 'all'
      : selectedTable;

  const {
    data: goalData,
    isLoading: goalDataLoading,
    isPlaceholderData: goalDataIsPlaceholder,
    isError: goalDataError,
  } = useDailyGoalsRange(startDate, endDate, true, true);

  const medicationMarks = useMedicationMarks({
    startDate,
    endDate,
    medications: reportsData?.medications ?? NO_MEDICATIONS,
    active: activeTab === 'measurements',
  });

  const { data: checkInAtRangeStart } = useLatestCheckInMeasurements(
    startDate,
    {
      enabled: !!startDate && activeTab === 'measurements',
      silent: true,
    }
  );

  const { data: maintenance } = useMaintenanceRange();
  const measurementChartWidgets = useMeasurementChartWidgets({
    maintenanceRange: maintenance?.maintaining ? maintenance.range : null,
    // Pass the raw (possibly undefined) value so the hook's stable
    // EMPTY_MEASUREMENTS fallback is used while loading. The destructured
    // `measurementData` above defaults to a fresh `[]` each render, which
    // would defeat that and re-compute every widget.
    measurementData: reportsData?.measurementData,
    targetWeightKg: profile?.target_weight
      ? Number(profile.target_weight)
      : null,
    targetBodyFatPercent: parseBodyFatGoal(profile?.target_body_fat_percentage),
    gender:
      profile?.gender === 'male' || profile?.gender === 'female'
        ? profile.gender
        : null,
    dateOfBirth: profile?.date_of_birth ?? null,
    heightBeforeRangeCm: checkInAtRangeStart?.height ?? null,
    startDate,
    endDate,
    customCategories,
    customMeasurementsData,
    medicationMarks: medicationMarks.marks,
  });

  const legacyReportChartPref = nutrientDisplayPreferences.find(
    (p) => p.view_group === 'report_chart' && p.platform === platform
  );

  const averages = useNutritionAverages({
    startDate,
    endDate,
    owner: activeUserId,
    active: activeTab === 'charts',
    today: formatDateInUserTimezone(new Date(), 'yyyy-MM-dd'),
    points: nutritionData,
    goals: goalData,
    balances: calorieBalanceByDate,
  });
  const goalDataUnavailableForAverages =
    averages.minimum > 0 && (goalDataError || calorieBalanceError);
  const nutritionReportWidgets = useNutritionChartWidgets({
    includedDates: averages.included,
    startDate,
    endDate,
    userId: activeUserId,
    nutritionData: reportsData?.nutritionData,
    customNutrients,
    goals: goalData,
    calorieBalanceByDate,
  });

  const combinedMeasurementWidgets = useMemo(() => {
    if (isActingOnBehalf) return measurementChartWidgets;
    const pinned = customReports
      .filter((r) => r.config.placements?.includes('measurements'))
      .map((report) => ({
        key: customReportWidgetKey(report.id),
        title: report.name,
        icon: BarChart3,
        render: () => (
          <CustomReportWidget
            report={report}
            startDate={startDate}
            endDate={endDate}
          />
        ),
      }));
    return pinned.length > 0
      ? [...measurementChartWidgets, ...pinned]
      : measurementChartWidgets;
  }, [
    isActingOnBehalf,
    customReports,
    measurementChartWidgets,
    startDate,
    endDate,
  ]);

  const combinedNutritionWidgets = useMemo(() => {
    if (isActingOnBehalf) return nutritionReportWidgets;
    const pinned = customReports
      .filter((r) => r.config.placements?.includes('nutrition'))
      .map((report) => ({
        key: customReportWidgetKey(report.id),
        title: report.name,
        icon: BarChart3,
        render: () => (
          <CustomReportWidget
            report={report}
            startDate={startDate}
            endDate={endDate}
          />
        ),
      }));
    return pinned.length > 0
      ? [...nutritionReportWidgets, ...pinned]
      : nutritionReportWidgets;
  }, [
    isActingOnBehalf,
    customReports,
    nutritionReportWidgets,
    startDate,
    endDate,
  ]);

  const defaultHiddenNutrientKeys = useMemo(() => {
    if (legacyReportChartPref?.visible_nutrients) {
      const visibleSet = new Set(legacyReportChartPref.visible_nutrients);
      return nutritionReportWidgets
        .map((w) => w.key)
        .filter((key) => {
          if (!isNutrientWidgetKey(key)) return false;
          const nutrientKey = nutrientKeyFromWidgetKey(key);
          return !visibleSet.has(nutrientKey);
        });
    }
    const defaultVisible = new Set(['calories', 'protein', 'carbs', 'fat']);
    return nutritionReportWidgets
      .map((w) => w.key)
      .filter((key) => {
        if (!isNutrientWidgetKey(key)) return false;
        const nutrientKey = nutrientKeyFromWidgetKey(key);
        return !defaultVisible.has(nutrientKey);
      });
  }, [legacyReportChartPref, nutritionReportWidgets]);

  const handleStartDateChange = (date: string) => {
    debug(loggingLevel, 'Reports: Start date change handler called:', {
      newDate: date,
      currentStartDate: startDate,
    });
    setStartDate(date);
    setSearchParams((prev) => {
      prev.set('startDate', date);
      return prev;
    });
  };

  const handleEndDateChange = (date: string) => {
    debug(loggingLevel, 'Reports: End date change handler called:', {
      newDate: date,
      currentEndDate: endDate,
    });
    setEndDate(date);
    setSearchParams((prev) => {
      prev.set('endDate', date);
      return prev;
    });
  };

  info(loggingLevel, 'Reports: Rendering reports component.');

  const renderPinnedCustomReports = (placement: CustomReportPlacement) => {
    if (isActingOnBehalf) return null;
    const pinned = customReports.filter((r) =>
      r.config.placements?.includes(placement)
    );
    if (pinned.length === 0) return null;
    return (
      <div className="grid gap-6 md:grid-cols-2">
        {pinned.map((report) => (
          <ChartErrorBoundary key={report.id}>
            <CustomReportWidget
              report={report}
              startDate={startDate}
              endDate={endDate}
            />
          </ChartErrorBoundary>
        ))}
      </div>
    );
  };

  const renderTrackingFilter = () => (
    <label className="flex flex-wrap items-center gap-2">
      {t(
        'reports.trackingFilter',
        'Exclude days logged below this share of their calorie goal'
      )}
      <select
        className="rounded border bg-background px-2 py-1"
        value={averages.minimum}
        onChange={(event) => averages.setMinimum(Number(event.target.value))}
      >
        {NUTRITION_MINIMUM_PERCENTAGES.map((value) => (
          <option key={value} value={value}>
            {value ? `${value}%` : t('reports.trackingFilterOff', 'Off')}
          </option>
        ))}
      </select>
    </label>
  );

  const renderActiveContent = () => {
    switch (activeTab) {
      case 'charts':
        return (
          <ChartErrorBoundary>
            <div className="mb-4 space-y-2 text-sm">
              {renderTrackingFilter()}
              {goalDataUnavailableForAverages ? (
                <p>
                  {t(
                    'reports.goalDataUnavailable',
                    'Goal data unavailable. Turn the filter off to see charts using recorded calories.'
                  )}
                </p>
              ) : (
                <>
                  <details>
                    <summary className="cursor-pointer">
                      {t(
                        'reports.averagedDays',
                        '{{included}} of {{total}} days averaged',
                        {
                          included: averages.included.size,
                          total: averages.total,
                        }
                      )}
                    </summary>
                    <p>
                      {t(
                        'reports.excludedIntake',
                        'Excluded days · Set Food to complete or partial in the diary to override the tracking estimate.'
                      )}
                    </p>
                    <p className="max-h-32 overflow-auto text-muted-foreground">
                      {averages.excluded.join(', ') || '—'}
                    </p>
                  </details>
                  {averages.unavailable && (
                    <p>
                      {t(
                        'reports.statusUnavailable',
                        'Daily status unavailable. Using recorded calories only.'
                      )}
                    </p>
                  )}
                </>
              )}
            </div>
            {!goalDataUnavailableForAverages && (
              <WidgetGrid
                pageKey="reports-nutrients"
                widgets={combinedNutritionWidgets}
                generateDefaultLayouts={generateReportsNutrientsDefaultLayouts}
                defaultHidden={defaultHiddenNutrientKeys}
              />
            )}
          </ChartErrorBoundary>
        );
      case 'measurements':
        return (
          <div className="space-y-6">
            <ChartErrorBoundary>
              <MaintenanceRangeCard place="reports" />
            </ChartErrorBoundary>
            {/* One weight card at a time: a diet phase can put today at
                maintenance while the saved Goal Mode still aims to lose. */}
            {!maintenance?.maintaining && (
              <ChartErrorBoundary>
                <WeightPlateauCard />
              </ChartErrorBoundary>
            )}
            {medicationMarks.available && (
              <label className="flex w-fit items-center gap-2 text-sm">
                <Checkbox
                  checked={medicationMarks.shown}
                  onCheckedChange={(checked) =>
                    medicationMarks.setShown(checked === true)
                  }
                />
                {t(
                  'reports.medicationMarks.toggle',
                  'Mark medication dose changes'
                )}
              </label>
            )}
            <ChartErrorBoundary>
              <WidgetGrid
                pageKey="reports-measurements"
                widgets={combinedMeasurementWidgets}
                generateDefaultLayouts={
                  generateReportsMeasurementsDefaultLayouts
                }
                defaultHidden={DERIVED_BODY_CHART_WIDGET_KEYS}
                hiddenByDefault={DERIVED_BODY_CHART_WIDGET_KEYS}
              />
            </ChartErrorBoundary>
            <ChartErrorBoundary>
              <BodyBatteryCard
                categories={customCategories}
                measurementsData={customMeasurementsData}
              />
            </ChartErrorBoundary>
            {!isActingOnBehalf && (
              <ChartErrorBoundary>
                <AppleHealthNightCard
                  start={startDate}
                  end={endDate}
                  userId={activeUserId}
                />
              </ChartErrorBoundary>
            )}
            <ChartErrorBoundary>
              <RespirationCard
                categories={customCategories}
                measurementsData={customMeasurementsData}
              />
            </ChartErrorBoundary>
          </div>
        );
      case 'heart-rate':
        return (
          <div className="space-y-6">
            <ChartErrorBoundary>
              <HeartRateAnalyticsCard
                startDate={startDate}
                endDate={endDate}
                exerciseEntries={exerciseEntries}
                restingHeartRateData={measurementData.map((m) => ({
                  date: m.entry_date,
                  resting_heart_rate: m.resting_heart_rate ?? null,
                }))}
              />
            </ChartErrorBoundary>
            {renderPinnedCustomReports('heartRate')}
          </div>
        );
      case 'fasting':
        // Reached by address while Fasting is off, it says so instead of
        // showing the report, as Medications does.
        return (
          <FeatureRoute feature="fasting">
            <div className="space-y-6">
              <ChartErrorBoundary>
                <FastingReportTab startDate={startDate} endDate={endDate} />
              </ChartErrorBoundary>
              {renderPinnedCustomReports('fasting')}
            </div>
          </FeatureRoute>
        );
      case 'oral-care':
        // Reached by address while Oral care is off, it says so instead of
        // showing the report, as Medications does.
        return (
          <FeatureRoute feature="oralCare">
            <div className="space-y-6">
              <ChartErrorBoundary>
                <OralCareReport startDate={startDate} endDate={endDate} />
              </ChartErrorBoundary>
              {renderPinnedCustomReports('oralCare')}
            </div>
          </FeatureRoute>
        );
      case 'bowel':
        return (
          <FeatureRoute feature="bowelTracking">
            <ChartErrorBoundary>
              <BowelReport startDate={startDate} endDate={endDate} />
            </ChartErrorBoundary>
          </FeatureRoute>
        );
      case 'exercise-charts':
        return (
          <div className="space-y-6">
            {!isActingOnBehalf && (
              <ChartErrorBoundary>
                <RacesCard />
              </ChartErrorBoundary>
            )}
            <ChartErrorBoundary>
              <ExerciseReportsDashboard
                exerciseDashboardData={exerciseDashboardData}
                startDate={startDate}
                endDate={endDate}
              />
            </ChartErrorBoundary>
            {renderPinnedCustomReports('exercise')}
          </div>
        );
      case 'sleep-analytics':
        return (
          <div className="space-y-6">
            <ChartErrorBoundary>
              <SleepReport startDate={startDate} endDate={endDate} />
            </ChartErrorBoundary>
            {renderPinnedCustomReports('sleep')}
          </div>
        );
      case 'stress-analytics':
        return (
          <div className="space-y-6">
            <ChartErrorBoundary>
              {rawStressData?.length > 0 ? (
                <StressChart
                  title={t('reports.stressChartTitle', 'Raw Stress Levels')}
                  data={rawStressData}
                />
              ) : (
                <p>
                  {t('reports.noStressData', 'No raw stress data available.')}
                </p>
              )}
            </ChartErrorBoundary>
            <ChartErrorBoundary>
              {moodData?.length > 0 ? (
                <ZoomableChart
                  title={t('reports.moodChartTitle', 'Daily Mood')}
                >
                  <MoodChart
                    title={t('reports.moodChartTitle', 'Daily Mood')}
                    data={moodData}
                  />
                </ZoomableChart>
              ) : (
                <p>
                  {t('reports.noMoodData', 'No daily mood data available.')}
                </p>
              )}
            </ChartErrorBoundary>
            {renderPinnedCustomReports('stress')}
          </div>
        );
      case 'table':
        return (
          <ChartErrorBoundary>
            <ReportsTables
              tabularData={tabularData}
              exerciseEntries={exerciseEntries}
              measurementData={measurementData}
              customCategories={customCategories}
              customMeasurementsData={customMeasurementsData}
              prData={exerciseDashboardData?.prData}
              selectedTable={shownTable}
              onSelectedTableChange={setSelectedTable}
              onExportFoodDiary={() =>
                exportFoodDiary({
                  loggingLevel,
                  tabularData,
                  energyUnit,
                  customNutrients,
                  startDate,
                  endDate,
                  formatDateInUserTimezone,
                  convertEnergy,
                  showNetCarbs,
                })
              }
              onExportBodyMeasurements={() =>
                exportBodyMeasurements({
                  loggingLevel,
                  startDate,
                  endDate,
                  measurementData,
                  defaultWeightUnit,
                  defaultMeasurementUnit,
                  formatDateInUserTimezone,
                  convertWeight,
                  convertMeasurement,
                })
              }
              onExportCustomMeasurements={(
                category: CustomCategoriesResponse
              ) =>
                exportCustomMeasurement({
                  loggingLevel,
                  startDate,
                  endDate,
                  category,
                  customMeasurementsData,
                  formatDateInUserTimezone,
                })
              }
              onExportExerciseEntries={() =>
                exportExerciseEntries({
                  loggingLevel,
                  energyUnit,
                  exerciseEntries,
                  startDate,
                  endDate,
                  formatDateInUserTimezone,
                  convertEnergy,
                  defaultWeightUnit,
                  convertWeight,
                })
              }
              customNutrients={customNutrients}
            />
          </ChartErrorBoundary>
        );
      case 'medications-reports':
        // Reached by address while Medications is off, it says so instead of
        // showing the report (the pill is gone; the tab and saved report
        // settings are kept).
        return (
          <FeatureRoute feature="medications">
            <div className="space-y-6">
              <ChartErrorBoundary>
                <MedicationReports
                  startDate={startDate}
                  endDate={endDate}
                  nutritionData={nutritionData}
                  tabularData={tabularData}
                  exerciseEntries={exerciseEntries}
                  measurementData={measurementData.map((m) => ({
                    entry_date: m.entry_date,
                    weight: m.weight ?? null,
                  }))}
                  customCategories={customCategories}
                  customMeasurementsData={customMeasurementsData}
                  sleepAnalyticsData={sleepAnalyticsData}
                  medications={medications}
                  medicationEntries={medicationEntries}
                  symptomEntries={showSymptomData ? symptomEntries : []}
                  showSymptoms={showSymptomData}
                  injections={injections}
                  titrationSteps={titrationSteps}
                />
              </ChartErrorBoundary>
              {renderPinnedCustomReports('medications')}
            </div>
          </FeatureRoute>
        );
      case 'symptoms-reports':
        // Reached by address while Symptoms is off, it says so instead of
        // showing the report, as Medications does.
        return (
          <FeatureRoute feature="symptoms">
            <div className="space-y-6">
              <ChartErrorBoundary>
                <SymptomsReport startDate={startDate} endDate={endDate} />
              </ChartErrorBoundary>
              {renderPinnedCustomReports('symptoms')}
            </div>
          </FeatureRoute>
        );
      default:
        return null;
    }
  };

  // "All time" is offered on Measurements only: it starts at the first measurement,
  // which says nothing about when the other reports' records begin.
  const { data: firstMeasurementDay = null } = useFirstMeasurementDay(
    activeUserId ?? undefined,
    activeTab === 'measurements'
  );

  return (
    <div className="space-y-10">
      {startDate && endDate ? (
        <ReportsControls
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={handleStartDateChange}
          onEndDateChange={handleEndDateChange}
          activeTab={activeTab}
          onTabChange={handleTabChange}
          showDateRange={activeTab !== 'compare'}
          action={
            <>
              <DoctorReportButton />
              <YearInReviewButton />
              <ReportsShareMenu />
            </>
          }
          allTimeStart={
            activeTab === 'measurements' ? firstMeasurementDay : null
          }
        />
      ) : (
        <div>
          {t('reports.loadingDateControls', 'Loading date controls...')}
        </div>
      )}
      {activeTab === 'compare' ? (
        // Compare keeps its own range and queries, so it never waits on the other tabs.
        <div className="w-full animate-in fade-in duration-500">
          <ChartErrorBoundary>
            <CompareReport />
          </ChartErrorBoundary>
        </div>
      ) : activeTab === 'custom' ? (
        // Saved reports load their own data over this page's range, so they never wait either.
        <div className="w-full animate-in fade-in duration-500">
          <ChartErrorBoundary>
            <CustomReportsTab startDate={startDate} endDate={endDate} />
          </ChartErrorBoundary>
        </div>
      ) : loading ||
        (activeTab === 'charts' &&
          (averages.pending || goalDataLoading || goalDataIsPlaceholder)) ? (
        <div>{t('reports.loadingReports', 'Loading reports...')}</div>
      ) : (
        <div className="w-full animate-in fade-in duration-500">
          {renderActiveContent()}
        </div>
      )}
    </div>
  );
};

export default Reports;
