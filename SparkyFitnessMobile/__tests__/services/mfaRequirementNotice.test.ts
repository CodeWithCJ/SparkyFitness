import { Alert, Linking } from 'react-native';
import { ApiError } from '../../src/services/api/errors';
import { getActiveServerConfig } from '../../src/services/storage';
import {
  handleMfaEnrollmentRequired,
  isMfaEnrollmentRequiredError,
  resetMfaEnrollmentNotice,
} from '../../src/services/mfaRequirementNotice';

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));

const mockConfig = jest.mocked(getActiveServerConfig);

const required = () =>
  new ApiError(
    'Server error: 403',
    403,
    JSON.stringify({
      error: 'Two-step sign-in is required.',
      code: 'MFA_ENROLLMENT_REQUIRED',
    })
  );

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('MFA requirement handling', () => {
  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    resetMfaEnrollmentNotice();
    mockConfig.mockReset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('recognises only the 403 with the MFA code', () => {
    expect(isMfaEnrollmentRequiredError(required())).toBe(true);
    expect(
      isMfaEnrollmentRequiredError(
        new ApiError(
          'x',
          403,
          JSON.stringify({ error: 'Admin access required.' })
        )
      )
    ).toBe(false);
    expect(
      isMfaEnrollmentRequiredError(
        new ApiError(
          'x',
          400,
          JSON.stringify({ code: 'MFA_ENROLLMENT_REQUIRED' })
        )
      )
    ).toBe(false);
    expect(
      isMfaEnrollmentRequiredError(new ApiError('x', 403, 'not json'))
    ).toBe(false);
    expect(isMfaEnrollmentRequiredError(new Error('x'))).toBe(false);
  });

  it('asks again whether the account must set it up, when it signs in with a session (no alert)', async () => {
    mockConfig.mockResolvedValue({
      authType: 'session',
      url: 'https://s.example',
    } as never);
    const refresh = jest.fn();
    handleMfaEnrollmentRequired(required(), refresh);
    handleMfaEnrollmentRequired(required(), refresh);
    await flush();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('gives an API-key account one alert, with a way to open the website', async () => {
    mockConfig.mockResolvedValue({
      authType: 'apiKey',
      url: 'https://sparky.example/',
    } as never);
    const refresh = jest.fn();
    handleMfaEnrollmentRequired(required(), refresh);
    handleMfaEnrollmentRequired(required(), refresh);
    handleMfaEnrollmentRequired(required(), refresh);
    await flush();
    expect(refresh).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, body, buttons] = jest.mocked(Alert.alert).mock.calls[0];
    expect(title).toBe('Two-step sign-in required');
    expect(body).toContain('API key cannot set it up');
    const open = buttons?.find((b) => b.text === 'Open website');
    open?.onPress?.();
    expect(Linking.openURL).toHaveBeenCalledWith('https://sparky.example');
  });

  it('keeps the notice cooldown apart for each saved account', async () => {
    const refresh = jest.fn();
    mockConfig.mockResolvedValue({
      id: 'key-a',
      authType: 'apiKey',
      url: 'https://a.example/',
    } as never);
    handleMfaEnrollmentRequired(required(), refresh);
    await flush();
    mockConfig.mockResolvedValue({
      id: 'key-b',
      authType: 'apiKey',
      url: 'https://b.example/',
    } as never);
    handleMfaEnrollmentRequired(required(), refresh);
    await flush();
    expect(Alert.alert).toHaveBeenCalledTimes(2);
  });

  it('stays quiet for other errors', async () => {
    mockConfig.mockResolvedValue({ authType: 'session' } as never);
    const refresh = jest.fn();
    handleMfaEnrollmentRequired(new ApiError('x', 500, '{}'), refresh);
    await flush();
    expect(refresh).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
