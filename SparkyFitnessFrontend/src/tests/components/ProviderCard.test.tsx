import { screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { apiCall } from '@/api/api';
import { ProviderCard } from '@/pages/Settings/ProviderCard';
import type { ExternalDataProvider } from '@/pages/Settings/ExternalProviderSettings';
import { renderWithClient } from '../test-utils';

jest.mock('@/api/api', () => ({
  apiCall: jest.fn(),
}));

jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: false }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1', activeUserId: 'user-1' } }),
}));

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    defaultFoodDataProviderId: null,
    setDefaultFoodDataProviderId: jest.fn(),
    defaultBarcodeProviderId: null,
    setDefaultBarcodeProviderId: jest.fn(),
    saveAllPreferences: jest.fn(),
  }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const lastSync = '2026-10-19T08:00:00Z';
const tokenExpires = '2026-10-20T08:00:00Z';

const linkedProvider = (
  providerType: string,
  fields: Partial<ExternalDataProvider>
): ExternalDataProvider => ({
  id: `${providerType}-1`,
  provider_name: providerType,
  provider_type: providerType,
  app_id: null,
  app_key: null,
  is_active: true,
  base_url: null,
  visibility: 'private',
  has_token: true,
  ...fields,
});

const renderCard = (provider: ExternalDataProvider) =>
  renderWithClient(
    <ProviderCard
      provider={provider}
      isLoading={false}
      startEditing={jest.fn()}
    />
  );

const renderAdminCard = (provider: ExternalDataProvider) =>
  renderWithClient(
    <ProviderCard
      provider={provider}
      isLoading={false}
      startEditing={jest.fn()}
      isAdminMode={true}
    />
  );

describe('ProviderCard BLS catalog admin', () => {
  const blsStatusResponse = (isRunning: boolean) => ({
    import: {
      userId: 'admin-1',
      isRunning,
      status: isRunning ? 'running' : 'idle',
      progress: isRunning ? 42 : 0,
      total: isRunning ? 100 : 0,
      processed: isRunning ? 42 : 0,
      imported: isRunning ? 40 : 0,
      updated: isRunning ? 2 : 0,
    },
    catalog: null,
  });

  const mockBlsStatus = (isRunning: boolean) => {
    jest.mocked(apiCall).mockImplementation(async (endpoint) => {
      if (endpoint === '/foods/bls/status') {
        return blsStatusResponse(isRunning);
      }
      return [];
    });
  };

  beforeEach(() => {
    mockBlsStatus(false);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows the bulk import button for the bls provider in admin mode', () => {
    renderAdminCard(
      linkedProvider('bls', {
        provider_name: 'German Nutrient Database (BLS)',
        is_public: true,
      })
    );

    expect(screen.getByText('Bulk Import / Sync')).toBeInTheDocument();
  });

  it('shows the live progress while a bls import is running', async () => {
    mockBlsStatus(true);

    renderAdminCard(
      linkedProvider('bls', {
        provider_name: 'German Nutrient Database (BLS)',
        is_public: true,
      })
    );

    expect(await screen.findByText('Importing (42%)...')).toBeInTheDocument();
    expect(
      await screen.findByText('Importing catalog: 42 / 100 foods')
    ).toBeInTheDocument();
  });

  it('shows no 0% while a streamed bls import does not know its total yet', async () => {
    // The server learns the row count only when the sheet stream ends, so a
    // running import reports total 0 and progress 0 until the final save.
    jest.mocked(apiCall).mockImplementation(async (endpoint) => {
      if (endpoint === '/foods/bls/status') {
        const response = blsStatusResponse(true);
        return {
          ...response,
          import: { ...response.import, progress: 0, total: 0 },
        };
      }
      return [];
    });

    renderAdminCard(
      linkedProvider('bls', {
        provider_name: 'German Nutrient Database (BLS)',
        is_public: true,
      })
    );

    expect(
      await screen.findByText('Importing catalog: 42 foods processed')
    ).toBeInTheDocument();
    expect(screen.getByText('Importing...')).toBeInTheDocument();
    expect(screen.queryByText('Importing (0%)...')).not.toBeInTheDocument();
  });

  it('hides the bulk import button outside admin mode', () => {
    renderCard(
      linkedProvider('bls', {
        provider_name: 'German Nutrient Database (BLS)',
        is_public: true,
      })
    );

    expect(screen.queryByText('Bulk Import / Sync')).not.toBeInTheDocument();
  });
});

