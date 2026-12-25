import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsSearch } from '@/pages/Settings/SettingsSearch';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: false }),
}));
jest.mock('@/hooks/Auth/useOAuth', () => ({
  useOAuthAuthorizations: () => ({ data: { enabled: false } }),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({ isShown: () => true }),
}));

jest.mock('@/hooks/Fasting/useFasting', () => ({
  useFastingPreferences: () => ({ data: undefined }),
}));
jest.mock('@/hooks/AI/useAIServiceSettings', () => ({
  useAIServices: () => ({ data: [] }),
}));
jest.mock('@/hooks/useCycle', () => ({
  useCycleSettings: () => ({ data: undefined }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    calorieGoalAdjustmentMode: 'dynamic',
    goalModeCalculationMethod: 'manual',
  }),
}));
jest.mock('@/utils/guidedWorkoutPreferences', () => ({
  useGuidedWorkoutPreferences: () => ({ enabled: false }),
}));

const type = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), {
    target: { value: text },
  });

describe('SettingsSearch', () => {
  beforeEach(() => mockNavigate.mockClear());

  it('opens the section holding a result and names the setting', () => {
    render(<SettingsSearch />);
    type('passkey');
    fireEvent.click(screen.getByRole('button', { name: /^Passkeys/ }));

    expect(mockNavigate).toHaveBeenCalledWith(
      '/settings?section=account-security',
      { state: { settingsJump: { anchor: 'passkeys' } } }
    );
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('says when nothing matches', () => {
    render(<SettingsSearch />);
    type('zzzz');
    expect(screen.getByText('No settings found')).toBeTruthy();
  });
});
