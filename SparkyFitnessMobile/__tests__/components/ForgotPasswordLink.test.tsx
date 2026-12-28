import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';
import ForgotPasswordLink from '../../src/components/ForgotPasswordLink';
import { requestPasswordReset } from '../../src/services/api/authService';
import { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/api/authService', () => ({
  requestPasswordReset: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockRequestPasswordReset = requestPasswordReset as jest.MockedFunction<
  typeof requestPasswordReset
>;

const SENT_PREFIX = 'If an account exists for';

function renderLink() {
  return render(
    <ForgotPasswordLink
      serverUrl="https://my-server.com"
      initialEmail="first@example.com"
      proxyHeaders={{ 'CF-Access-Client-Id': 'form-id' }}
    />
  );
}

describe('ForgotPasswordLink', () => {
  beforeAll(async () => {
    await initializeI18n('en');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the reset request with the given proxy headers', async () => {
    mockRequestPasswordReset.mockResolvedValue(undefined);
    const result = renderLink();

    fireEvent.press(result.getByText('Forgot password?'));
    await act(async () => {
      fireEvent.press(result.getByText('Send reset link'));
    });

    expect(mockRequestPasswordReset).toHaveBeenCalledWith(
      'https://my-server.com',
      'first@example.com',
      { 'CF-Access-Client-Id': 'form-id' }
    );
  });

  it('confirms the address that was sent, even if the field changed meanwhile', async () => {
    let resolve: () => void = () => {};
    mockRequestPasswordReset.mockImplementation(
      () => new Promise<void>((r) => (resolve = r))
    );
    const result = renderLink();

    fireEvent.press(result.getByText('Forgot password?'));
    await act(async () => {
      fireEvent.press(result.getByText('Send reset link'));
    });
    fireEvent.changeText(
      result.getByDisplayValue('first@example.com'),
      'second@example.com'
    );
    await act(async () => {
      resolve();
    });

    expect(
      result.getByText(new RegExp(`${SENT_PREFIX} first@example\\.com`))
    ).toBeTruthy();
  });

  it('ignores a request that finishes after the screen was closed', async () => {
    let resolve: () => void = () => {};
    mockRequestPasswordReset.mockImplementation(
      () => new Promise<void>((r) => (resolve = r))
    );
    const result = renderLink();

    fireEvent.press(result.getByText('Forgot password?'));
    await act(async () => {
      fireEvent.press(result.getByText('Send reset link'));
    });
    fireEvent.press(result.getByLabelText('Back'));
    fireEvent.press(result.getByText('Forgot password?'));
    await act(async () => {
      resolve();
    });

    expect(result.queryByText(new RegExp(SENT_PREFIX))).toBeNull();
    expect(result.getByText('Send reset link')).toBeTruthy();
  });
});
