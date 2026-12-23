import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FitbitCallback from '@/pages/Integrations/FitbitCallback';
import GoogleHealthCallback from '@/pages/Integrations/GoogleHealthCallback';
import PolarCallback from '@/pages/Integrations/PolarCallback';
import StravaCallback from '@/pages/Integrations/StravaCallback';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const mockLink = jest.fn();
jest.mock('@/hooks/Integrations/useIntegrations', () => ({
  useLinkFitbitMutation: () => ({ mutateAsync: mockLink }),
  useLinkGoogleHealthMutation: () => ({ mutateAsync: mockLink }),
  usePolarFlowMutation: () => ({ mutateAsync: mockLink }),
  useLinkStravaMutation: () => ({ mutateAsync: mockLink }),
}));
// A new toast function on every render, as the real hook can give.
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: jest.fn() }),
}));
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

const pages = [
  ['Fitbit', FitbitCallback],
  ['Google Health', GoogleHealthCallback],
  ['Polar', PolarCallback],
  ['Strava', StravaCallback],
] as const;

describe('OAuth callback pages', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockLink.mockReset();
    mockLink.mockResolvedValue(undefined);
    mockNavigate.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(pages)(
    '%s submits the code and state once when it re-renders',
    async (_name, Page) => {
      const route = ['/cb?code=abc&state=nonce.123'];
      const { rerender } = render(
        <MemoryRouter initialEntries={route}>
          <Page />
        </MemoryRouter>
      );
      rerender(
        <MemoryRouter initialEntries={route}>
          <Page />
        </MemoryRouter>
      );
      await waitFor(() => expect(mockLink).toHaveBeenCalledTimes(1));
      expect(mockLink).toHaveBeenCalledWith({
        code: 'abc',
        state: 'nonce.123',
      });

      await act(async () => {
        jest.advanceTimersByTime(2000);
      });
      expect(mockNavigate).toHaveBeenCalledWith('/settings');
    }
  );
});
