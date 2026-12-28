import { CHAT_WRITE_MODES } from '@workspace/shared';
import { ApiError } from '../../src/services/api/errors';
import i18n from '../../src/localization/i18n';
import translations from '../../src/localization/locales/en/translation.json';
beforeAll(() =>
  i18n.addResourceBundle('en', 'translation', translations, true, true)
);
import React from 'react';
import { Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fetchChatMcpServers,
  saveChatMcpServers,
} from '../../src/services/api/chatMcpApi';
jest.mock('../../src/services/api/chatMcpApi');
import {
  fetchChatWriteMode,
  saveChatWriteMode,
} from '../../src/services/api/chatWriteModeApi';
jest.mock('../../src/services/api/chatWriteModeApi');
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import AiSettingsScreen from '../../src/screens/AiSettingsScreen';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import type {
  OnDeviceAvailabilityStatus,
  OnDeviceDownloadProgressEvent,
} from '../../modules/on-device-nutrition';

let mockOnDeviceStatus: OnDeviceAvailabilityStatus = 'available';
let mockOnDeviceChecking = false;
let mockDownloadProgress: OnDeviceDownloadProgressEvent | null = null;
const mockDownloadModel = jest.fn<Promise<'available' | 'unavailable'>, []>();
const mockRefreshStatus = jest.fn<Promise<OnDeviceAvailabilityStatus>, []>();

jest.mock('../../src/hooks/useOnDeviceLabelScanStatus', () => ({
  useOnDeviceLabelScanStatus: () => ({
    status: mockOnDeviceStatus,
    isAvailable: mockOnDeviceStatus === 'available',
    isChecking: mockOnDeviceChecking,
    downloadProgress: mockDownloadProgress,
    downloadModel: mockDownloadModel,
    refresh: mockRefreshStatus,
  }),
}));
jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: () => ({
    data: { service_name: 'OpenAI', model_name: 'gpt-x' },
    isLoading: false,
  }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../src/hooks/useScreenHeader', () => ({
  useScreenHeader: () => null,
}));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: () => 0,
}));
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSHeadersActive: () => false,
}));

const renderScreen = () => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const result = render(
    <QueryClientProvider client={client}>
      <AiSettingsScreen
        navigation={{} as never}
        route={{ key: 'k', name: 'AiSettings' } as never}
      />
    </QueryClientProvider>
  );
  return { ...result, client };
};

const originalPlatformOS = Platform.OS;

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = originalPlatformOS;
  jest.mocked(fetchChatMcpServers).mockResolvedValue({ servers: [] });
  jest
    .mocked(fetchChatWriteMode)
    .mockResolvedValue({ mode: 'ask_for_edit_delete' });
  jest.mocked(saveChatWriteMode).mockResolvedValue({ mode: 'read_only' });
  mockOnDeviceStatus = 'available';
  mockOnDeviceChecking = false;
  mockDownloadProgress = null;
  mockDownloadModel.mockResolvedValue('available');
  mockRefreshStatus.mockResolvedValue('available');
  useAppPreferencesStore.setState({
    onDeviceLabelScanEnabled: false,
    chatTimestampsVisible: true,
  });
});

afterAll(() => {
  Platform.OS = originalPlatformOS;
});

