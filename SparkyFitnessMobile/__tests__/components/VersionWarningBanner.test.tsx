import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import VersionWarningBanner from '../../src/components/VersionWarningBanner';
import {
  useVersionWarning,
  versionWarning,
} from '../../src/hooks/useVersionWarning';
import { serverVersionQueryKey } from '../../src/hooks/queryKeys';
import { apiFetch } from '../../src/services/api/apiClient';
import {
  createQueryWrapper,
  createTestQueryClient,
  testServer,
} from '../hooks/queryTestUtils';

const mockServer = { activeConfig: testServer };
function Warning() {
  const warning = useVersionWarning(mockServer.activeConfig);
  return warning && <VersionWarningBanner warning={warning} />;
}

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));
jest.mock('../../src/components/Icon', () => 'Icon');

describe('version warning', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.mocked(apiFetch).mockReset();
    mockServer.activeConfig = testServer;
  });

  it.each([
    ['1.9.0', 'v1.10.0', true],
    ['1.10.0', '1.9.0', false],
    ['1.7.3', '1.7.3.1', true],
    ['1.7.3.2', '1.7.3.1', false],
  ] as const)('orders %s and %s numerically', (app, server, updateApp) => {
    expect(versionWarning(app, server)?.updateApp).toBe(updateApp);
  });

  it.each([
    ['1.0.0', '1.0.0'],
    ['1.0.0', 'v1.0.0.0'],
    [null, '1.2.3'],
    ['1.0.0', undefined],
    ['1.0.0', 'unknown'],
    ['1.0.0', '1.2.3-preview'],
    ['1.0.0', 123],
  ])('ignores matching or unavailable versions %s / %s', (app, server) => {
    expect(versionWarning(app, server)).toBeNull();
  });

  function mount() {
    const client = createTestQueryClient({
      queries: { retry: false, gcTime: Infinity },
    });
    const view = render(<Warning />, {
      wrapper: createQueryWrapper(client),
    });
    return { view, client };
  }

  it('remembers dismissal across mounts until the server version changes', async () => {
    jest.mocked(apiFetch).mockResolvedValue({ version: '1.2.0' });
    const first = mount();
    expect(await first.view.findByText('App update recommended')).toBeTruthy();
    expect(first.view.getByText(/App 1.0.0 and server 1.2.0/)).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/api/version/current',
        serverConfig: testServer,
        publicEndpoint: true,
      })
    );
    fireEvent.press(first.view.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(first.view.toJSON()).toBeNull());
    first.view.unmount();

    const second = mount();
    await waitFor(() => expect(second.client.isFetching()).toBe(0));
    expect(second.view.toJSON()).toBeNull();
    jest.mocked(apiFetch).mockResolvedValue({ version: '1.3.0' });
    await second.client.refetchQueries();
    expect(await second.view.findByText(/server 1.3.0/)).toBeTruthy();
  });

  it('still warns on another saved server with the same version', async () => {
    jest.mocked(apiFetch).mockResolvedValue({ version: '2.0.0' });
    const { view } = mount();
    fireEvent.press(await view.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(view.toJSON()).toBeNull());
    mockServer.activeConfig = {
      ...testServer,
      id: 'server-b',
      url: 'https://b.example.com',
    };
    view.rerender(<Warning />);
    expect(await view.findByText('App update recommended')).toBeTruthy();
  });

  it('ties dismissal to the normalized URL when editing a saved server', async () => {
    jest.mocked(apiFetch).mockResolvedValue({ version: '2.0.0' });
    const first = mount();
    fireEvent.press(await first.view.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(first.view.toJSON()).toBeNull());
    first.view.unmount();

    mockServer.activeConfig = { ...testServer, url: testServer.url + '/' };
    const { view, client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(view.toJSON()).toBeNull();
    mockServer.activeConfig = {
      ...testServer,
      url: 'https://different.example.com',
    };
    view.rerender(<Warning />);
    expect(await view.findByText('App update recommended')).toBeTruthy();
  });

  it.each([
    ['1.2.0', false],
    ['1.3.0', true],
  ] as const)(
    'handles dismissal during a pending refresh for %s',
    async (version, shouldWarn) => {
      jest
        .mocked(apiFetch)
        .mockResolvedValueOnce({ version: '1.2.0' })
        .mockResolvedValueOnce({ version });
      const { view, client } = mount();
      const dismiss = await view.findByRole('button', { name: 'Dismiss' });
      let finishRead!: (value: string | null) => void;
      jest.mocked(AsyncStorage.getItem).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          })
      );
      const refresh = client.refetchQueries({ type: 'active' });
      await waitFor(() => expect(finishRead).toBeDefined());
      fireEvent.press(dismiss);
      await waitFor(() => expect(view.toJSON()).toBeNull());

      // The native read started before the dismissal was stored.
      await act(async () => {
        finishRead(null);
        await refresh;
      });
      if (shouldWarn) {
        expect(await view.findByText(/server 1.3.0/)).toBeTruthy();
      } else {
        const key = serverVersionQueryKey(
          testServer.id,
          testServer.url,
          '1.0.0'
        );
        expect(client.getQueryData(key)).toBeNull();
        expect(view.toJSON()).toBeNull();
      }
    }
  );

  it('checks once more when returning to the foreground', async () => {
    let onChange: ((state: AppStateStatus) => void) | undefined;
    jest
      .mocked(AppState.addEventListener)
      .mockImplementationOnce((_event, listener) => {
        onChange = listener;
        return { remove: jest.fn() };
      });
    jest
      .mocked(apiFetch)
      .mockResolvedValueOnce({ version: '1.0.0' })
      .mockResolvedValueOnce({ version: '1.0.1' });
    const { view, client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    act(() => onChange?.('background'));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    act(() => onChange?.('active'));
    expect(await view.findByText('App update recommended')).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it('ignores a late reply from a previous server and clears a warning on failure', async () => {
    let finish!: (result: unknown) => void;
    jest
      .mocked(apiFetch)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      )
      .mockResolvedValueOnce({ version: '0.9.0' })
      .mockRejectedValueOnce(new Error('offline'));
    const { view, client } = mount();
    mockServer.activeConfig = {
      ...testServer,
      id: 'server-b',
      url: 'https://b.example.com',
    };
    view.rerender(<Warning />);
    expect(await view.findByText('Server update recommended')).toBeTruthy();
    finish({ version: '2.0.0' });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(view.getByText('Server update recommended')).toBeTruthy();
    await client.refetchQueries({ type: 'active' });
    await waitFor(() => expect(view.toJSON()).toBeNull());
  });
});
