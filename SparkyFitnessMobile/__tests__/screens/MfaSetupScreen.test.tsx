import { randomBytes } from 'crypto';
import React from 'react';
import { Linking } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import Toast from 'react-native-toast-message';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import MfaSetupScreen from '../../src/screens/MfaSetupScreen';
import {
  MfaSessionNotSavedError,
  enableEmailCodes,
  fetchMfaStatus,
  finishTotpSetup,
  startTotpSetup,
} from '../../src/services/api/mfaSetupApi';
import { ApiError } from '../../src/services/api/errors';
import { initializeI18n } from '../../src/localization/i18n';

const randomText = (length: number, alphabet: string) =>
  Array.from(
    randomBytes(length),
    (byte) => alphabet[byte % alphabet.length]
  ).join('');
// Generated per run so no fixed password or key sits in the test file.
const testPassword = randomText(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
const totpSecret = randomText(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');

jest.mock('../../src/services/api/mfaSetupApi', () => {
  class MfaSessionNotSavedError extends Error {}
  return {
    MfaSessionNotSavedError,
    startTotpSetup: jest.fn(),
    finishTotpSetup: jest.fn(),
    enableEmailCodes: jest.fn(),
    fetchMfaStatus: jest.fn(),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const config = {
  id: 'server-1',
  url: 'https://sparky.example/',
  authType: 'session',
} as never;
const setup = {
  uri: `otpauth://totp/SparkyFitness:me?secret=${totpSecret}`,
  secret: totpSecret,
  recoveryCodes: ['aaaa-1111', 'bbbb-2222'],
};

const mockStart = jest.mocked(startTotpSetup);
const mockFinish = jest.mocked(finishTotpSetup);
const mockEmail = jest.mocked(enableEmailCodes);
const mockStatus = jest.mocked(fetchMfaStatus);

function renderScreen(emailCodesAvailable = false) {
  const onDone = jest.fn();
  render(
    <MfaSetupScreen
      status={{ required: true, enrolled: false, emailCodesAvailable }}
      serverConfig={config}
      onDone={onDone}
    />
  );
  return { onDone };
}

async function reachAuthenticatorStep() {
  fireEvent.changeText(
    screen.getByPlaceholderText('Your account password'),
    testPassword
  );
  fireEvent.press(screen.getByText('Set up an authenticator app'));
  await screen.findByText('Open authenticator app');
}

beforeAll(async () => {
  await initializeI18n();
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});

describe('MfaSetupScreen', () => {
  it('asks for the password first, and offers email codes only when the server can send them', () => {
    renderScreen(false);
    expect(screen.getByText('Set up two-step sign-in')).toBeTruthy();
    expect(screen.queryByText('Use email codes instead')).toBeNull();
  });

  it('does not start without a password', () => {
    renderScreen();
    fireEvent.press(screen.getByText('Set up an authenticator app'));
    expect(mockStart).not.toHaveBeenCalled();
  });

  it('carries on once it has been set up on the website', async () => {
    mockStatus.mockResolvedValue({
      required: true,
      enrolled: true,
      emailCodesAvailable: false,
    });
    const { onDone } = renderScreen();
    fireEvent.press(screen.getByText("I've set it up on the website"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('says so when the website setup is not done yet', async () => {
    mockStatus.mockResolvedValue({
      required: true,
      enrolled: false,
      emailCodesAvailable: false,
    });
    const { onDone } = renderScreen();
    fireEvent.press(screen.getByText("I've set it up on the website"));
    expect(
      await screen.findByText(
        'Two-step sign-in is not set up on this account yet.'
      )
    ).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('turns on email codes in one step when offered', async () => {
    mockEmail.mockResolvedValue(undefined);
    const { onDone } = renderScreen(true);
    fireEvent.press(screen.getByText('Use email codes instead'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(mockEmail).toHaveBeenCalledWith(config);
  });

  it('sets up an authenticator app, shows the recovery codes, then finishes', async () => {
    mockStart.mockResolvedValue(setup);
    mockFinish.mockResolvedValue(undefined);
    const { onDone } = renderScreen();
    await reachAuthenticatorStep();
    expect(mockStart).toHaveBeenCalledWith(testPassword, config);
    expect(screen.getByText(totpSecret)).toBeTruthy();

    fireEvent.press(screen.getByText('Open authenticator app'));
    expect(Linking.openURL).toHaveBeenCalledWith(setup.uri);

    fireEvent.press(screen.getByText('Copy key'));
    expect(Clipboard.setString).toHaveBeenCalledWith(totpSecret);

    // The verify button waits for a full code.
    fireEvent.press(screen.getByText('Verify and turn on'));
    expect(mockFinish).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByPlaceholderText('000000'), '12a34-56');
    fireEvent.press(screen.getByText('Verify and turn on'));
    await screen.findByText('aaaa-1111');
    expect(mockFinish).toHaveBeenCalledWith('123456', config);
    expect(screen.getByText('bbbb-2222')).toBeTruthy();

    fireEvent.press(screen.getByText('Copy recovery codes'));
    expect(Clipboard.setString).toHaveBeenCalledWith('aaaa-1111\nbbbb-2222');

    expect(onDone).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Continue'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("shows the server's reason when the password is wrong", async () => {
    mockStart.mockRejectedValue(
      new ApiError('bad', 400, JSON.stringify({ message: 'Invalid password' }))
    );
    renderScreen();
    fireEvent.changeText(
      screen.getByPlaceholderText('Your account password'),
      'nope'
    );
    fireEvent.press(screen.getByText('Set up an authenticator app'));
    expect(await screen.findByText('Invalid password')).toBeTruthy();
    expect(screen.getByText('Set up an authenticator app')).toBeTruthy();
  });

  it('stays on the code step and explains when the code is wrong', async () => {
    mockStart.mockResolvedValue(setup);
    mockFinish.mockRejectedValue(
      new ApiError('bad', 401, JSON.stringify({ message: 'Invalid code' }))
    );
    renderScreen();
    await reachAuthenticatorStep();
    fireEvent.changeText(screen.getByPlaceholderText('000000'), '000000');
    fireEvent.press(screen.getByText('Verify and turn on'));
    expect(await screen.findByText('Invalid code')).toBeTruthy();
    expect(screen.queryByText('aaaa-1111')).toBeNull();
  });

  it('still shows the recovery codes when the new sign-in could not be kept', async () => {
    mockStart.mockResolvedValue(setup);
    mockFinish.mockRejectedValue(new MfaSessionNotSavedError('locked'));
    renderScreen();
    await reachAuthenticatorStep();
    fireEvent.changeText(screen.getByPlaceholderText('000000'), '123456');
    fireEvent.press(screen.getByText('Verify and turn on'));
    expect(await screen.findByText('aaaa-1111')).toBeTruthy();
    expect(screen.getByText(/could not keep your sign-in/)).toBeTruthy();
  });

  it('says so when no authenticator app can open the link', async () => {
    mockStart.mockResolvedValue(setup);
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    renderScreen();
    await reachAuthenticatorStep();
    fireEvent.press(screen.getByText('Open authenticator app'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: expect.stringContaining('No authenticator app was found'),
        })
      )
    );
  });

  it('can open the website instead', () => {
    renderScreen();
    fireEvent.press(screen.getByText('Set it up on the website instead'));
    expect(Linking.openURL).toHaveBeenCalledWith('https://sparky.example');
  });
});
