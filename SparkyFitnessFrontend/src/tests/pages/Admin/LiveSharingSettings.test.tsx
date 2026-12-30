import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { LiveSharingSettings } from '@/pages/Admin/LiveSharingSettings';
import { useSettings, useUpdateSettings } from '@/hooks/Admin/useSettings';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/hooks/Admin/useSettings', () => ({
  useSettings: jest.fn(),
  useUpdateSettings: jest.fn(),
}));

const updateSettings = jest.fn();

function renderWith(settings: Record<string, unknown>) {
  jest.mocked(useSettings).mockReturnValue({
    data: {
      enable_email_password_login: true,
      is_oidc_active: false,
      is_mfa_mandatory: false,
      allow_openfoodfacts_contributions: false,
      ...settings,
    },
    isLoading: false,
  } as unknown as ReturnType<typeof useSettings>);
  jest.mocked(useUpdateSettings).mockReturnValue({
    mutate: updateSettings,
    isPending: false,
  } as unknown as ReturnType<typeof useUpdateSettings>);
  render(<LiveSharingSettings />);
  // Folded up until it is opened.
  expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: /Live location sharing/ })
  );
  return screen.getByRole('switch', {
    name: 'Allow live location links on this server',
  });
}

describe('LiveSharingSettings', () => {
  afterEach(() => jest.clearAllMocks());

  it('turns live sharing off for the whole server, keeping the other settings', () => {
    const toggle = renderWith({ enable_live_sharing: true });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        enable_live_sharing: false,
        enable_email_password_login: true,
      })
    );
  });

  it('shows the switch as on when the server does not report it (the default)', () => {
    expect(renderWith({})).toBeChecked();
  });

  it('turns live sharing back on', () => {
    fireEvent.click(renderWith({ enable_live_sharing: false }));
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ enable_live_sharing: true })
    );
  });
});
