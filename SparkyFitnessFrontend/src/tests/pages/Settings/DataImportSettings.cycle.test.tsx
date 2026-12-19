import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { DataImportSettings } from '@/pages/Settings/DataImportSettings';
import { setWebFeatureChoices } from '@/tests/mocks/webFeatures';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
let mockCycleEnabled = true;
jest.mock('@/hooks/useCycle', () => ({
  useCycleSettings: () => ({ data: { enabled: mockCycleEnabled } }),
  useSetCycleEnabledMutation: () => ({ mutate: () => {}, isPending: false }),
  useImportCycleHistoryMutation: () => ({
    mutate: jest.fn(),
    reset: jest.fn(),
    isPending: false,
    isError: false,
  }),
}));
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock('@/hooks/ClinicalRecords/useClinicalRecords', () => ({
  invalidateClinicalRecords: jest.fn(),
}));
jest.mock('@/hooks/Foods/useFoods', () => ({
  useImportCsvMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useImportFoodDiaryCsvMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/hooks/Exercises/useExercises', () => ({
  useImportExercisesJsonMutation: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/pages/Settings/ClinicalRecordImportDialog', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Foods/FoodImportFromCSV', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Diary/FoodDiaryImportCSV', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/CheckIn/HealthDataImportCSV', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Exercises/ExerciseEntryHistoryImportCSV', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Exercises/ExerciseImportFit', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/pages/Exercises/ExerciseImportCSV', () => ({
  __esModule: true,
  default: () => null,
}));

const cycleCard = () => screen.queryByText('Period History (Flo or CSV)');

describe('Data Import: period history card (#1819)', () => {
  beforeEach(() => {
    mockCycleEnabled = true;
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('is offered while cycle tracking is on', () => {
    render(<DataImportSettings />);
    expect(cycleCard()).toBeInTheDocument();
  });

  it('is left out while cycle tracking is off', () => {
    mockCycleEnabled = false;
    render(<DataImportSettings />);
    expect(cycleCard()).not.toBeInTheDocument();
  });

  it('is left out for someone acting for the owner', () => {
    mockActingOnBehalf = true;
    render(<DataImportSettings />);
    expect(cycleCard()).not.toBeInTheDocument();
  });
});
