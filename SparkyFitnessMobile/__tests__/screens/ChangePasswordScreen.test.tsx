import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import ChangePasswordScreen from '../../src/screens/ChangePasswordScreen';
import { initializeI18n } from '../../src/localization/i18n';
import {
  PasswordChangedSessionNotSavedError,
  changePassword,
  notifySessionExpired,
} from '../../src/services/api/authService';
import { getActiveServerConfig } from '../../src/services/storage';
import type { ServerConfig } from '../../src/services/storage';

const mockToastShow = jest.fn();

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: { show: (...args: unknown[]) => mockToastShow(...args) },
}));

jest.mock('../../src/services/api/authService', () => ({
  changePassword: jest.fn(),
  notifySessionExpired: jest.fn(),
  PasswordChangedSessionNotSavedError: class extends Error {},
}));

const mockInvalidateQueries = jest.fn();

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ invalidateQueries: mockInvalidateQueries }),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));

const mockChangePassword = changePassword as jest.MockedFunction<
  typeof changePassword
>;
const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;

const sessionConfig: ServerConfig = {
  id: 'cfg-1',
  url: 'https://my-server.com',
  apiKey: '',
  authType: 'session',
  sessionToken: 'session-1',
};

const mockGoBack = jest.fn();

function renderScreen() {
  return render(
    <ChangePasswordScreen
      navigation={{ goBack: mockGoBack } as never}
      route={{ key: 'k', name: 'ChangePassword' } as never}
    />
  );
}

function fill(
  result: ReturnType<typeof renderScreen>,
  current: string,
  next: string,
  confirm: string
) {
  fireEvent.changeText(result.getByLabelText('Current password'), current);
  fireEvent.changeText(result.getByLabelText('New password'), next);
  fireEvent.changeText(result.getByLabelText('Confirm new password'), confirm);
}

async function pressSave(result: ReturnType<typeof renderScreen>) {
  await act(async () => {
    fireEvent.press(result.getByText('Change password'));
  });
}

describe('ChangePasswordScreen', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetActiveServerConfig.mockResolvedValue(sessionConfig);
    mockChangePassword.mockResolvedValue(undefined);
  });

  it('changes the password, confirms it and goes back', async () => {
    const result = renderScreen();
    fill(result, 'old-password', 'new-password', 'new-password');
    await pressSave(result);

    expect(mockChangePassword).toHaveBeenCalledWith(
      sessionConfig,
      'old-password',
      'new-password'
    );
    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', text1: 'Password changed' })
    );
    expect(mockGoBack).toHaveBeenCalled();
    expect(mockInvalidateQueries).toHaveBeenCalledWith({
      queryKey: ['serverConfigs'],
    });
  });

  it('asks to sign in again when the password changed but the new session could not be stored', async () => {
    mockChangePassword.mockRejectedValue(
      new PasswordChangedSessionNotSavedError('SecureStore unavailable')
    );
    const result = renderScreen();
    fill(result, 'old-password', 'new-password', 'new-password');
    await pressSave(result);

    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        text1: 'Password changed',
        text2: 'Please sign in again with the new password.',
      })
    );
    expect(mockGoBack).toHaveBeenCalled();
    expect(notifySessionExpired).toHaveBeenCalledWith('cfg-1');
    expect(
      result.queryByText('The password could not be changed. Please try again.')
    ).toBeNull();
  });

  it('asks for the current password before calling the server', async () => {
    const result = renderScreen();
    fill(result, '', 'new-password', 'new-password');
    await pressSave(result);

    expect(
      result.getByText('Please enter your current password.')
    ).toBeTruthy();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('rejects a new password shorter than 8 characters', async () => {
    const result = renderScreen();
    fill(result, 'old-password', 'short', 'short');
    await pressSave(result);

    expect(
      result.getByText('The new password must be at least 8 characters.')
    ).toBeTruthy();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('rejects a confirmation that does not match', async () => {
    const result = renderScreen();
    fill(result, 'old-password', 'new-password', 'other-password');
    await pressSave(result);

    expect(result.getByText('The new passwords do not match.')).toBeTruthy();
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it('explains a wrong current password', async () => {
    mockChangePassword.mockRejectedValue(
      new Error('Invalid password (INVALID_PASSWORD)')
    );
    const result = renderScreen();
    fill(result, 'wrong-password', 'new-password', 'new-password');
    await pressSave(result);

    expect(
      result.getByText('The current password is not correct.')
    ).toBeTruthy();
    expect(mockGoBack).not.toHaveBeenCalled();
  });

  it('explains an account that has no password', async () => {
    mockChangePassword.mockRejectedValue(
      new Error('Credential account not found (CREDENTIAL_ACCOUNT_NOT_FOUND)')
    );
    const result = renderScreen();
    fill(result, 'any-password', 'new-password', 'new-password');
    await pressSave(result);

    expect(
      result.getByText(
        'This account has no password yet. It signs in another way, for example with SSO or a passkey.'
      )
    ).toBeTruthy();
  });
});