describe('AiSettingsScreen', () => {
  it('shows the active server provider', async () => {
    const { getByTestId, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(getByTestId('ai-settings-provider').props.children).toBe(
      'OpenAI · gpt-x'
    );
  });

  it('turns message timestamps off and back on', async () => {
    const { getByTestId, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    const toggle = getByTestId('chat-timestamps-switch');
    expect(toggle.props.accessibilityLabel).toBe('Show message timestamps');
    expect(toggle.props.value).toBe(true);
    fireEvent(toggle, 'valueChange', false);
    expect(useAppPreferencesStore.getState().chatTimestampsVisible).toBe(false);
    fireEvent(getByTestId('chat-timestamps-switch'), 'valueChange', true);
    expect(useAppPreferencesStore.getState().chatTimestampsVisible).toBe(true);
  });

  it('turns on-device label scanning on and off', async () => {
    const { getByTestId, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(getByTestId('ai-label-scan-switch').props.accessibilityLabel).toBe(
      'Scan Labels On Device'
    );
    fireEvent(getByTestId('ai-label-scan-switch'), 'valueChange', true);
    expect(useAppPreferencesStore.getState().onDeviceLabelScanEnabled).toBe(
      true
    );
    fireEvent(getByTestId('ai-label-scan-switch'), 'valueChange', false);
    expect(useAppPreferencesStore.getState().onDeviceLabelScanEnabled).toBe(
      false
    );
  });

  it('hides the toggle where Apple Intelligence is unavailable', async () => {
    Platform.OS = 'ios';
    mockOnDeviceStatus = 'unavailable';
    const { queryByTestId, getByText, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(queryByTestId('ai-label-scan-switch')).toBeNull();
    expect(getByText('On-device (Apple Intelligence)')).toBeTruthy();
    expect(getByText(/Apple Intelligence turned on and ready/)).toBeTruthy();
  });

  it('shows Gemini Nano copy and toggle when available on Android', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'available';
    const { getByTestId, getByText, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(getByText('On-device (Gemini Nano)')).toBeTruthy();
    expect(getByText(/Gemini Nano on this device/)).toBeTruthy();
    expect(getByTestId('ai-label-scan-switch')).toBeTruthy();
  });

  it('shows download card and starts download when model is downloadable on Android', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'downloadable';
    const { getByTestId, getByText, queryByTestId, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(queryByTestId('ai-label-scan-switch')).toBeNull();
    expect(getByText('Model download required')).toBeTruthy();
    fireEvent.press(getByTestId('ai-on-device-download-button'));
    expect(mockDownloadModel).toHaveBeenCalledTimes(1);
  });

  it('shows determinate download progress and blocks duplicate taps while downloading', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'downloading';
    mockDownloadProgress = {
      status: 'progress',
      bytesDownloaded: 50 * 1024 * 1024,
      totalBytesToDownload: 200 * 1024 * 1024,
    };
    const { getByTestId, getByText, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(getByTestId('ai-on-device-downloading-card')).toBeTruthy();
    expect(getByText('25% (50 / 200 MB)')).toBeTruthy();
    const button = getByTestId('ai-on-device-download-button');
    expect(button.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(button);
    expect(mockDownloadModel).not.toHaveBeenCalled();
  });

  it('shows indeterminate downloading copy when total size is unknown', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'downloading';
    mockDownloadProgress = { status: 'started' };
    const { getByText, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(
      getByText(/Downloading the on-device model\. Label scans will use/)
    ).toBeTruthy();
  });

  it('shows checking text while Android availability check is in progress', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'unavailable';
    mockOnDeviceChecking = true;
    const { getByText, queryByText, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(getByText('Checking on-device AI availability…')).toBeTruthy();
    expect(queryByText(/Not available on this device/)).toBeNull();
  });

  it('shows Android AICore unavailable copy when unsupported', async () => {
    Platform.OS = 'android';
    mockOnDeviceStatus = 'unavailable';
    const { getByText, queryByTestId, client } = renderScreen();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(queryByTestId('ai-label-scan-switch')).toBeNull();
    expect(getByText(/Android AICore and Gemini Nano/)).toBeTruthy();
  });
});

const outsideServers = [
  { id: 'notes', name: 'Notes', send_user_id: false, enabled: false },
  { id: 'tasks', name: 'Tasks', send_user_id: true, enabled: true },
];
it('hides outside tools when no servers are available', async () => {
  jest.mocked(fetchChatMcpServers).mockResolvedValue({ servers: [] });
  const screen = renderScreen();
  await waitFor(() => expect(screen.client.isFetching()).toBe(0));
  expect(screen.queryByTestId('chat-mcp-servers-section')).toBeNull();
});
it('sends separate choices for quick toggles while another save is pending', async () => {
  jest
    .mocked(fetchChatMcpServers)
    .mockResolvedValue({ servers: outsideServers });
  const finishes: ((value: { servers: typeof outsideServers }) => void)[] = [];
  jest.mocked(saveChatMcpServers).mockImplementation(
    () =>
      new Promise((resolve) => {
        finishes.push(resolve);
      })
  );
  const screen = renderScreen();
  const toggle = await screen.findByTestId('chat-mcp-server-switch-notes');
  expect(toggle.props.value).toBe(false);
  fireEvent(toggle, 'valueChange', true);
  await waitFor(() =>
    expect(saveChatMcpServers).toHaveBeenCalledWith(
      { server_id: 'notes', enabled: true, send_user_id: false },
      expect.anything()
    )
  );
  expect(
    screen.getByTestId('chat-mcp-server-switch-notes').props.disabled
  ).toBe(true);
  expect(
    screen.getByTestId('chat-mcp-server-switch-tasks').props.disabled
  ).toBe(false);
  fireEvent(
    screen.getByTestId('chat-mcp-server-switch-tasks'),
    'valueChange',
    false
  );
  await waitFor(() =>
    expect(saveChatMcpServers).toHaveBeenNthCalledWith(
      2,
      { server_id: 'tasks', enabled: false, send_user_id: true },
      expect.anything()
    )
  );
  const saved = {
    servers: outsideServers.map((server) => ({
      ...server,
      send_user_id: true,
      enabled: true,
    })),
  };
  jest.mocked(fetchChatMcpServers).mockResolvedValue(saved);
  // Both saves finish together; the list is still reloaded after them.
  for (const finish of finishes) finish(saved);
  await waitFor(() =>
    expect(
      screen.getByTestId('chat-mcp-server-switch-notes').props.disabled
    ).toBe(false)
  );
  expect(screen.getByTestId('chat-mcp-server-switch-notes').props.value).toBe(
    true
  );
  await waitFor(() =>
    expect(jest.mocked(fetchChatMcpServers).mock.calls.length).toBeGreaterThan(
      1
    )
  );
});
it('reverts outside tool choices on a failed save', async () => {
  jest
    .mocked(fetchChatMcpServers)
    .mockResolvedValue({ servers: outsideServers });
  jest.mocked(saveChatMcpServers).mockRejectedValue(new Error('offline'));
  const screen = renderScreen();
  fireEvent(
    await screen.findByTestId('chat-mcp-server-switch-notes'),
    'valueChange',
    true
  );
  await waitFor(() => expect(saveChatMcpServers).toHaveBeenCalled());
  await waitFor(() =>
    expect(
      screen.getByTestId('chat-mcp-server-switch-notes').props.disabled
    ).toBe(false)
  );
  expect(screen.getByTestId('chat-mcp-server-switch-notes').props.value).toBe(
    false
  );
});

it('shows account ID sharing only when configured by the admin', async () => {
  jest
    .mocked(fetchChatMcpServers)
    .mockResolvedValue({ servers: outsideServers });
  const screen = renderScreen();
  expect(await screen.findAllByText('Sees your account ID.')).toHaveLength(1);
});
it('shows a load failure and retries', async () => {
  jest.mocked(fetchChatMcpServers).mockRejectedValueOnce(new Error('offline'));
  const screen = renderScreen();
  expect(await screen.findByText('Could not load outside tools.')).toBeTruthy();
  fireEvent.press(screen.getByText('Try again'));
  await waitFor(() =>
    expect(jest.mocked(fetchChatMcpServers).mock.calls.length).toBeGreaterThan(
      1
    )
  );
  await waitFor(
    () =>
      expect(screen.queryByText('Could not load outside tools.')).toBeNull(),
    { timeout: 5000 }
  );
}, 15_000);

it('reloads the list after a 409 instead of keeping the stale switch', async () => {
  const current = outsideServers.map((server, index) => ({
    ...server,
    id: `00000000-0000-4000-8000-00000000000${index + 1}`,
  }));
  jest
    .mocked(fetchChatMcpServers)
    .mockResolvedValueOnce({ servers: current })
    .mockResolvedValue({
      servers: current.map((server) => ({
        ...server,
        send_user_id: true,
        enabled: false,
      })),
    });
  jest
    .mocked(saveChatMcpServers)
    .mockRejectedValue(new ApiError('Conflict', 409));
  const screen = renderScreen();
  fireEvent(
    await screen.findByTestId(`chat-mcp-server-switch-${current[0].id}`),
    'valueChange',
    true
  );
  await waitFor(
    () => expect(screen.getAllByText('Sees your account ID.')).toHaveLength(2),
    { timeout: 5000 }
  );
  expect(
    screen.getByTestId(`chat-mcp-server-switch-${current[0].id}`).props.value
  ).toBe(false);
  expect(
    screen.getByTestId(`chat-mcp-server-switch-${current[1].id}`).props.value
  ).toBe(false);
}, 15_000);

describe('how Sparky may change data', () => {
  it('lists every choice with what it does, and saves a new one', async () => {
    const screen = renderScreen();
    await screen.findByTestId('chat-write-mode-ask_for_edit_delete');
    for (const mode of CHAT_WRITE_MODES) {
      expect(screen.getByTestId(`chat-write-mode-${mode}`)).toBeTruthy();
    }
    expect(
      screen.getByTestId('chat-write-mode-ask_for_edit_delete').props
        .accessibilityState
    ).toEqual({ checked: true });
    jest.mocked(fetchChatWriteMode).mockResolvedValue({ mode: 'read_only' });
    fireEvent.press(screen.getByTestId('chat-write-mode-read_only'));
    await waitFor(() =>
      expect(
        screen.getByTestId('chat-write-mode-read_only').props.accessibilityState
      ).toEqual({ checked: true })
    );
    expect(saveChatWriteMode).toHaveBeenCalledWith(
      'read_only',
      expect.anything()
    );
  });

  it('is left out on a server without the setting', async () => {
    jest
      .mocked(fetchChatWriteMode)
      .mockRejectedValue(new ApiError(404, 'Not found'));
    const screen = renderScreen();
    await waitFor(() => expect(fetchChatWriteMode).toHaveBeenCalled());
    expect(screen.queryByTestId('chat-write-mode-section')).toBeNull();
  });
});
