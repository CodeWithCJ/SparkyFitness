import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MfaRequirementGate from '@/components/MfaRequirementGate';
import { notifyMfaEnrollmentRequired } from '@/utils/mfaRequirement';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockUser: { id: string; twoFactorEnabled?: boolean } | null = {
  id: 'u1',
};
const mockSignOut = jest.fn();
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, signOut: mockSignOut }),
}));

let mockStatus: {
  data?: { required: boolean; enrolled: boolean; emailCodesAvailable: boolean };
  isPending: boolean;
} = { isPending: true };
const mockRefetch = jest.fn();
jest.mock('@/hooks/Auth/useAuth', () => ({
  useMfaStatusQuery: () => ({ ...mockStatus, refetch: mockRefetch }),
}));

jest.mock('@/pages/Settings/MFASettings', () => ({
  __esModule: true,
  default: ({ emailCodesAvailable }: { emailCodesAvailable: boolean }) => (
    <div>MFA setup card (email {String(emailCodesAvailable)})</div>
  ),
}));

const renderGate = () =>
  render(
    <MfaRequirementGate>
      <div>The app</div>
    </MfaRequirementGate>
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 'u1' };
});

describe('MfaRequirementGate', () => {
  it('waits for the status before showing the app to a signed-in person', () => {
    mockStatus = { isPending: true };
    renderGate();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  it('shows only the setup page while MFA is required and not set up', () => {
    mockStatus = {
      isPending: false,
      data: { required: true, enrolled: false, emailCodesAvailable: false },
    };
    renderGate();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    expect(screen.getByText('Set up two-step sign-in')).toBeInTheDocument();
    expect(
      screen.getByText('MFA setup card (email false)')
    ).toBeInTheDocument();
    screen.getByRole('button', { name: 'Sign out' }).click();
    expect(mockSignOut).toHaveBeenCalled();
  });

  it('opens the app once the person has MFA, or when it is not required', () => {
    mockStatus = {
      isPending: false,
      data: { required: true, enrolled: true, emailCodesAvailable: true },
    };
    const { rerender } = renderGate();
    expect(screen.getByText('The app')).toBeInTheDocument();

    mockStatus = {
      isPending: false,
      data: { required: false, enrolled: false, emailCodesAvailable: true },
    };
    rerender(
      <MfaRequirementGate>
        <div>The app</div>
      </MfaRequirementGate>
    );
    expect(screen.getByText('The app')).toBeInTheDocument();
  });

  it('stays on the setup page after enrolling until Continue (recovery codes are shown once)', () => {
    mockStatus = {
      isPending: false,
      data: { required: true, enrolled: false, emailCodesAvailable: true },
    };
    const { rerender } = renderGate();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();

    // Setup finishes: the status now says enrolled.
    mockStatus = {
      isPending: false,
      data: { required: true, enrolled: true, emailCodesAvailable: true },
    };
    rerender(
      <MfaRequirementGate>
        <div>The app</div>
      </MfaRequirementGate>
    );
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    expect(
      screen.getByText(/Two-step sign-in is on\. Save your recovery codes/)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByText('The app')).toBeInTheDocument();
  });

  it('opens the app when the status cannot be read (older server)', () => {
    mockStatus = { isPending: false };
    renderGate();
    expect(screen.getByText('The app')).toBeInTheDocument();
  });

  it('shows the app to someone signed out', () => {
    mockUser = null;
    mockStatus = { isPending: true };
    renderGate();
    expect(screen.getByText('The app')).toBeInTheDocument();
  });

  it('reads the status again when a call reports the requirement', () => {
    mockStatus = {
      isPending: false,
      data: { required: false, enrolled: false, emailCodesAvailable: true },
    };
    renderGate();
    mockRefetch.mockClear();
    act(() => notifyMfaEnrollmentRequired());
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });
});
