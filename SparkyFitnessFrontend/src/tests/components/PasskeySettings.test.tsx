import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import PasskeySettings from '@/pages/Settings/PasskeySettings';
import { useAuthSettings } from '@/hooks/Auth/useAuth';
import { PasskeyFreshSessionError } from '@/hooks/Settings/usePasskeys';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({ language: 'en' }),
}));
const mockAddPasskey = jest.fn();
const mockToast = jest.fn();
const mockSignOut = jest.fn();
const mockReauthPassword = jest.fn();
jest.mock('@/hooks/Settings/usePasskeys', () => {
  class FreshSessionError extends Error {}
  return {
    PasskeyFreshSessionError: FreshSessionError,
    usePasskeys: () => ({
      data: [{ id: 'pk-1', name: 'Work laptop', createdAt: '2026-09-01' }],
      isLoading: false,
    }),
    useAddPasskeyMutation: () => ({
      mutateAsync: mockAddPasskey,
      isPending: false,
    }),
    useDeletePasskeyMutation: () => ({ mutate: jest.fn() }),
    useReauthWithPasswordMutation: () => ({
      mutateAsync: (vars: unknown) => mockReauthPassword(vars),
    }),
  };
});
jest.mock('@/hooks/Auth/useAuth', () => ({ useAuthSettings: jest.fn() }));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { email: 'demo@example.com' },
    signOut: mockSignOut,
  }),
}));
jest.mock('@/lib/auth-client', () => ({
  authClient: {
    useSession: () => ({ data: { user: { email: 'demo@example.com' } } }),
  },
}));
jest.mock('@/hooks/use-toast', () => ({
  toast: (...args: unknown[]) => mockToast(...args),
}));

function withPasskeySetting(passkey?: { enabled: boolean }) {
  jest.mocked(useAuthSettings).mockReturnValue({
    data: { passkey },
  } as unknown as ReturnType<typeof useAuthSettings>);
}

describe('PasskeySettings', () => {
  it('offers adding a passkey when passkey login is enabled', () => {
    withPasskeySetting({ enabled: true });
    render(<PasskeySettings />);
    expect(
      screen.getByRole('button', { name: /Add Passkey/ })
    ).toBeInTheDocument();
  });

  it('offers adding a passkey on servers that do not report the setting', () => {
    withPasskeySetting(undefined);
    render(<PasskeySettings />);
    expect(
      screen.getByRole('button', { name: /Add Passkey/ })
    ).toBeInTheDocument();
  });

  it('hides adding a passkey but keeps existing passkeys when disabled', () => {
    withPasskeySetting({ enabled: false });
    render(<PasskeySettings />);
    expect(
      screen.queryByRole('button', { name: /Add Passkey/ })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Work laptop')).toBeInTheDocument();
  });

  describe('adding a passkey with a session older than 24 hours', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      withPasskeySetting({ enabled: true });
    });

    it('asks to sign in again instead of blaming HTTPS, then retries', async () => {
      mockAddPasskey.mockImplementationOnce(
        (_name: string, opts: { onError: (e: unknown) => void }) =>
          opts.onError(new PasskeyFreshSessionError())
      );
      mockReauthPassword.mockResolvedValue('ok');
      render(<PasskeySettings />);

      fireEvent.click(screen.getByRole('button', { name: /Add Passkey/ }));

      expect(
        await screen.findByText('Sign in again to add a passkey')
      ).toBeInTheDocument();
      expect(mockToast).not.toHaveBeenCalled();

      fireEvent.change(screen.getByLabelText('Password'), {
        target: { value: 'secret-pass' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

      await waitFor(() =>
        expect(mockReauthPassword).toHaveBeenCalledWith({
          email: 'demo@example.com',
          password: 'secret-pass',
        })
      );
      // The same request is sent again once the session is fresh.
      await waitFor(() => expect(mockAddPasskey).toHaveBeenCalledTimes(2));
    });

    it('keeps the HTTPS hint for other failures', () => {
      mockAddPasskey.mockImplementationOnce(
        (_name: string, opts: { onError: (e: unknown) => void }) =>
          opts.onError(new Error('NotAllowedError'))
      );
      render(<PasskeySettings />);

      fireEvent.click(screen.getByRole('button', { name: /Add Passkey/ }));

      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: expect.stringContaining('HTTPS or localhost'),
        })
      );
      expect(
        screen.queryByText('Sign in again to add a passkey')
      ).not.toBeInTheDocument();
    });

    it('offers a sign-out for SSO-only accounts', async () => {
      mockAddPasskey.mockImplementationOnce(
        (_name: string, opts: { onError: (e: unknown) => void }) =>
          opts.onError(new PasskeyFreshSessionError())
      );
      render(<PasskeySettings />);
      fireEvent.click(screen.getByRole('button', { name: /Add Passkey/ }));

      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Sign out and sign in again',
        })
      );
      expect(mockSignOut).toHaveBeenCalled();
    });
  });
});
