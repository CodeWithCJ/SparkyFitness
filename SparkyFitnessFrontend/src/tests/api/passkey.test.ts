import {
  addPasskey,
  PasskeyFreshSessionError,
  reauthenticateWithPassword,
} from '@/api/Settings/passkey';
import { authClient } from '@/lib/auth-client';

jest.mock('@/lib/auth-client', () => ({
  authClient: {
    passkey: { addPasskey: jest.fn() },
    signIn: { email: jest.fn(), passkey: jest.fn() },
  },
}));

const client = authClient as unknown as {
  passkey: { addPasskey: jest.Mock };
  signIn: { email: jest.Mock };
};

describe('passkey api', () => {
  beforeEach(() => jest.clearAllMocks());

  it('maps a 403 (session not fresh) to PasskeyFreshSessionError', async () => {
    client.passkey.addPasskey.mockResolvedValue({
      data: null,
      error: { status: 403, code: 'SESSION_NOT_FRESH', message: 'Forbidden' },
    });
    await expect(addPasskey('laptop')).rejects.toBeInstanceOf(
      PasskeyFreshSessionError
    );
  });

  it('keeps another 403, such as an untrusted origin, as its own error', async () => {
    const error = { status: 403, code: 'INVALID_ORIGIN', message: 'Invalid' };
    client.passkey.addPasskey.mockResolvedValue({ data: null, error });
    await expect(addPasskey()).rejects.toBe(error);
  });

  it('passes other errors through unchanged', async () => {
    const error = { status: 500, message: 'boom' };
    client.passkey.addPasskey.mockResolvedValue({ data: null, error });
    await expect(addPasskey()).rejects.toBe(error);
  });

  it('re-authenticates with the password', async () => {
    client.signIn.email.mockResolvedValue({ data: { user: {} }, error: null });
    await expect(reauthenticateWithPassword('a@b.c', 'pw')).resolves.toBe('ok');
    expect(client.signIn.email).toHaveBeenCalledWith({
      email: 'a@b.c',
      password: 'pw',
    });
  });

  it('asks for a full sign-in when two-factor is required', async () => {
    client.signIn.email.mockResolvedValue({
      data: { twoFactorRedirect: true },
      error: null,
    });
    await expect(reauthenticateWithPassword('a@b.c', 'pw')).resolves.toBe(
      'needs_full_sign_in'
    );
  });

  it('throws the server message for a wrong password', async () => {
    client.signIn.email.mockResolvedValue({
      data: null,
      error: { status: 401, message: 'Invalid email or password' },
    });
    await expect(reauthenticateWithPassword('a@b.c', 'bad')).rejects.toThrow(
      'Invalid email or password'
    );
  });
});
