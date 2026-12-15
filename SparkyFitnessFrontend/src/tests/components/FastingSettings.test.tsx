import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { Accordion, AccordionItem } from '@/components/ui/accordion';
import { FastingSettings } from '@/pages/Settings/FastingSettings';
import type { UserFastingPreferences } from '@/types/fasting';
import {
  setWebFeatureChoices,
  setWebFeatureOn,
} from '@/tests/mocks/webFeatures';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
jest.mock(
  '@/hooks/Settings/useFeatureChoices',
  () => jest.requireActual('@/tests/mocks/webFeatures').featureChoicesModule
);
jest.mock(
  '@/hooks/useCycle',
  () => jest.requireActual('@/tests/mocks/webFeatures').cycleModule
);
let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'user-1',
    isActingOnBehalf: mockActingOnBehalf,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    getEnergyUnitString: () => 'kcal',
  }),
}));

const preferences: UserFastingPreferences = {
  id: 'prefs-1',
  user_id: 'user-1',
  auto_calculate: true,
  default_protocol: '16:8',
  target_fasting_hours: 16,
  target_eating_hours: 8,
  calorie_threshold: 50,
  pre_end_alert_minutes: 30,
  eating_window_alert: true,
};
const mockUseFastingPreferences = jest.fn(
  (): { data: UserFastingPreferences; [key: string]: unknown } => ({
    data: preferences,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })
);
const mockMutateAsync = jest.fn();
jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingPreferences: () => mockUseFastingPreferences(),
  useUpdateFastingPreferencesMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
}));

function renderSettings() {
  return render(
    <MemoryRouter>
      <Accordion type="multiple" defaultValue={['fasting-settings']}>
        <AccordionItem value="fasting-settings">
          <FastingSettings />
        </AccordionItem>
      </Accordion>
    </MemoryRouter>
  );
}

const form = () => screen.queryByText('Auto-Calculate Fasting from Meals');
const offLine = () =>
  screen.queryByText(
    'Fasting is turned off on this website. Your settings are kept: turn it on to change them here.'
  );

describe('Settings > Intermittent Fasting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActingOnBehalf = false;
    setWebFeatureChoices({});
  });

  it('shows the saved settings while fasting is on (or its choice is loading)', () => {
    const { unmount } = renderSettings();
    expect(form()).toBeInTheDocument();
    expect(offLine()).not.toBeInTheDocument();
    unmount();

    setWebFeatureChoices(undefined);
    renderSettings();
    expect(form()).toBeInTheDocument();
  });

  it('says fasting is off instead of the settings, and does not read them', () => {
    setWebFeatureChoices({ fasting: false });
    renderSettings();
    expect(
      screen.getByRole('button', { name: /Intermittent Fasting/ })
    ).toBeInTheDocument();
    expect(offLine()).toBeInTheDocument();
    expect(form()).not.toBeInTheDocument();
    expect(mockUseFastingPreferences).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Open Features' })).toHaveAttribute(
      'href',
      '/settings?section=features'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(setWebFeatureOn).toHaveBeenCalledWith('fasting', true);
  });

  it("shows the settings to someone acting for the owner, whatever the owner's choice", () => {
    setWebFeatureChoices({ fasting: false });
    mockActingOnBehalf = true;
    renderSettings();
    expect(form()).toBeInTheDocument();
    expect(offLine()).not.toBeInTheDocument();
  });

  describe('meal duration (#4046)', () => {
    const withPrefs = (overrides: Partial<UserFastingPreferences>) =>
      mockUseFastingPreferences.mockReturnValue({
        data: { ...preferences, ...overrides },
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });

    afterEach(() => withPrefs({}));

    it('shows the saved meal duration while automatic fasting is on', () => {
      withPrefs({ meal_duration_minutes: 30 });
      renderSettings();
      expect(screen.getByText('Meal duration')).toBeInTheDocument();
      expect(
        screen.getByRole('combobox', { name: 'Meal duration' })
      ).toHaveTextContent('30 min');
    });

    it('shows Off for a server that does not send a meal duration', () => {
      withPrefs({ meal_duration_minutes: undefined });
      renderSettings();
      expect(
        screen.getByRole('combobox', { name: 'Meal duration' })
      ).toHaveTextContent('Off');
    });

    it('hides the meal duration while automatic fasting is off', () => {
      withPrefs({ auto_calculate: false, meal_duration_minutes: 30 });
      renderSettings();
      expect(screen.queryByText('Meal duration')).not.toBeInTheDocument();
    });

    it('saves the meal duration with the other settings', async () => {
      withPrefs({ meal_duration_minutes: 45 });
      renderSettings();
      fireEvent.click(screen.getByRole('button', { name: /Save/ }));
      await waitFor(() =>
        expect(mockMutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ meal_duration_minutes: 45 })
        )
      );
    });
  });
});