describe('ProviderCard token expiry', () => {
  beforeEach(() => {
    jest.mocked(apiCall).mockResolvedValue([]);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // These providers refresh their access tokens on their own, so the short
  // expiry made users think the connection was about to end (e.g. Garmin's 1 day).
  it.each([
    [
      'garmin',
      {
        garmin_last_status_check: lastSync,
        garmin_token_expires: tokenExpires,
      },
    ],
    [
      'withings',
      { withings_last_sync_at: lastSync, withings_token_expires: tokenExpires },
    ],
    [
      'fitbit',
      { fitbit_last_sync_at: lastSync, fitbit_token_expires: tokenExpires },
    ],
    ['oura', { oura_last_sync_at: lastSync, oura_token_expires: tokenExpires }],
    [
      'dexcom',
      { dexcom_last_sync_at: lastSync, dexcom_token_expires: tokenExpires },
    ],
    [
      'strava',
      { strava_last_sync_at: lastSync, strava_token_expires: tokenExpires },
    ],
    [
      'coros_mcp',
      { coros_last_sync_at: lastSync, coros_token_expires: tokenExpires },
    ],
  ] as const)('hides the self-refreshing %s token expiry', (type, fields) => {
    renderCard(linkedProvider(type, fields));

    expect(screen.getByText(/Last Sync:/)).toBeInTheDocument();
    expect(screen.queryByText(/Token Expires:/)).not.toBeInTheDocument();
  });

  it('says a Garmin account that never synced has never synced', () => {
    renderCard(linkedProvider('garmin', { garmin_last_status_check: null }));

    expect(screen.getByText('Last Sync: never')).toBeInTheDocument();
  });

  it('shows the last Garmin sync date when there is one', () => {
    renderCard(
      linkedProvider('garmin', { garmin_last_status_check: lastSync })
    );

    expect(screen.getByText(/Last Sync:/)).not.toHaveTextContent('never');
  });

  it('shows a red notice when the Garmin service is unreachable', () => {
    renderCard(
      linkedProvider('garmin', {
        garmin_last_status_check: lastSync,
        garmin_service_reachable: false,
      })
    );

    expect(
      screen.getByText('Garmin service unreachable. Syncing is not possible.')
    ).toBeInTheDocument();
  });

  it('shows no unreachable notice while the Garmin service answers', () => {
    renderCard(
      linkedProvider('garmin', {
        garmin_last_status_check: lastSync,
        garmin_service_reachable: true,
      })
    );

    expect(
      screen.queryByText(/Garmin service unreachable/)
    ).not.toBeInTheDocument();
  });

  it.each([null, undefined])(
    'shows no unreachable notice when reachability is %s',
    (reachable) => {
      renderCard(
        linkedProvider('garmin', {
          garmin_last_status_check: lastSync,
          garmin_service_reachable: reachable,
        })
      );

      expect(
        screen.queryByText(/Garmin service unreachable/)
      ).not.toBeInTheDocument();
    }
  );

  it('tells a Personal API key connection that Garmin refused its key', () => {
    renderCard(
      linkedProvider('garmin_personal', {
        garmin_connect_status: 'linked',
        garmin_last_status_check: lastSync,
        garmin_key_refused: true,
      })
    );

    expect(
      screen.getByText(/Garmin no longer accepts this Personal API key/)
    ).toBeInTheDocument();
    expect(screen.getByText(/Last Sync:/)).toBeInTheDocument();
  });

  it('shows no refused-key notice while the key works', () => {
    renderCard(
      linkedProvider('garmin_personal', {
        garmin_connect_status: 'linked',
        garmin_last_status_check: lastSync,
        garmin_key_refused: false,
      })
    );

    expect(
      screen.queryByText(/no longer accepts this Personal API key/)
    ).not.toBeInTheDocument();
  });

  it('still shows the Polar token expiry', () => {
    renderCard(
      linkedProvider('polar', {
        polar_last_sync_at: lastSync,
        polar_token_expires: tokenExpires,
      })
    );

    expect(screen.getByText(/Token Expires:/)).toBeInTheDocument();
  });
});
