import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import UserManagement from '@/pages/Admin/UserManagement';
import { renderWithClient } from '../test-utils';

// The bulk delete keeps the signed-in administrator out of its targets.
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'admin-1' } }),
}));

const mutate = jest.fn();
const mutateAsync = jest.fn();
const mutation = { mutate, mutateAsync, isPending: false };

jest.mock('@/hooks/Admin/useUsers', () => ({
  useUsers: () => ({
    data: [
      {
        id: 'user-1',
        full_name: 'Demo User',
        email: 'demo@example.com',
        is_admin: false,
        is_active: true,
        created_at: '2026-01-01T10:00:00Z',
        last_login: '2026-01-02T10:00:00Z',
        totp_enabled: false,
        email_mfa_enabled: false,
      },
    ],
    isLoading: false,
    isError: false,
  }),
  useUpdateUserFullName: () => mutation,
  useDeleteUser: () => mutation,
  useResetUserPassword: () => mutation,
  useUpdateUserStatus: () => mutation,
  useUpdateUserRole: () => mutation,
  useResetUserMfa: () => mutation,
  useSeedSampleData: () => mutation,
  useRemoveSampleData: () => mutation,
}));

const useAuthSettings = jest.fn();
jest.mock('@/hooks/Auth/useAuth', () => ({
  useAuthSettings: () => useAuthSettings(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (
      key: string,
      fallbackOrOptions?: string | { defaultValue?: string },
      options?: { defaultValue?: string }
    ) => {
      if (typeof fallbackOrOptions === 'string') return fallbackOrOptions;
      const fallback = options?.defaultValue ?? fallbackOrOptions?.defaultValue;
      return fallback ?? key;
    },
  }),
}));

const openList = async () => {
  renderWithClient(<UserManagement />);
  fireEvent.click(screen.getByRole('button', { name: /User Management/ }));
  await waitFor(() =>
    expect(screen.getByText('Demo User')).toBeInTheDocument()
  );
};

const rowButtonCount = () =>
  within(screen.getByRole('row', { name: /Demo User/ })).getAllByRole('button')
    .length;

describe('UserManagement sample data tools', () => {
  beforeEach(() => {
    mutate.mockClear();
    mutateAsync.mockClear();
  });

  it('hides the sample data tools when the server is not in demo mode', async () => {
    useAuthSettings.mockReturnValue({ data: { demo_mode: false } });

    await openList();

    expect(rowButtonCount()).toBe(3);
    expect(screen.queryByText('Reset sample data')).not.toBeInTheDocument();
    expect(screen.queryByText('Remove sample data')).not.toBeInTheDocument();
  });

  it('offers the sample data tools in demo mode', async () => {
    useAuthSettings.mockReturnValue({ data: { demo_mode: true } });

    await openList();

    expect(rowButtonCount()).toBe(5);

    fireEvent.click(
      within(screen.getByRole('row', { name: /Demo User/ })).getByRole(
        'checkbox'
      )
    );
    await waitFor(() =>
      expect(screen.getByText('Reset sample data')).toBeInTheDocument()
    );
    expect(screen.getByText('Remove sample data')).toBeInTheDocument();
  });
});
