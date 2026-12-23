import { randomBytes } from 'crypto';
import { apiFetch } from '../../src/services/api/apiClient';
import { ApiError } from '../../src/services/api/errors';
import {
  saveSessionToken,
  type ServerConfig,
} from '../../src/services/storage';
import {
  MfaSessionNotSavedError,
  enableEmailCodes,
  fetchMfaStatus,
  finishTotpSetup,
  startTotpSetup,
} from '../../src/services/api/mfaSetupApi';

const randomText = (length: number, alphabet: string) =>
  Array.from(
    randomBytes(length),
    (byte) => alphabet[byte % alphabet.length]
  ).join('');
// Generated per run so no fixed password or key sits in the test file.
const testPassword = randomText(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
const totpSecret = randomText(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  saveSessionToken: jest.fn(),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

const mockApiFetch = jest.mocked(apiFetch);
const mockSaveToken = jest.mocked(saveSessionToken);

const config = {
  id: 'server-1',
  url: 'https://sparky.example',
  authType: 'session',
  sessionToken: 'old-token',
} as unknown as ServerConfig;

beforeEach(() => jest.clearAllMocks());

describe('fetchMfaStatus', () => {
  it('reads a valid answer', async () => {
    mockApiFetch.mockResolvedValue({
      required: true,
      enrolled: false,
      emailCodesAvailable: true,
    });
    await expect(fetchMfaStatus()).resolves.toEqual({
      required: true,
      enrolled: false,
      emailCodesAvailable: true,
    });
    expect(mockApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: '/api/identity/mfa-status' })
    );
  });

  it('is null for something unreadable and for a server without the route', async () => {
    mockApiFetch.mockResolvedValueOnce({ nope: true });
    await expect(fetchMfaStatus()).resolves.toBeNull();
    mockApiFetch.mockRejectedValueOnce(new ApiError('missing', 404, ''));
    await expect(fetchMfaStatus()).resolves.toBeNull();
  });

  it('passes any other failure on', async () => {
    mockApiFetch.mockRejectedValue(new ApiError('down', 503, ''));
    await expect(fetchMfaStatus()).rejects.toThrow('down');
  });
});

describe('startTotpSetup', () => {
  const uri = `otpauth://totp/SparkyFitness:me%40example.com?secret=${totpSecret}&issuer=SparkyFitness`;

  it('starts the setup with the password and an app origin, for that account', async () => {
    mockApiFetch.mockResolvedValue({
      totpURI: uri,
      backupCodes: ['aaaa-1111', 'bbbb-2222'],
    });
    const setup = await startTotpSetup(testPassword, config);
    expect(setup).toEqual({
      uri,
      secret: totpSecret,
      recoveryCodes: ['aaaa-1111', 'bbbb-2222'],
    });
    expect(mockApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/auth/two-factor/enable',
        method: 'POST',
        body: { password: testPassword, method: 'totp' },
        headers: { Origin: 'sparkyfitnessmobile://' },
        logResponseBody: false,
        serverConfig: config,
      })
    );
  });

  it('refuses an answer with no usable setup', async () => {
    mockApiFetch.mockResolvedValue({ totpURI: 'otpauth://totp/x' });
    await expect(startTotpSetup('pw', config)).rejects.toThrow(
      'did not return an authenticator app setup'
    );
  });
});

describe('finishTotpSetup', () => {
  it('checks the code and keeps the new session the server issues', async () => {
    mockApiFetch.mockResolvedValue({ token: 'new-token' });
    await finishTotpSetup('123456', config);
    expect(mockApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/auth/two-factor/verify-totp',
        body: { code: '123456' },
        headers: { Origin: 'sparkyfitnessmobile://' },
        serverConfig: config,
      })
    );
    expect(mockSaveToken).toHaveBeenCalledWith('server-1', 'new-token');
  });

  it('saves nothing when no new token comes back or it is the same', async () => {
    mockApiFetch.mockResolvedValueOnce({});
    await finishTotpSetup('123456', config);
    mockApiFetch.mockResolvedValueOnce({ token: 'old-token' });
    await finishTotpSetup('123456', config);
    expect(mockSaveToken).not.toHaveBeenCalled();
  });

  it('says so when it is on but the new session could not be kept', async () => {
    mockApiFetch.mockResolvedValue({ token: 'new-token' });
    mockSaveToken.mockRejectedValue(new Error('keychain locked'));
    await expect(finishTotpSetup('123456', config)).rejects.toBeInstanceOf(
      MfaSessionNotSavedError
    );
  });

  it('lets a wrong code through as the server error', async () => {
    mockApiFetch.mockRejectedValue(
      new ApiError('bad', 401, JSON.stringify({ message: 'Invalid code' }))
    );
    await expect(finishTotpSetup('000000', config)).rejects.toBeInstanceOf(
      ApiError
    );
    expect(mockSaveToken).not.toHaveBeenCalled();
  });
});

describe('enableEmailCodes', () => {
  it('turns email codes on for that account', async () => {
    mockApiFetch.mockResolvedValue({});
    await enableEmailCodes(config);
    expect(mockApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/identity/mfa/email-toggle',
        method: 'POST',
        body: { enabled: true },
        serverConfig: config,
      })
    );
  });
});
