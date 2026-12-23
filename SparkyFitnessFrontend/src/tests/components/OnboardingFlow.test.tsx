import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import OnBoarding from '@/components/Onboarding/OnBoarding';

const mockChoices = jest.fn();
const mockProviders = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { activeUserId: 'user-1' } }),
}));
jest.mock('@/hooks/Settings/useProfile', () => ({
  useProfileQuery: () => ({ data: null, isPending: false }),
}));
jest.mock('@/hooks/Diary/useDailyProgress', () => ({
  useMostRecentWeightQuery: () => ({ data: null, isPending: false }),
  useMostRecentHeightQuery: () => ({ data: null, isPending: false }),
}));
jest.mock('@/hooks/Settings/useExternalProviderSettings', () => ({
  useExternalProvidersQuery: () => mockProviders(),
}));
jest.mock('@/hooks/Settings/useFeatureChoices', () => ({
  useFeatureChoicesQuery: () => mockChoices(),
}));
jest.mock('@/hooks/Onboarding/useOnboarding', () => ({
  useSkipOnboarding: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    weightUnit: 'kg',
    measurementUnit: 'cm',
    dateFormat: 'yyyy-MM-dd',
  }),
}));
jest.mock('@/components/ThemeToggle', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/Onboarding/PersonalPlan', () => ({
  __esModule: true,
  default: () => <p>plan</p>,
}));
// Only the order of the steps matters here, not what each one asks.
jest.mock('@/components/Onboarding/OnBoardingSteps', () => ({
  OnboardingSteps: ({
    step,
    nextStep,
  }: {
    step: number;
    nextStep: () => void;
  }) => (
    <>
      <p>step {step}</p>
      <button onClick={nextStep}>next</button>
    </>
  ),
}));

const NO_FOOD_PROVIDER = { data: [], isPending: false };
const WITH_USDA = { data: [{ provider_type: 'usda' }], isPending: false };
const LOADED = { data: { feature_choices: {} }, isPending: false };

function start() {
  jest.useFakeTimers();
  const view = render(<OnBoarding onOnboardingComplete={jest.fn()} />);
  const rerender = () =>
    view.rerender(<OnBoarding onOnboardingComplete={jest.fn()} />);
  const visited = () => {
    const steps: string[] = [];
    for (let i = 0; i < 20 && !screen.queryByText('step 13'); i++) {
      steps.push(screen.getByText(/^step /).textContent ?? '');
      fireEvent.click(screen.getByText('next'));
    }
    return steps;
  };
  const back = () => fireEvent.click(screen.getAllByRole('button')[0]!);
  return { visited, back, rerender };
}

const core = Array.from({ length: 10 }, (_, i) => `step ${i + 1}`);

describe('Onboarding step order', () => {
  beforeEach(() => {
    mockProviders.mockReturnValue(NO_FOOD_PROVIDER);
    mockChoices.mockReturnValue(LOADED);
  });
  afterEach(() => jest.useRealTimers());

  it('asks what to track after the core questions, before food sources', () => {
    const { visited } = start();
    expect(visited()).toEqual([...core, 'step 11', 'step 12']);
  });

  it('still asks what to track when a food provider exists', () => {
    mockProviders.mockReturnValue(WITH_USDA);
    const { visited, back } = start();
    expect(visited()).toEqual([...core, 'step 11']);

    act(() => jest.advanceTimersByTime(1000));
    expect(screen.getByText('plan')).toBeInTheDocument();
    back();
    expect(screen.getByText('step 11')).toBeInTheDocument();
    back();
    expect(screen.getByText('step 10')).toBeInTheDocument();
  });

  it.each([
    ['the server is older than Features', { data: null, isPending: false }],
    ['the choices failed to load', { data: undefined, isPending: false }],
  ])('leaves the tracking step out when %s', (_why, choices) => {
    mockChoices.mockReturnValue(choices);
    const { visited, back } = start();
    expect(visited()).toEqual([...core, 'step 12']);

    act(() => jest.advanceTimersByTime(1000));
    back();
    expect(screen.getByText('step 12')).toBeInTheDocument();
    back();
    expect(screen.getByText('step 10')).toBeInTheDocument();
  });

  describe('while the choices are still loading', () => {
    const LOADING = { data: undefined, isPending: true };

    it('starts, and asks what to track once they arrive', () => {
      mockChoices.mockReturnValue(LOADING);
      const { visited, rerender } = start();
      expect(screen.getByText('step 1')).toBeInTheDocument();

      mockChoices.mockReturnValue(LOADED);
      rerender();
      expect(visited()).toEqual([...core, 'step 11', 'step 12']);
    });

    it('goes on without the step, and does not add it afterwards', () => {
      mockChoices.mockReturnValue(LOADING);
      const { visited, back, rerender } = start();
      expect(visited()).toEqual([...core, 'step 12']);

      mockChoices.mockReturnValue(LOADED);
      rerender();
      act(() => jest.advanceTimersByTime(1000));
      back();
      expect(screen.getByText('step 12')).toBeInTheDocument();
      back();
      expect(screen.getByText('step 10')).toBeInTheDocument();
      fireEvent.click(screen.getByText('next'));
      expect(screen.getByText('step 12')).toBeInTheDocument();
    });

    it('keeps the step when going back to the core questions', () => {
      const { visited, back, rerender } = start();
      expect(visited()).toEqual([...core, 'step 11', 'step 12']);

      mockChoices.mockReturnValue(LOADING);
      rerender();
      act(() => jest.advanceTimersByTime(1000));
      back();
      back();
      back();
      expect(screen.getByText('step 10')).toBeInTheDocument();
      fireEvent.click(screen.getByText('next'));
      expect(screen.getByText('step 11')).toBeInTheDocument();
    });
  });
});
