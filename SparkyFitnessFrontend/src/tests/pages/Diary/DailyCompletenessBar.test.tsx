import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { DailyCompletenessCategoryState } from '@workspace/shared';
import DailyCompletenessBar from '@/pages/Diary/DailyCompletenessBar';

const mockSetMutate = jest.fn();
const mockClearMutate = jest.fn();
let mockStates: DailyCompletenessCategoryState[] | undefined;
let mockLoading = false;
let mockCanWrite = true;

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    hasWritePermission: () => mockCanWrite,
  }),
}));

jest.mock('@/hooks/useDailyCompleteness', () => ({
  useDailyCompleteness: () => ({ data: mockStates, isLoading: mockLoading }),
  useSetDailyCompletenessMutation: () => ({
    mutate: mockSetMutate,
    isPending: false,
    variables: undefined,
  }),
  useClearDailyCompletenessMutation: () => ({
    mutate: mockClearMutate,
    isPending: false,
    variables: undefined,
  }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const allStates = (
  overrides: Partial<
    Record<
      DailyCompletenessCategoryState['category'],
      DailyCompletenessCategoryState
    >
  >
): DailyCompletenessCategoryState[] => [
  overrides.food ?? {
    category: 'food',
    explicitStatus: null,
    derivedHasEntries: false,
  },
  overrides.drinks ?? {
    category: 'drinks',
    explicitStatus: null,
    derivedHasEntries: false,
  },
  overrides.medication ?? {
    category: 'medication',
    explicitStatus: null,
    derivedHasEntries: false,
  },
  overrides.supplements ?? {
    category: 'supplements',
    explicitStatus: null,
    derivedHasEntries: false,
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockStates = undefined;
  mockLoading = false;
  mockCanWrite = true;
});

describe('DailyCompletenessBar', () => {
  it('renders four pills with derived and explicit states', () => {
    mockStates = allStates({
      food: {
        category: 'food',
        explicitStatus: 'complete',
        derivedHasEntries: true,
      },
      drinks: {
        category: 'drinks',
        explicitStatus: null,
        derivedHasEntries: true,
      },
      medication: {
        category: 'medication',
        explicitStatus: 'complete_none',
        derivedHasEntries: false,
      },
      supplements: {
        category: 'supplements',
        explicitStatus: 'partial',
        derivedHasEntries: false,
      },
    });
    render(<DailyCompletenessBar date="2026-12-15" />);

    const food = screen.getByTestId('completeness-pill-food');
    expect(food).toHaveAttribute('data-status', 'complete');
    expect(food).toHaveAccessibleName(/Food: Complete/);
    expect(screen.getByTestId('completeness-pill-drinks')).toHaveAttribute(
      'data-status',
      'unconfirmed-logged'
    );
    const medication = screen.getByTestId('completeness-pill-medication');
    expect(medication).toHaveAttribute('data-status', 'complete_none');
    expect(medication).toHaveTextContent('None');
    expect(medication).toHaveAccessibleName(/None today/);
    const supplements = screen.getByTestId('completeness-pill-supplements');
    expect(supplements).toHaveAttribute('data-status', 'partial');
    expect(supplements).toHaveTextContent('Partial');
  });

  it('shows unconfirmed empty pills and fills null status when data is missing', () => {
    render(<DailyCompletenessBar date="2026-12-15" />);
    expect(screen.getByTestId('completeness-pill-food')).toHaveAttribute(
      'data-status',
      'unconfirmed-empty'
    );
    expect(screen.getByTestId('completeness-pill-food')).toHaveAccessibleName(
      /nothing logged/
    );
  });

  it('advances through statuses in one click and clears the override', () => {
    const date = '2026-12-15';
    const cases: Array<{
      explicitStatus: DailyCompletenessCategoryState['explicitStatus'];
      expectSet?: string;
      expectClear?: boolean;
    }> = [
      { explicitStatus: null, expectSet: 'complete' },
      { explicitStatus: 'complete', expectSet: 'complete_none' },
      { explicitStatus: 'complete_none', expectSet: 'partial' },
      { explicitStatus: 'partial', expectClear: true },
    ];

    cases.forEach((testCase) => {
      jest.clearAllMocks();
      mockStates = allStates({
        food: {
          category: 'food',
          explicitStatus: testCase.explicitStatus,
          derivedHasEntries: false,
        },
      });
      const { unmount } = render(<DailyCompletenessBar date={date} />);
      fireEvent.click(screen.getByTestId('completeness-pill-food'));
      if (testCase.expectSet) {
        expect(mockSetMutate).toHaveBeenCalledWith({
          entryDate: date,
          category: 'food',
          status: testCase.expectSet,
        });
        expect(mockClearMutate).not.toHaveBeenCalled();
      } else {
        expect(mockClearMutate).toHaveBeenCalledWith({
          entryDate: date,
          category: 'food',
        });
        expect(mockSetMutate).not.toHaveBeenCalled();
      }
      unmount();
    });
  });

  it('disables pills while loading', () => {
    mockLoading = true;
    mockStates = undefined;
    render(<DailyCompletenessBar date="2026-12-15" />);
    const food = screen.getByTestId('completeness-pill-food');
    expect(food).toBeDisabled();
    fireEvent.click(food);
    expect(mockSetMutate).not.toHaveBeenCalled();
  });

  it('disables pills and ignores clicks when the active profile is read-only', () => {
    mockCanWrite = false;
    mockStates = allStates({});
    render(<DailyCompletenessBar date="2026-12-15" />);
    const food = screen.getByTestId('completeness-pill-food');
    expect(food).toBeDisabled();
    expect(food).toHaveAccessibleName('Food: Unconfirmed — nothing logged');
    fireEvent.click(food);
    expect(mockSetMutate).not.toHaveBeenCalled();
    expect(mockClearMutate).not.toHaveBeenCalled();
  });
});
