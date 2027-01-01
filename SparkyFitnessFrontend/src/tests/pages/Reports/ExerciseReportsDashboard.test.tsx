import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import ExerciseReportsDashboard from '@/pages/Reports/ExerciseReportsDashboard';
import type { ExerciseDashboardData } from '@/types/reports';
import { useActiveUser } from '@/contexts/ActiveUserContext';

jest.mock('@/contexts/ActiveUserContext');
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDateInUserTimezone: (day: string) => day,
    weightUnit: 'kg',
    distanceUnit: 'km',
    timezone: 'UTC',
    firstDayOfWeek: 0,
    convertDistance: (value: number) => value,
  }),
}));
jest.mock('@/i18n', () => ({ __esModule: true, default: { t: jest.fn() } }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

const mockNoData = () => ({ data: undefined, isLoading: false });
jest.mock('@/hooks/Reports/useReports', () => ({
  useTrainingConsistency: () => mockNoData(),
  useStrengthVolume: () => mockNoData(),
  useFitnessFatigue: () => mockNoData(),
  useRunEstimates: () => mockNoData(),
  useWorkoutDays: () => mockNoData(),
  useMuscleRecovery: () => ({
    data: undefined,
    isLoading: false,
    corrections: {},
    setCorrection: jest.fn(),
  }),
}));
jest.mock('@/hooks/Reports/useExerciseStats', () => ({
  useExerciseStatsSummary: () => mockNoData(),
  useExercisePRs: () => mockNoData(),
  useMatchedCourses: () => mockNoData(),
  useBestEfforts: () => mockNoData(),
  queryExerciseActivities: jest.fn(),
}));
jest.mock('@/hooks/Reports/useRunningTrends', () => ({
  useRunningTrends: () => mockNoData(),
}));
jest.mock('@/hooks/Reports/useVo2MaxReadings', () => ({
  useVo2MaxReadings: () => [],
}));
jest.mock('@/hooks/Reports/useZone2Trend', () => ({
  useZone2Trend: () => mockNoData(),
}));
jest.mock('@/hooks/Reports/usePaceByZone', () => ({
  usePaceByZone: () => undefined,
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => mockNoData(),
}));
jest.mock('@/hooks/Exercises/useFitnessTests', () => ({
  useFitnessTests: () => mockNoData(),
}));
jest.mock('@/hooks/Exercises/useExercises', () => ({
  useExerciseProgressQueries: () => ({
    mainQueries: [],
    comparisonQueries: [],
  }),
}));
jest.mock('@/hooks/Exercises/useExerciseSearch', () => ({
  useAvailableEquipment: () => mockNoData(),
  useAvailableExercises: () => mockNoData(),
  useAvailableMuscleGroups: () => mockNoData(),
}));
jest.mock('@/pages/Reports/Vo2MaxTrendCard', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Reports/WorkoutHeatmap', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/ExerciseCharts/ActivityHeatMap', () => ({
  ActivityHeatMap: () => <div>map of everywhere</div>,
}));
jest.mock('@/components/ExerciseCharts/ActivityTelemetryList', () => ({
  ActivityTelemetryList: () => null,
}));
jest.mock('@/components/ExerciseCharts/ExerciseReportSessionList', () => ({
  ExerciseReportSessionList: () => <div>session list</div>,
}));
jest.mock('@/components/ExerciseCharts/CardioVolumeIntervalChart', () => ({
  CardioVolumeIntervalChart: () => null,
}));
jest.mock('@/components/ExerciseCharts/MatchedCoursesList', () => ({
  MatchedCoursesList: () => null,
}));
jest.mock('@/components/ExerciseCharts/ActivityInterrogationFinder', () => ({
  ActivityInterrogationFinder: () => null,
}));

const openCardio = (isActingOnBehalf: boolean) => {
  jest.mocked(useActiveUser).mockReturnValue({
    activeUserId: 'owner',
    isActingOnBehalf,
  } as ReturnType<typeof useActiveUser>);
  render(
    <ExerciseReportsDashboard
      exerciseDashboardData={
        {
          keyStats: {},
          prData: {},
          bestSetRepRange: {},
          exerciseEntries: [],
          prProgressionData: {},
          setPerformanceData: {},
        } as unknown as ExerciseDashboardData
      }
      startDate="2026-12-01"
      endDate="2026-12-30"
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Cardio/ }));
};

describe('ExerciseReportsDashboard activity map', () => {
  beforeAll(() => {
    window.matchMedia = jest.fn().mockReturnValue({
      matches: true,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    });
  });

  it('shows people the map of their own activities', () => {
    openCardio(false);
    expect(screen.getByText('session list')).toBeInTheDocument();
    expect(screen.getByText('map of everywhere')).toBeInTheDocument();
  });

  it('never shows it to someone acting for them', () => {
    openCardio(true);
    expect(screen.getByText('session list')).toBeInTheDocument();
    expect(screen.queryByText('map of everywhere')).not.toBeInTheDocument();
  });
});
