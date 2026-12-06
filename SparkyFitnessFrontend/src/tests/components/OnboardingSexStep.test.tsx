import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { OnboardingSteps } from '@/components/Onboarding/OnBoardingSteps';
import type { OnboardingData } from '@/types/onboarding';

const mockUseCycleSettings = jest.fn();
jest.mock('@/hooks/useCycle', () => ({
  useCycleSettings: () => mockUseCycleSettings(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}));

const emptyForm: OnboardingData = {
  sex: '',
  primaryGoal: '',
  currentWeight: '',
  height: '',
  birthDate: '',
  targetWeight: '',
  activityLevel: '',
};

const renderSexStep = () =>
  render(
    <OnboardingSteps
      step={1}
      formData={emptyForm}
      setFormData={jest.fn()}
      nextStep={jest.fn()}
      weightUnit="kg"
      setLocalWeightUnit={jest.fn()}
      heightUnit="cm"
      setLocalHeightUnit={jest.fn()}
      localDateFormat="yyyy-MM-dd"
      setLocalDateFormat={jest.fn()}
    />
  );

// Finishing the onboarding as Female turns cycle tracking on only for an
// account with no cycle settings yet (#3487 step 7), so the sex step says so
// only then.
describe('Onboarding sex step: cycle tracking hint', () => {
  beforeEach(() => mockUseCycleSettings.mockReset());

  it('says that Female turns cycle tracking on when there are no cycle settings', () => {
    mockUseCycleSettings.mockReturnValue({ data: null });

    renderSexStep();

    expect(
      screen.getByText(/also turns on cycle tracking/i)
    ).toBeInTheDocument();
  });

  it.each([
    ['still loading', undefined],
    ['cycle turned off', { enabled: false, onboarded_at: null }],
    [
      'cycle already on',
      { enabled: true, onboarded_at: '2026-11-01T10:00:00Z' },
    ],
  ])('says nothing about cycle when %s', (_label, data) => {
    mockUseCycleSettings.mockReturnValue({ data });

    renderSexStep();

    expect(screen.queryByText(/cycle tracking/i)).not.toBeInTheDocument();
  });
});
