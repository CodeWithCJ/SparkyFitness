import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import * as Reanimated from 'react-native-reanimated';
import { Alert, AppState, Keyboard, type KeyboardEvent } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { useFocusEffect } from '@react-navigation/native';
import i18n from '../../src/localization/i18n';
import en from '../../src/localization/locales/en/translation.json';
import { ComposerPrimitive } from '@assistant-ui/react-native';
import type { ActionSheetRef as MockActionSheetRef } from '../../src/components/ActionSheet';
import { transcribeVoiceRecording } from '../../src/services/api/voiceTranscriptionApi';
import {
  pickChatImageFromCamera,
  pickChatImagesFromLibrary,
} from '../../src/utils/pickImage';
import * as chatApi from '../../src/services/api/chatApi';
import * as coachesApi from '../../src/services/api/coachesApi';
import {
  chatFetch,
  NativeChatTransport,
  PrematureChatClose,
} from '../../src/services/api/chatTransport';
import { fetch as expoFetch } from 'expo/fetch';
import ChatScreen from '../../src/screens/ChatScreen';
import { getActiveServerConfig } from '../../src/services/storage';
import { useActiveAiServiceSetting, useChatHistory } from '../../src/hooks';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';

// The real @assistant-ui runtime pulls in web fetch globals + a chain of ESM
// dependencies that don't load under jsdom without transforming the whole tree.
// Stub the primitives instead, with `ThreadPrimitive.If`/`Empty` honoring
// controllable flags so the empty state and Send↔Cancel gating are exercised.
// Streaming behavior itself is covered by on-device manual verification.

const mockPhotoSheet = {
  present: jest.fn(),
  dismiss: jest.fn(),
  finishDismiss: () => {},
};

jest.mock('../../src/components/ActionSheet', () => {
  const React: typeof import('react') = require('react');
  const {
    View,
    Text,
    Pressable,
  }: typeof import('react-native') = require('react-native');
  type MockSheetProps = React.ComponentPropsWithoutRef<
    typeof import('../../src/components/ActionSheet').default
  >;
  return {
    __esModule: true,
    default: React.forwardRef<MockActionSheetRef, MockSheetProps>(
      (props, ref) => {
        const [visible, setVisible] = React.useState(false);
        React.useImperativeHandle(ref, () => ({
          present: () => {
            mockPhotoSheet.present();
            setVisible(true);
          },
          dismiss: mockPhotoSheet.dismiss,
        }));
        const { onDismiss } = props;
        React.useEffect(() => {
          mockPhotoSheet.finishDismiss = () => {
            setVisible(false);
            onDismiss?.();
          };
        }, [onDismiss]);
        if (!visible) return null;
        return React.createElement(
          View,
          { testID: `photo-source-${props.layout}` },
          React.createElement(Text, null, props.title),
          props.items.map((item) =>
            React.createElement(
              Pressable,
              { key: item.key, onPress: item.onPress },
              React.createElement(Text, null, item.label)
            )
          )
        );
      }
    ),
  };
});

// expo/fetch's FetchResponse extends the global Response (absent in jsdom); the
// transport is stubbed here anyway.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

// Native speech recognition is unavailable under jsdom; stub the module and
// capture the registered event handlers so tests can drive transcripts.
jest.mock('expo-speech-recognition', () => {
  const handlers: Record<string, (event: unknown) => void> = {};
  (
    globalThis as typeof globalThis & {
      __mockSpeechHandlers: typeof handlers;
    }
  ).__mockSpeechHandlers = handlers;
  return {
    __esModule: true,
    ExpoSpeechRecognitionModule: {
      getPermissionsAsync: jest.fn(async () => ({ granted: false })),
      requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
      start: jest.fn(),
      stop: jest.fn(),
      abort: jest.fn(),
    },
    useSpeechRecognitionEvent: (
      event: string,
      handler: (event: unknown) => void
    ) => {
      handlers[event] = handler;
    },
  };
});

type TestTransportOptions = {
  prepareSendMessagesRequest?: (request: {
    messages: { role: string; parts?: { type: string; state: string }[] }[];
  }) => {
    body: { turnId?: string };
  };
};
let mockTransportOptions: TestTransportOptions;
let mockTransport: { sendMessages: (options?: object) => void };
const mockReconnect = jest.fn();
const mockDecode = jest.fn();
const mockRuntimeMount = jest.fn();
let mockRuntimeCallbacks: {
  onFinish: (event: {
    isAbort: boolean;
    isDisconnect: boolean;
    isError: boolean;
  }) => void;
  onError: (error: Error) => void;
};
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  __esModule: true,
  AssistantChatTransport: class AssistantChatTransport {
    constructor(options: TestTransportOptions) {
      if (options.prepareSendMessagesRequest) {
        mockTransportOptions = options;
        mockTransport = this;
      }
    }
    sendMessages() {}
    reconnectToStream = mockReconnect;
    processResponseStream(body: unknown) {
      return mockDecode(body);
    }
  },
  useChatRuntime: (options: {
    onError?: (error: Error) => void;
    messages?: unknown;
  }) => {
    const React: typeof import('react') = require('react');
    // All runtimes share one mocked composer, so a new one may clear it only
    // after the old thread closed.
    React.useInsertionEffect(() => {
      mockRuntimeMount();
    }, []);
    mockRuntimeCallbacks = options as typeof mockRuntimeCallbacks;
    (global as any).__mockCapturedOnError = options?.onError;
    (global as any).__mockCapturedMessages = options?.messages;
    return { thread: { composer: mockComposer } };
  },
}));

const mockComposer = {
  getState: () => ({
    text: mockPhotoState.__mockComposerText,
    attachments: mockPhotoState.__mockComposerAttachments,
  }),
  setText: (value: string) => {
    // By default the echo back through `composer.text` is synchronous. Set
    // `__mockComposerDeferEchoes` to hold it so a test can drive the
    // asynchronous echoes manually (assistant-ui lags the local input).
    if (!(global as any).__mockComposerDeferEchoes) {
      (global as any).__mockComposerText = value;
    }
    (global as any).__mockComposerSetText?.(value);
  },
  addAttachment: async (attachment: unknown) => {
    await mockPhotoState.__mockComposerAddAttachment(attachment);
  },
  attachment: (selector: { id: string } | { index: number }) => ({
    remove: async () => {
      await mockPhotoState.__mockComposerRemoveAttachment(selector);
    },
  }),
};

const mockAuiListeners = new Map<string, Set<() => void>>();

jest.mock('@assistant-ui/react-native', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  const Box = ({ children, style }: any) =>
    React.createElement(View, { style }, children);
  return {
    __esModule: true,
    AssistantRuntimeProvider: ({ children }: any) =>
      React.createElement(React.Fragment, null, children),
    useAui: () => ({
      composer: () => mockComposer,
    }),
    useAuiEvent: (event: string, handler: () => void) => {
      React.useEffect(() => {
        const listeners = mockAuiListeners.get(event) ?? new Set<() => void>();
        mockAuiListeners.set(event, listeners);
        listeners.add(handler);
        return () => {
          listeners.delete(handler);
        };
      }, [event, handler]);
    },
    useAuiState: <T,>(
      selector: (state: {
        thread: { isRunning: boolean; messages: never[] };
        composer: { text: string; attachments: readonly unknown[] };
        message: MockPhotoMessage;
      }) => T
    ) =>
      selector({
        thread: { isRunning: mockPhotoState.__mockChatIsRunning, messages: [] },
        composer: {
          text: mockPhotoState.__mockComposerText ?? '',
          attachments: mockPhotoState.__mockComposerAttachments,
        },
        message: mockPhotoState.__mockMessageState ?? {
          role: 'user',
          status: { type: 'complete' },
          content: [],
          parts: [],
          attachments: [],
        },
      }),
    ThreadPrimitive: {
      Root: Box,
      Empty: ({ children }: any) =>
        (global as any).__mockChatIsEmpty === false
          ? null
          : React.createElement(React.Fragment, null, children),
      Messages: React.forwardRef(
        (
          {
            children,
            ...props
          }: {
            children?: (args: { message: MockPhotoMessage }) => React.ReactNode;
          },
          ref: React.ForwardedRef<{
            getNativeScrollRef: () => {
              scrollToEnd: (options: unknown) => void;
            };
          }>
        ) => {
          React.useImperativeHandle(ref, () => ({
            getNativeScrollRef: () => ({
              scrollToEnd: (options: unknown) =>
                (global as any).__mockMessagesScrollToEnd?.(options),
            }),
          }));
          const renderedMessage =
            mockPhotoState.__mockMessageState && typeof children === 'function'
              ? children({ message: mockPhotoState.__mockMessageState })
              : null;
          return React.createElement(
            View,
            {
              testID: 'thread-messages',
              ...props,
            },
            renderedMessage
          );
        }
      ),
      If: ({ children, running, empty }: any) => {
        if (running !== undefined) {
          return running === !!(global as any).__mockChatIsRunning
            ? children
            : null;
        }
        if (empty !== undefined) {
          return empty === ((global as any).__mockChatIsEmpty !== false)
            ? children
            : null;
        }
        return children;
      },
      Suggestion: ({ children, prompt }: any) =>
        React.createElement(
          Pressable,
          { testID: `suggestion-${prompt}` },
          children
        ),
    },
    ComposerPrimitive: {
      Root: Box,
      Input: () => React.createElement(View, { testID: 'composer-input' }),
      Send: ({
        children,
        disabled,
      }: {
        children: React.ReactNode;
        disabled?: boolean;
      }) =>
        React.createElement(
          View,
          {
            testID: 'composer-send',
            accessibilityState: { disabled: disabled ?? false },
          },
          children
        ),
      Cancel: ({ children }: any) =>
        React.createElement(View, { testID: 'composer-cancel' }, children),
    },
    MessagePrimitive: {
      Root: Box,
      Content: ({
        renderText,
        renderToolCall,
      }: {
        renderText?: (args: {
          part: { type: 'text'; text: string };
          index: number;
        }) => React.ReactNode;
        renderToolCall?: (args: {
          part: { type: string };
          index: number;
        }) => React.ReactNode;
      }) => {
        const msg = mockPhotoState.__mockMessageState;
        const parts = msg?.parts ?? msg?.content ?? [];
        return React.createElement(
          React.Fragment,
          null,
          ...parts
            .filter((part: { type: string }) => part.type === 'tool-call')
            .map((part, index) => renderToolCall?.({ part, index })),
          parts
            .filter((part) => part.type === 'text' && part.text)
            .map((part, index) =>
              React.createElement(
                React.Fragment,
                { key: index },
                renderText ? renderText({ part, index }) : null
              )
            )
        );
      },
      If: ({
        children,
        user,
        assistant,
      }: React.PropsWithChildren<{ user?: boolean; assistant?: boolean }>) => {
        const role = mockPhotoState.__mockMessageState?.role ?? 'user';
        if (user !== undefined && user !== (role === 'user')) return null;
        if (assistant !== undefined && assistant !== (role === 'assistant'))
          return null;
        return children;
      },
    },
    ErrorPrimitive: {
      Root: Box,
      Message: (props: any) => React.createElement(Text, props),
    },
    ActionBarPrimitive: {
      Reload: ({ children }: any) => React.createElement(View, null, children),
      Copy: ({ children, copyToClipboard }: any) => {
        const parts =
          mockPhotoState.__mockMessageState?.parts ??
          mockPhotoState.__mockMessageState?.content ??
          [];
        const text = parts
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n');
        return React.createElement(
          Pressable,
          {
            testID: 'message-copy-button',
            onPress: () => copyToClipboard?.(text),
          },
          typeof children === 'function'
            ? children({ isCopied: false })
            : children
        );
      },
    },
  };
});

jest.mock('../../src/components/chat/ApprovalCard', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ part }: { part: { approval: { resolution?: string } } }) => (
      <Text>{`approval ${part.approval.resolution ?? 'pending'}`}</Text>
    ),
  };
});

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
  proxyHeadersToRecord: jest.fn(() => ({})),
}));

jest.mock('../../src/services/api/authService', () => ({
  getAuthHeaders: jest.fn(() => ({})),
}));

jest.mock('../../src/services/api/apiClient', () => ({
  normalizeUrl: (url: string) => url,
}));

jest.mock('../../src/services/api/voiceTranscriptionApi', () => ({
  transcribeVoiceRecording: jest.fn(async () => ({
    text: 'Привет из Gemini',
    model: 'gemini-test',
  })),
}));

jest.mock('../../src/utils/pickImage', () => ({
  MAX_CHAT_ATTACHMENTS: 5,
  pickChatImageFromCamera: jest.fn(),
  pickChatImagesFromLibrary: jest.fn(),
}));

const mockVoicePreferences = { enabled: true, refetch: jest.fn() };
const mockServerConnection = {
  status: 'connected',
  isConnected: true,
  isFetching: false,
  refetch: jest.fn(),
};
jest.mock('../../src/hooks', () => ({
  useActiveAiServiceSetting: jest.fn(),
  useChatHistory: jest.fn(),
  useServerConnection: () => mockServerConnection,
  usePreferences: jest.fn(() => ({
    preferences: {
      active_voice_ai_service_id:
        (
          globalThis as typeof globalThis & {
            __mockVoiceServiceId?: string | null;
          }
        ).__mockVoiceServiceId ?? null,
      voice_input_enabled: mockVoicePreferences.enabled,
    },
    refetch: mockVoicePreferences.refetch,
  })),
  chatHistoryQueryKey: ['chatHistory'],
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockCoaches = { available: false, markRead: jest.fn() };
jest.mock('../../src/hooks/useCoaches', () => ({
  ...jest.requireActual('../../src/hooks/useCoaches'),
  useCoachesAvailable: () => mockCoaches.available,
  useMarkCoachThreadRead: () => ({ mutate: mockCoaches.markRead }),
}));

const mockChats: {
  data:
    | { id: string | null; title: string | null; last_message_at: string }[]
    | null
    | undefined;
  rename: jest.Mock;
  remove: jest.Mock;
  refetch: jest.Mock;
} = { data: null, rename: jest.fn(), remove: jest.fn(), refetch: jest.fn() };
jest.mock('../../src/hooks/useSparkyChats', () => ({
  useSparkyChats: () => ({
    data: mockChats.data,
    isPending: false,
    refetch: mockChats.refetch,
  }),
  useRenameSparkyChat: () => ({ mutate: mockChats.rename }),
  useDeleteSparkyChat: () => ({ mutate: mockChats.remove }),
}));
const mockCreateChat = jest.fn();
jest.mock('../../src/services/api/sparkyChatsApi', () => ({
  createSparkyChat: () => mockCreateChat(),
}));

jest.mock('../../src/components/Icon', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: { name: string }) =>
      React.createElement(Text, { testID: `icon-${name}` }, name),
  };
});

const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;
const mockUseActiveAiServiceSetting =
  useActiveAiServiceSetting as jest.MockedFunction<
    typeof useActiveAiServiceSetting
  >;
const mockUseChatHistory = useChatHistory as jest.MockedFunction<
  typeof useChatHistory
>;

const mockNavigation = {
  goBack: jest.fn(),
  setOptions: jest.fn(),
  // Returns an unsubscribe; ChatScreen subscribes to 'transitionEnd' to defer
  // the composer's autofocus until the push transition settles.
  addListener: jest.fn(() => jest.fn()),
} as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useFocusEffect: jest.fn(),
}));

const navigation = mockNavigation;
const route = { params: {} } as any;

const initialMetrics = {
  insets: { top: 0, bottom: 0, left: 0, right: 0 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};

function createTestQueryClient() {
  // Disable retries and GC timers so unmounted coach/feature queries never
  // leave open handles in Jest.
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
}

function renderScreen(coachId?: string) {
  // A real QueryClient backs the screen's useQueryClient() call; useChatHistory
  // is mocked so no actual queries run through it.
  const queryClient = createTestQueryClient();
  const tree = (coachId?: string) => (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ChatScreen
          navigation={navigation}
          route={coachId ? ({ params: { coachId } } as any) : route}
        />
      </SafeAreaProvider>
    </QueryClientProvider>
  );
  const screen = render(tree(coachId));
  return {
    ...screen,
    rerenderThread: (nextCoachId = coachId) =>
      screen.rerender(tree(nextCoachId)),
  };
}

const SERVER_CONFIG = {
  id: 'srv-1',
  url: 'https://sparky.example',
  proxyHeaders: [],
} as any;
const ACTIVE_SETTING = { id: 'svc-1', service_type: 'openai' } as any;

beforeEach(() => {
  jest.clearAllMocks();
  mockAuiListeners.clear();
  mockVoicePreferences.enabled = true;
  mockServerConnection.status = 'connected';
  mockServerConnection.isConnected = true;
  mockCoaches.available = false;
  // A server with only the one chat.
  mockChats.data = null;
  (global as any).__mockChatIsRunning = false;
  (global as any).__mockChatIsEmpty = true;
  (global as any).__mockCapturedOnError = undefined;
  (global as any).__mockCapturedMessages = undefined;
  (global as any).__mockMessagesScrollToEnd = undefined;
  (global as any).__mockComposerText = '';
  (global as any).__mockComposerSetText = jest.fn();
  mockPhotoState.__mockComposerAddAttachment = jest.fn();
  mockPhotoState.__mockComposerRemoveAttachment = jest.fn();
  mockPhotoState.__mockComposerAttachments = [];
  mockPhotoState.__mockMessageState = undefined;
  (global as any).__mockComposerDeferEchoes = false;
  voiceTestState.__mockVoiceServiceId = null;
  mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
  mockUseActiveAiServiceSetting.mockReturnValue({
    data: ACTIVE_SETTING,
    isLoading: false,
  } as any);
  mockUseChatHistory.mockReturnValue({ data: [], isLoading: false } as any);
});

describe('ChatScreen config gating', () => {
  it('renders the keyboard avoiding container', async () => {
    const { getByTestId } = renderScreen();

    expect(getByTestId('chat-keyboard-avoiding-view')).toBeTruthy();

    await act(async () => {
      await Promise.resolve();
    });
  });

  it('prompts to set up a server when none is configured', async () => {
    mockGetActiveServerConfig.mockResolvedValue(null);
    const { findByText } = renderScreen();
    expect(await findByText(/No active server config/i)).toBeTruthy();
  });

  it('prompts to configure an AI provider when none is active', async () => {
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: undefined,
      isLoading: false,
    } as any);
    const { findByText } = renderScreen();
    expect(await findByText(/No active AI provider/i)).toBeTruthy();
  });

  it('says the server is out of reach instead of asking for a provider', async () => {
    mockServerConnection.status = 'unreachable';
    mockServerConnection.isConnected = false;
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: jest.fn(),
    } as any);
    const screen = renderScreen();

    expect(await screen.findByText("Can't reach your server")).toBeTruthy();
    expect(screen.queryByText(/No active AI provider/i)).toBeNull();
    expect(mockUseActiveAiServiceSetting).toHaveBeenCalledWith({
      throwOnFailure: true,
    });

    fireEvent.press(screen.getByText('Try again'));
    expect(mockServerConnection.refetch).toHaveBeenCalledTimes(1);
  });

  it('offers a retry when only the provider check failed', async () => {
    const refetch = jest.fn();
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    } as any);
    const screen = renderScreen();

    expect(
      await screen.findByText('Could not check the AI provider.')
    ).toBeTruthy();
    expect(screen.queryByText(/No active AI provider/i)).toBeNull();

    fireEvent.press(screen.getByText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the chat open when a later provider check fails', async () => {
    mockServerConnection.status = 'unreachable';
    mockServerConnection.isConnected = false;
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: ACTIVE_SETTING,
      isLoading: false,
      isError: true,
    } as any);
    const screen = renderScreen();

    expect(await screen.findByTestId('composer-send')).toBeTruthy();
    expect(screen.queryByText("Can't reach your server")).toBeNull();
  });
});

describe('ChatScreen thread', () => {
  it('hides dictation when disabled without hiding the text composer', async () => {
    mockVoicePreferences.enabled = false;
    const screen = renderScreen();
    await screen.findByPlaceholderText('Message Sparky…');
    expect(screen.queryByLabelText('Dictate message')).toBeNull();
    expect(screen.queryByLabelText('Dictate with AI')).toBeNull();
    expect(screen.getByTestId('composer-send')).toBeTruthy();
  });

  it('renders the empty state with the configured starter suggestions', async () => {
    const { findByText, getByText } = renderScreen();
    expect(
      await findByText(
        'Ask Sparky anything about your nutrition, exercise, or goals.'
      )
    ).toBeTruthy();
    expect(getByText('Log two eggs and a banana for breakfast')).toBeTruthy();
    expect(getByText('Suggest a high-protein snack')).toBeTruthy();
  });

  it('shows the up-arrow send button while idle and swaps to a Stop button while running', async () => {
    const { findByTestId, getByTestId, queryByTestId, rerender } =
      renderScreen();
    await findByTestId('composer-send');

    // Idle: send button (up arrow) visible, Stop hidden.
    expect(getByTestId('icon-arrow-up')).toBeTruthy();
    expect(queryByTestId('icon-stop')).toBeNull();

    // Running: send hidden, Stop shown.
    (global as any).__mockChatIsRunning = true;
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <ChatScreen navigation={navigation} route={route} />
        </SafeAreaProvider>
      </QueryClientProvider>
    );
    expect(queryByTestId('composer-send')).toBeNull();
    expect(queryByTestId('icon-arrow-up')).toBeNull();
    expect(getByTestId('icon-stop')).toBeTruthy();
  });

  it('surfaces a toast when the stream errors via the runtime onError handler', async () => {
    const { findByTestId } = renderScreen();
    await findByTestId('composer-send');

    const onError = (global as any).__mockCapturedOnError as
      ((e: Error) => void) | undefined;
    expect(onError).toBeDefined();
    act(() => {
      onError?.(new Error('bad config'));
    });

    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Chat error',
        text2: 'bad config',
      })
    );
  });

  it('starts system dictation, shows a waveform, and streams transcript into the composer', async () => {
    const {
      findByPlaceholderText,
      findByLabelText,
      getByLabelText,
      queryByPlaceholderText,
    } = renderScreen();
    await findByPlaceholderText('Message Sparky…');

    const { ExpoSpeechRecognitionModule } = jest.requireMock(
      'expo-speech-recognition'
    );
    const mic = getByLabelText('Dictate message');
    await act(async () => {
      fireEvent.press(mic);
    });

    expect(
      ExpoSpeechRecognitionModule.requestPermissionsAsync
    ).toHaveBeenCalled();
    expect(ExpoSpeechRecognitionModule.start).toHaveBeenCalledWith(
      expect.objectContaining({
        interimResults: true,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 80 },
      })
    );
    expect(await findByLabelText('Listening')).toBeTruthy();
    expect(queryByPlaceholderText('Message Sparky…')).toBeNull();

    // Partial then final results accumulate into the composer text.
    await act(async () => {
      voiceTestState.__mockSpeechHandlers.result?.({
        isFinal: false,
        results: [{ transcript: 'log an apple' }],
      });
    });
    expect(voiceTestState.__mockComposerSetText).toHaveBeenCalledWith(
      'log an apple'
    );

    await act(async () => {
      voiceTestState.__mockSpeechHandlers.result?.({
        isFinal: true,
        results: [{ transcript: 'log an apple and run' }],
      });
    });
    expect(voiceTestState.__mockComposerSetText).toHaveBeenCalledWith(
      'log an apple and run'
    );

    // Final results do not auto-send. The active mic stops recognition and
    // restores the editable composer containing the recognized text.
    await act(async () => {
      fireEvent.press(getByLabelText('Stop dictation'));
    });
    expect(ExpoSpeechRecognitionModule.stop).toHaveBeenCalled();
    expect(await findByPlaceholderText('Message Sparky…')).toBeTruthy();
  });

  it('smooths microphone levels without re-rendering the recording UI on every sample', async () => {
    const timing = jest.spyOn(Reanimated, 'withTiming');
    const reducedMotion = jest.spyOn(Reanimated, 'useReducedMotion');
    try {
      const { findByPlaceholderText, getByLabelText } = renderScreen();
      await findByPlaceholderText('Message Sparky…');
      await act(async () => {
        fireEvent.press(getByLabelText('Dictate message'));
      });

      const renders = reducedMotion.mock.calls.length;
      const { __mockSpeechHandlers: handlers } =
        globalThis as typeof globalThis & {
          __mockSpeechHandlers: {
            volumechange: (event: { value: number }) => void;
          };
        };
      act(() => handlers.volumechange({ value: 7 }));
      expect(timing).toHaveBeenLastCalledWith(
        expect.closeTo((0.75 - 0.08) / 0.92),
        expect.objectContaining({ duration: 100 })
      );
      act(() => handlers.volumechange({ value: -2 }));
      expect(timing).toHaveBeenLastCalledWith(
        0,
        expect.objectContaining({ duration: 280 })
      );
      expect(reducedMotion).toHaveBeenCalledTimes(renders);
    } finally {
      timing.mockRestore();
      reducedMotion.mockRestore();
    }
  });

  it('records and sends audio to the selected AI voice provider', async () => {
    voiceTestState.__mockVoiceServiceId = 'voice-svc-1';
    const { findByPlaceholderText, findByLabelText, getByLabelText } =
      renderScreen();
    await findByPlaceholderText('Message Sparky…');

    const audio = jest.requireMock('expo-audio');
    const { transcribeVoiceRecording } = jest.requireMock(
      '../../src/services/api/voiceTranscriptionApi'
    );

    await act(async () => {
      fireEvent.press(getByLabelText('Dictate with AI'));
    });
    const recorder = audio.useAudioRecorder.mock.results[0].value;
    expect(recorder.prepareToRecordAsync).toHaveBeenCalled();
    expect(recorder.record).toHaveBeenCalled();
    expect(await findByLabelText('Listening')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByLabelText('Stop dictation'));
    });
    expect(recorder.stop).toHaveBeenCalled();
    expect(transcribeVoiceRecording).toHaveBeenCalledWith({
      uri: 'file:///voice.m4a',
      serviceConfigId: 'voice-svc-1',
      signal: expect.any(AbortSignal),
    });
    await waitFor(() => {
      expect(voiceTestState.__mockComposerSetText).toHaveBeenCalledWith(
        'Привет из Gemini'
      );
    });
  });

  it('shows a specific no-speech message instead of a generic failure', async () => {
    const { findByPlaceholderText, getByLabelText } = renderScreen();
    await findByPlaceholderText('Message Sparky…');
    await act(async () => {
      fireEvent.press(getByLabelText('Dictate message'));
    });
    act(() => {
      voiceTestState.__mockSpeechHandlers.error?.({
        error: 'no-speech',
        message: 'No speech input',
      });
    });
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'info', text1: 'No speech detected' })
    );
  });

  it('hides the mic while a stream is running', async () => {
    voiceTestState.__mockChatIsRunning = true;
    const { queryByLabelText } = renderScreen();
    expect(queryByLabelText('Dictate message')).toBeNull();
    voiceTestState.__mockChatIsRunning = false;
  });

  it('keeps typed composer text local while forwarding it to assistant-ui', async () => {
    const { findByPlaceholderText, getByPlaceholderText } = renderScreen();
    await findByPlaceholderText('Message Sparky…');

    fireEvent.changeText(getByPlaceholderText('Message Sparky…'), 'hello');

    expect((global as any).__mockComposerSetText).toHaveBeenCalledWith('hello');
    expect(getByPlaceholderText('Message Sparky…').props.value).toBe('hello');
  });

  it('does not flicker to a stale value when backspacing to an earlier text before echoes catch up', async () => {
    (global as any).__mockComposerDeferEchoes = true;
    const queryClient = createTestQueryClient();
    const makeTree = () => (
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={initialMetrics}>
          <ChatScreen navigation={navigation} route={route} />
        </SafeAreaProvider>
      </QueryClientProvider>
    );
    const { findByPlaceholderText, getByPlaceholderText, rerender } =
      render(makeTree());
    const input = await findByPlaceholderText('Message Sparky…');

    // Type "a" -> "ab" -> "abc", then backspace to "ab". Echoes are deferred, so
    // the queue accumulates ["a", "ab", "abc", "ab"] with a duplicate "ab".
    fireEvent.changeText(input, 'a');
    fireEvent.changeText(input, 'ab');
    fireEvent.changeText(input, 'abc');
    fireEvent.changeText(input, 'ab');

    expect(
      (global as any).__mockComposerSetText.mock.calls.map(
        (c: string[]) => c[0]
      )
    ).toEqual(['a', 'ab', 'abc', 'ab']);
    expect(getByPlaceholderText('Message Sparky…').props.value).toBe('ab');

    // Now let the deferred echoes arrive in order, one render at a time. The
    // input must stay "ab" throughout — never flickering to the stale "abc".
    const observed: string[] = [];
    for (const echo of ['a', 'ab', 'abc', 'ab']) {
      (global as any).__mockComposerText = echo;
      rerender(makeTree());
      observed.push(getByPlaceholderText('Message Sparky…').props.value);
    }

    expect(observed).toEqual(['ab', 'ab', 'ab', 'ab']);
    expect(observed).not.toContain('abc');
    expect(getByPlaceholderText('Message Sparky…').props.value).toBe('ab');
  });

  it('scrolls the message list to the bottom after the thread mounts', async () => {
    const scrollToEnd = jest.fn();
    const animationFrames: FrameRequestCallback[] = [];
    (global as any).__mockChatIsEmpty = false;
    (global as any).__mockMessagesScrollToEnd = scrollToEnd;
    const requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        animationFrames.push(callback);
        return animationFrames.length;
      });
    const cancelAnimationFrameSpy = jest
      .spyOn(global, 'cancelAnimationFrame')
      .mockImplementation(() => undefined);

    const { findByTestId } = renderScreen();
    await findByTestId('thread-messages');

    await act(async () => {
      while (animationFrames.length > 0) {
        const callbacks = animationFrames.splice(0);
        callbacks.forEach((callback) => callback(0));
      }
    });

    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  it('defers composer focus to the push transitionEnd instead of autoFocus', async () => {
    const { findByPlaceholderText } = renderScreen();
    const input = await findByPlaceholderText('Message Sparky…');

    // Focusing mid-transition presents the keyboard over the still-sliding
    // screen, which flashes a dark-grey keyboard until the screen settles. So
    // the composer must not use autoFocus...
    expect(input.props.autoFocus).toBeFalsy();
    // ...it focuses on the screen's entering transitionEnd instead.
    expect(
      mockNavigation.addListener.mock.calls.some(
        ([event]: [string]) => event === 'transitionEnd'
      )
    ).toBe(true);
  });
});

describe('ChatScreen auto-scroll pinning', () => {
  const scrollEvent = (
    offsetY: number,
    contentHeight: number,
    viewportHeight = 600
  ) => ({
    nativeEvent: {
      contentOffset: { x: 0, y: offsetY },
      contentSize: { width: 390, height: contentHeight },
      layoutMeasurement: { width: 390, height: viewportHeight },
    },
  });

  let scrollToEnd: jest.Mock;
  let animationFrames: FrameRequestCallback[];
  let requestAnimationFrameSpy: jest.SpyInstance;
  let cancelAnimationFrameSpy: jest.SpyInstance;

  const flushAnimationFrames = async () => {
    await act(async () => {
      while (animationFrames.length > 0) {
        const callbacks = animationFrames.splice(0);
        callbacks.forEach((callback) => callback(0));
      }
    });
  };

  beforeEach(() => {
    scrollToEnd = jest.fn();
    animationFrames = [];
    (global as any).__mockChatIsEmpty = false;
    (global as any).__mockMessagesScrollToEnd = scrollToEnd;
    requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback) => {
        animationFrames.push(callback);
        return animationFrames.length;
      });
    cancelAnimationFrameSpy = jest
      .spyOn(global, 'cancelAnimationFrame')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  const tree = (queryClient: QueryClient) => (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider initialMetrics={initialMetrics}>
        <ChatScreen navigation={navigation} route={route} />
      </SafeAreaProvider>
    </QueryClientProvider>
  );

  async function renderThread() {
    const queryClient = createTestQueryClient();
    const screen = render(tree(queryClient));
    const messages = await screen.findByTestId('thread-messages');
    await flushAnimationFrames();
    scrollToEnd.mockClear();
    return { ...screen, messages, queryClient };
  }

  it('follows content growth while the user is at the bottom (streaming)', async () => {
    const { messages } = await renderThread();

    fireEvent(messages, 'scroll', scrollEvent(1400, 2000));
    fireEvent(messages, 'contentSizeChange', 390, 2100);
    await flushAnimationFrames();

    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
  });

  it('does not snap back to the bottom when content resizes while the user is scrolled up (#2276)', async () => {
    const { messages } = await renderThread();

    // Scroll well away from the bottom, then let the list re-measure — as it
    // does while old messages mount during a scroll-back through history.
    fireEvent(messages, 'scroll', scrollEvent(100, 2000));
    fireEvent(messages, 'contentSizeChange', 390, 2100);
    fireEvent(messages, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } },
    });
    await flushAnimationFrames();

    expect(scrollToEnd).not.toHaveBeenCalled();
  });

  it.each([
    ['shows the newest message', 1400, true],
    ['stays in older messages', 100, false],
  ])('%s once the keyboard is open', async (_name, offset, follows) => {
    const listen = jest.spyOn(Keyboard, 'addListener');
    const { messages } = await renderThread();
    fireEvent(messages, 'scroll', scrollEvent(offset, 2000));
    act(() => {
      for (const [event, listener] of listen.mock.calls)
        if (event === 'keyboardDidShow') listener({} as KeyboardEvent);
    });
    await flushAnimationFrames();
    if (follows) expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
    else expect(scrollToEnd).not.toHaveBeenCalled();
    listen.mockRestore();
  });

  it('resumes following once the user scrolls back to the bottom', async () => {
    const { messages } = await renderThread();

    fireEvent(messages, 'scroll', scrollEvent(100, 2000));
    fireEvent(messages, 'scroll', scrollEvent(1400, 2000));
    fireEvent(messages, 'contentSizeChange', 390, 2100);
    await flushAnimationFrames();

    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
  });

  it('re-pins to the bottom when a new run starts, even if the user scrolled up', async () => {
    const { messages, queryClient, rerender } = await renderThread();

    fireEvent(messages, 'scroll', scrollEvent(100, 2000));

    // Send and retry both append at the bottom, and both flip the thread to
    // running — that is the signal the user wants to see the new reply.
    (global as any).__mockChatIsRunning = true;
    rerender(tree(queryClient));
    await flushAnimationFrames();

    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });

    // And the pin is restored: subsequent content growth keeps following.
    scrollToEnd.mockClear();
    fireEvent(messages, 'contentSizeChange', 390, 2100);
    await flushAnimationFrames();
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
  });
});

interface MockRecorder {
  prepareToRecordAsync: jest.Mock<Promise<void>>;
  record: jest.Mock;
  stop: jest.Mock<Promise<void>>;
}
const voiceTestState = globalThis as typeof globalThis & {
  __mockVoiceServiceId: string | null;
  __mockComposerText: string;
  __mockComposerSetText: jest.Mock;
  __mockChatIsRunning: boolean;
  __mockSpeechHandlers: Record<string, (event: unknown) => void>;
};
const mockTranscribe = jest.mocked(transcribeVoiceRecording);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function startAiRecording() {
  voiceTestState.__mockVoiceServiceId = 'voice-svc-1';
  const screen = renderScreen();
  await screen.findByPlaceholderText('Message Sparky…');
  await act(async () => {
    fireEvent.press(screen.getByLabelText('Dictate with AI'));
  });
  return screen;
}

function beginExternalChatRun(screen: ReturnType<typeof renderScreen>) {
  act(() => {
    // Quick replies and retries start a run without a composer.send event.
    [...(mockAuiListeners.get('thread.runStart') ?? [])].forEach((listener) =>
      listener()
    );
    voiceTestState.__mockChatIsRunning = true;
    screen.rerenderThread();
  });
}

function finishExternalChatRun(screen: ReturnType<typeof renderScreen>) {
  act(() => {
    voiceTestState.__mockChatIsRunning = false;
    screen.rerenderThread();
  });
}

describe('voice recording lifecycle', () => {
  it('cancels System dictation on a quick-reply run and leaves an editable draft afterwards', async () => {
    voiceTestState.__mockComposerText = 'Draft to keep';
    const screen = renderScreen();
    await screen.findByPlaceholderText('Message Sparky…');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Dictate message'));
    });
    expect(screen.getByLabelText('Listening')).toBeTruthy();
    beginExternalChatRun(screen);
    const speech = jest.requireMock<{
      ExpoSpeechRecognitionModule: { abort: jest.Mock };
    }>('expo-speech-recognition');
    expect(speech.ExpoSpeechRecognitionModule.abort).toHaveBeenCalled();
    expect(screen.queryByLabelText('Listening')).toBeNull();
    expect(screen.queryByLabelText('Dictate message')).toBeNull();
    act(() =>
      voiceTestState.__mockSpeechHandlers.result?.({
        isFinal: true,
        results: [{ transcript: 'late words' }],
      })
    );
    finishExternalChatRun(screen);
    expect(screen.getByPlaceholderText('Message Sparky…').props.value).toBe(
      'Draft to keep'
    );
    expect(screen.getByPlaceholderText('Message Sparky…').props.editable).toBe(
      true
    );
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(false);
    expect(voiceTestState.__mockComposerSetText).not.toHaveBeenCalled();
  });

  it('stops AI capture without uploading when a quick reply starts a run', async () => {
    const screen = await startAiRecording();
    const audio = jest.requireMock<{
      useAudioRecorder: jest.Mock<MockRecorder>;
    }>('expo-audio');
    const recorder = audio.useAudioRecorder.mock.results[0]
      ?.value as MockRecorder;
    beginExternalChatRun(screen);
    await act(async () => {});
    expect(recorder.stop).toHaveBeenCalled();
    expect(mockTranscribe).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Listening')).toBeNull();
    finishExternalChatRun(screen);
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(false);
  });

  it('aborts an AI upload on an external run and ignores its late result without leaving the composer locked', async () => {
    voiceTestState.__mockComposerText = 'Draft to keep';
    const pending = deferred<{ text: string; model: string }>();
    mockTranscribe.mockReturnValueOnce(pending.promise);
    const screen = await startAiRecording();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Stop dictation'));
    });
    const signal = mockTranscribe.mock.calls[0]?.[0].signal;
    beginExternalChatRun(screen);
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve({ text: 'late transcript', model: 'voice-model' });
    });
    finishExternalChatRun(screen);
    expect(voiceTestState.__mockComposerSetText).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Message Sparky…').props.value).toBe(
      'Draft to keep'
    );
    expect(screen.getByPlaceholderText('Message Sparky…').props.editable).toBe(
      true
    );
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(false);
  });

  it('locks editing and Send until the transcript has been appended to the original draft', async () => {
    voiceTestState.__mockComposerText = 'For lunch';
    const pending = deferred<{ text: string; model: string }>();
    mockTranscribe.mockReturnValueOnce(pending.promise);
    const screen = await startAiRecording();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Stop dictation'));
    });
    expect(screen.getByPlaceholderText('Message Sparky…').props.editable).toBe(
      false
    );
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(true);
    await act(async () => {
      pending.resolve({ text: 'an apple', model: 'voice-model' });
    });
    expect(voiceTestState.__mockComposerSetText).toHaveBeenCalledWith(
      'For lunch an apple'
    );
    expect(screen.getByPlaceholderText('Message Sparky…').props.editable).toBe(
      true
    );
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(false);
  });

  it('aborts upload and ignores a late transcript after the screen unmounts', async () => {
    const pending = deferred<{ text: string; model: string }>();
    mockTranscribe.mockReturnValueOnce(pending.promise);
    const screen = await startAiRecording();
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Stop dictation'));
    });
    const signal = mockTranscribe.mock.calls[0]?.[0].signal;
    screen.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve({ text: 'late transcript', model: 'voice-model' });
    });
    expect(voiceTestState.__mockComposerSetText).not.toHaveBeenCalled();
  });

  it('stops the recorder and restores playback mode when navigating away', async () => {
    const audio = jest.requireMock<{
      useAudioRecorder: jest.Mock<MockRecorder>;
      setAudioModeAsync: jest.Mock;
    }>('expo-audio');
    const screen = await startAiRecording();
    const recorder = audio.useAudioRecorder.mock.results[0]
      ?.value as MockRecorder;
    screen.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(recorder.stop).toHaveBeenCalled();
    expect(audio.setAudioModeAsync).toHaveBeenCalledWith({
      allowsRecording: false,
    });
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  it('does not re-request granted microphone permission on Android', async () => {
    const audio = jest.requireMock<{
      getRecordingPermissionsAsync: jest.Mock;
      requestRecordingPermissionsAsync: jest.Mock;
    }>('expo-audio');
    audio.getRecordingPermissionsAsync.mockResolvedValueOnce({ granted: true });
    const screen = await startAiRecording();
    expect(screen.getByLabelText('Stop dictation')).toBeTruthy();
    expect(audio.requestRecordingPermissionsAsync).not.toHaveBeenCalled();
    screen.unmount();
    await act(async () => {});
  });

  it('does not re-request granted system speech permissions', async () => {
    const { ExpoSpeechRecognitionModule: speech } = jest.requireMock<{
      ExpoSpeechRecognitionModule: {
        getPermissionsAsync: jest.Mock;
        requestPermissionsAsync: jest.Mock;
      };
    }>('expo-speech-recognition');
    speech.getPermissionsAsync.mockResolvedValueOnce({ granted: true });
    const screen = renderScreen();
    await screen.findByPlaceholderText('Message Sparky…');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Dictate message'));
    });
    expect(screen.getByLabelText('Stop dictation')).toBeTruthy();
    expect(speech.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('does not start recording if microphone permission arrives after unmount', async () => {
    const pending = deferred<{ granted: boolean }>();
    const audio = jest.requireMock<{
      requestRecordingPermissionsAsync: jest.Mock<
        Promise<{ granted: boolean }>
      >;
      useAudioRecorder: jest.Mock<MockRecorder>;
    }>('expo-audio');
    audio.requestRecordingPermissionsAsync.mockReturnValueOnce(pending.promise);
    const screen = await startAiRecording();
    const recorder = audio.useAudioRecorder.mock.results[0]
      ?.value as MockRecorder;
    screen.unmount();
    await act(async () => {
      pending.resolve({ granted: true });
    });
    expect(recorder.prepareToRecordAsync).not.toHaveBeenCalled();
    expect(recorder.record).not.toHaveBeenCalled();
  });

  it('cancels system recognition when the app backgrounds', async () => {
    const appState = jest.mocked(AppState.addEventListener);
    const screen = renderScreen();
    await screen.findByPlaceholderText('Message Sparky…');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Dictate message'));
    });
    act(() =>
      appState.mock.calls
        .filter(([event]) => event === 'change')
        .forEach(([, handler]) => handler('background'))
    );
    const speech = jest.requireMock<{
      ExpoSpeechRecognitionModule: { abort: jest.Mock };
    }>('expo-speech-recognition');
    expect(speech.ExpoSpeechRecognitionModule.abort).toHaveBeenCalled();
    expect(screen.queryByLabelText('Listening')).toBeNull();
    expect(
      screen.getByTestId('composer-send').props.accessibilityState.disabled
    ).toBe(false);
  });
});

describe('ChatScreen history seeding', () => {
  it('seeds the runtime with the loaded history messages', async () => {
    const seed = [
      {
        id: 'm1',
        role: 'user',
        content: 'hi',
        parts: [{ type: 'text', text: 'hi' }],
      },
      {
        id: 'm2',
        role: 'assistant',
        content: 'hey',
        parts: [{ type: 'text', text: 'hey' }],
      },
    ];
    mockUseChatHistory.mockReturnValue({ data: seed, isLoading: false } as any);

    const { findByTestId } = renderScreen();
    await findByTestId('composer-send');

    expect((global as any).__mockCapturedMessages).toBe(seed);
  });

  it('recovers the saved quick replies after a localized Expo disconnect arrives on foreground', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    const turnId = mockTransportOptions.prepareSendMessagesRequest!({
      messages: [{ role: 'user' }],
    }).body.turnId;
    expect(turnId).toMatch(/^[0-9a-f-]{36}$/);
    const entries: chatApi.ChatHistoryEntry[] = [
      {
        id: 'u',
        message_type: 'user',
        content: 'ciao',
        metadata: { turnId },
        created_at: '',
      },
      {
        id: 'a',
        message_type: 'assistant',
        content: '',
        metadata: { turnId },
        created_at: '',
        parts: [
          {
            type: 'tool-sparky_ask_user',
            toolCallId: 'q',
            state: 'output-available',
            input: { question: 'Confermi?', options: ['Sì', 'No'] },
            output: { asked: true },
          },
        ],
      },
    ];
    const load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockResolvedValue(entries);
    const callbacks = mockRuntimeCallbacks;
    const listeners = jest
      .mocked(AppState.addEventListener)
      .mock.calls.filter(([event]) => event === 'change');
    try {
      await act(async () => {
        listeners.forEach(([, notify]) => notify('background'));
        listeners.forEach(([, notify]) => notify('active'));
        jest
          .mocked(expoFetch)
          .mockRejectedValueOnce(new Error('La connessione è stata persa.'));
        await chatFetch('https://sparky.example/api/chat/stream', {
          method: 'POST',
        }).catch((error) => callbacks.onError(error));
        callbacks.onFinish({
          isAbort: false,
          isDisconnect: false,
          isError: true,
        });
      });
      await waitFor(() =>
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
          chatApi.mapHistoryToInitialMessages(entries)
        )
      );
      expect(Toast.show).not.toHaveBeenCalled();
      expect(expoFetch).toHaveBeenCalledTimes(1);
      expect(mockReconnect).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledWith(
        SERVER_CONFIG,
        expect.anything(),
        null,
        null
      );
    } finally {
      load.mockRestore();
    }
  });

  it.each(['finish', 'early EOF'] as const)(
    'recovers a background live stream only on premature closure (%s)',
    async (ending) => {
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      const id = mockTransportOptions.prepareSendMessagesRequest!({
        messages: [{ role: 'user' }],
      }).body.turnId;
      const entries: chatApi.ChatHistoryEntry[] = [
        {
          id: 'u',
          message_type: 'user',
          content: 'prompt',
          metadata: { turnId: id },
          created_at: '',
        },
        {
          id: 'a',
          message_type: 'assistant',
          content: 'full response',
          metadata: { turnId: id },
          created_at: '',
        },
      ];
      const load = jest
        .spyOn(chatApi, 'loadChatHistory')
        .mockResolvedValue(entries);
      const web = jest.requireActual<typeof import('stream/web')>('stream/web');
      const originalStreams = {
        ReadableStream: globalThis.ReadableStream,
        TransformStream: globalThis.TransformStream,
      };
      Object.assign(globalThis, {
        ReadableStream: web.ReadableStream,
        TransformStream: web.TransformStream,
      });
      class TestTransport extends NativeChatTransport {
        decode() {
          return this.processResponseStream(
            new ReadableStream({
              start(controller) {
                controller.close();
              },
            })
          );
        }
      }
      const notify = (state: 'background' | 'active') =>
        jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([event]) => event === 'change')
          .forEach(([, listener]) => listener(state));
      try {
        await act(async () => notify('background'));
        mockDecode.mockReturnValueOnce(
          new ReadableStream({
            start(controller) {
              controller.enqueue({
                type: 'text-delta',
                id: 't',
                delta: 'partial',
              });
              if (ending === 'finish') controller.enqueue({ type: 'finish' });
              controller.close();
            },
          })
        );
        const reader = new TestTransport({}).decode().getReader();
        expect((await reader.read()).value?.type).toBe('text-delta');
        if (ending === 'finish') {
          expect((await reader.read()).value?.type).toBe('finish');
          expect((await reader.read()).done).toBe(true);
        } else {
          const failure = await reader.read().catch((error: Error) => error);
          expect(failure).toBeInstanceOf(PrematureChatClose);
          if (failure instanceof Error) mockRuntimeCallbacks.onError(failure);
        }
        mockRuntimeCallbacks.onFinish({
          isAbort: false,
          isDisconnect: false,
          isError: ending !== 'finish',
        });
        expect(load).not.toHaveBeenCalled();
        await act(async () => notify('active'));
        if (ending === 'early EOF') {
          await waitFor(() =>
            expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
              chatApi.mapHistoryToInitialMessages(entries)
            )
          );
          expect(load).toHaveBeenCalledTimes(1);
        } else expect(load).not.toHaveBeenCalled();
        expect(Toast.show).not.toHaveBeenCalled();
        expect(mockReconnect).not.toHaveBeenCalled();
        expect(expoFetch).not.toHaveBeenCalled();
      } finally {
        Object.assign(globalThis, originalStreams);
        load.mockRestore();
      }
    }
  );

  it('restores a follow-up draft and photo into the replacement runtime without sending', async () => {
    const id = 'c37bc122-75db-4e57-aac0-e58bfff12131';
    const prompt: chatApi.ChatHistoryEntry = {
      id: 'u',
      message_type: 'user',
      content: 'prompt',
      metadata: { turnId: id },
      created_at: '',
    };
    const answer: chatApi.ChatHistoryEntry = {
      ...prompt,
      id: 'a',
      message_type: 'assistant',
      content: 'response',
    };
    mockUseChatHistory.mockReturnValue({
      ...mockUseChatHistory(),
      data: chatApi.mapHistoryToInitialMessages([prompt]),
    });
    const reading = deferred<chatApi.ChatHistoryEntry[]>();
    const load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockReturnValueOnce(reading.promise);
    const image = {
      id: 'image',
      name: 'meal.jpg',
      type: 'image',
      contentType: 'image/jpeg',
      content: [{ type: 'image', image: 'data:image/jpeg;base64,Image' }],
    };
    mockRuntimeMount.mockImplementation(() => {
      mockPhotoState.__mockComposerText = '';
      mockPhotoState.__mockComposerAttachments = [];
    });
    try {
      const screen = renderScreen();
      const input = await screen.findByPlaceholderText('Message Sparky…');
      fireEvent.changeText(input, 'What about dinner?');
      mockPhotoState.__mockComposerAttachments = [image];
      await act(async () => reading.resolve([prompt, answer]));
      expect(mockRuntimeMount).toHaveBeenCalledTimes(2);
      expect(mockPhotoState.__mockComposerText).toBe('What about dinner?');
      expect(mockPhotoState.__mockComposerAddAttachment).toHaveBeenCalledWith(
        image
      );
      screen.rerenderThread();
      expect(screen.getByPlaceholderText('Message Sparky…').props.value).toBe(
        'What about dinner?'
      );
      expect(expoFetch).not.toHaveBeenCalled();
    } finally {
      mockRuntimeMount.mockReset();
      load.mockRestore();
    }
  });

  it('stops the specific approval continuation only on an explicit composer press', async () => {
    mockPhotoState.__mockChatIsRunning = true;
    const stop = jest
      .spyOn(chatApi, 'stopChatTurn')
      .mockResolvedValue(undefined);
    try {
      const screen = renderScreen();
      await screen.findByTestId('composer-cancel');
      const send = mockTransportOptions.prepareSendMessagesRequest!;
      const first = send({ messages: [{ role: 'user' }] }).body.turnId;
      const continued = send({
        messages: [
          {
            role: 'assistant',
            parts: [{ type: 'tool-example', state: 'approval-responded' }],
          },
        ],
      }).body.turnId;
      expect(continued).toMatch(/^[a-f0-9-]{36}$/);
      expect(continued).not.toBe(first);
      await act(async () => {
        jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([event]) => event === 'change')
          .forEach(([, notify]) => notify('background'));
      });
      expect(stop).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.press(screen.getByTestId('icon-stop'));
      });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(stop).toHaveBeenCalledWith(SERVER_CONFIG, continued);
    } finally {
      stop.mockRestore();
    }
  });

  it('retries undelivered stops for their owner after local finish and during a later turn', async () => {
    mockPhotoState.__mockChatIsRunning = true;
    const acknowledgement = deferred<void>();
    const stop = jest
      .spyOn(chatApi, 'stopChatTurn')
      .mockRejectedValueOnce(new Error('Offline'))
      .mockReturnValueOnce(acknowledgement.promise)
      .mockRejectedValueOnce(new Error('Offline again'))
      .mockResolvedValue(undefined);
    try {
      let screen = renderScreen();
      await screen.findByTestId('composer-cancel');
      const send = () =>
        mockTransportOptions.prepareSendMessagesRequest!({
          messages: [{ role: 'user' }],
        }).body.turnId;
      const pressStop = () => fireEvent.press(screen.getByTestId('icon-stop'));
      const foreground = () => {
        const listeners = jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([event]) => event === 'change');
        listeners.forEach(([, listener]) => listener('background'));
        listeners.forEach(([, listener]) => listener('active'));
      };
      const first = send();
      await act(async () => {
        pressStop();
        mockRuntimeCallbacks.onFinish({
          isAbort: true,
          isDisconnect: false,
          isError: false,
        });
      });
      expect(stop).toHaveBeenCalledWith(SERVER_CONFIG, first);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text2: 'Offline' })
      );

      mockGetActiveServerConfig.mockResolvedValue({
        ...SERVER_CONFIG,
        id: 'other',
      });
      await act(async () => foreground());
      expect(stop).toHaveBeenCalledTimes(1);
      screen.unmount();
      mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
      screen = renderScreen();
      await screen.findByTestId('composer-cancel');
      await waitFor(() => expect(stop).toHaveBeenCalledTimes(2));
      expect(stop).toHaveBeenLastCalledWith(SERVER_CONFIG, first);

      const second = send();
      await act(async () => pressStop());
      expect(stop.mock.calls).toEqual([
        [SERVER_CONFIG, first],
        [SERVER_CONFIG, first],
        [SERVER_CONFIG, second],
      ]);
      await act(async () => acknowledgement.resolve(undefined));
      await act(async () => pressStop());
      expect(stop).toHaveBeenCalledTimes(4);
      expect(stop).toHaveBeenLastCalledWith(SERVER_CONFIG, second);
      await act(async () => foreground());
      expect(stop).toHaveBeenCalledTimes(4);
      expect(mockReconnect).not.toHaveBeenCalled();
      expect(expoFetch).not.toHaveBeenCalled();
    } finally {
      stop.mockRestore();
    }
  });

  it.each(['acknowledged', 'failed'] as const)(
    'coalesces foreground and explicit retries while an outstanding Stop is %s',
    async (outcome) => {
      mockPhotoState.__mockChatIsRunning = true;
      const delivery = deferred<void>();
      const stop = jest
        .spyOn(chatApi, 'stopChatTurn')
        .mockImplementationOnce(async () => {
          await delivery.promise;
          if (outcome === 'failed') throw Error('Connection lost');
        })
        .mockRejectedValueOnce(new Error('Still offline'))
        .mockResolvedValue(undefined);
      try {
        const screen = renderScreen();
        await screen.findByTestId('composer-cancel');
        const id = mockTransportOptions.prepareSendMessagesRequest!({
          messages: [{ role: 'user' }],
        }).body.turnId;
        const pressStop = () =>
          fireEvent.press(screen.getByTestId('icon-stop'));
        await act(async () => {
          pressStop();
        });
        await act(async () => {
          pressStop();
          const listeners = jest
            .mocked(AppState.addEventListener)
            .mock.calls.filter(([event]) => event === 'change');
          listeners.forEach(([, listener]) => listener('background'));
          listeners.forEach(([, listener]) => listener('active'));
          mockRuntimeCallbacks.onFinish({
            isAbort: true,
            isDisconnect: false,
            isError: false,
          });
        });
        expect(stop.mock.calls).toEqual([[SERVER_CONFIG, id]]);
        await act(async () => delivery.resolve(undefined));
        if (outcome === 'failed') {
          expect(stop.mock.calls).toEqual([
            [SERVER_CONFIG, id],
            [SERVER_CONFIG, id],
          ]);
          expect(Toast.show).toHaveBeenCalledTimes(1);
          expect(Toast.show).toHaveBeenCalledWith(
            expect.objectContaining({ text2: 'Still offline' })
          );
          // Another attempt needs a fresh trigger after the queued retry fails.
          await act(async () => {
            pressStop();
          });
          expect(stop.mock.calls[2]).toEqual([SERVER_CONFIG, id]);
        } else {
          expect(stop.mock.calls).toEqual([[SERVER_CONFIG, id]]);
          expect(Toast.show).not.toHaveBeenCalled();
        }
        expect(expoFetch).not.toHaveBeenCalled();
      } finally {
        stop.mockRestore();
      }
    }
  );

  it('keeps a late Stop error private and retries on foreground after returning to the owner', async () => {
    mockPhotoState.__mockChatIsRunning = true;
    const delivery = deferred<void>();
    const stop = jest
      .spyOn(chatApi, 'stopChatTurn')
      .mockImplementationOnce(async () => {
        await delivery.promise;
        throw Error('Connection lost');
      })
      .mockResolvedValue(undefined);
    try {
      const screen = renderScreen();
      await screen.findByTestId('composer-cancel');
      const id = mockTransportOptions.prepareSendMessagesRequest!({
        messages: [{ role: 'user' }],
      }).body.turnId;
      await act(async () => {
        fireEvent.press(screen.getByTestId('icon-stop'));
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('icon-stop'));
      });
      mockGetActiveServerConfig.mockResolvedValue({
        ...SERVER_CONFIG,
        id: 'other',
      });
      await act(async () => delivery.resolve(undefined));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(Toast.show).not.toHaveBeenCalled();
      mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
      await act(async () => {
        const listeners = jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([event]) => event === 'change');
        listeners.forEach(([, listener]) => listener('background'));
        listeners.forEach(([, listener]) => listener('active'));
      });
      expect(stop.mock.calls).toEqual([
        [SERVER_CONFIG, id],
        [SERVER_CONFIG, id],
      ]);
    } finally {
      stop.mockRestore();
    }
  });

  it.each(['background', 'after lookup'] as const)(
    'retains a disconnect received %s on a server without turn checkpoints',
    async (timing) => {
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      mockTransportOptions.prepareSendMessagesRequest!({
        messages: [{ role: 'user' }],
      });
      const load = jest.spyOn(chatApi, 'loadChatHistory').mockResolvedValue([
        {
          id: 'old',
          message_type: 'user',
          content: 'prompt',
          created_at: '',
        },
      ]);
      const callbacks = mockRuntimeCallbacks;
      const notify = (state: 'background' | 'active') => {
        jest
          .mocked(AppState.addEventListener)
          .mock.calls.filter(([event]) => event === 'change')
          .forEach(([, listener]) => listener(state));
      };
      const failure = async () => {
        jest
          .mocked(expoFetch)
          .mockRejectedValueOnce(new Error('La connessione è stata persa.'));
        await chatFetch('https://sparky.example/api/chat/stream', {
          method: 'POST',
        }).catch((error) => callbacks.onError(error));
        callbacks.onFinish({
          isAbort: false,
          isDisconnect: false,
          isError: true,
        });
      };
      try {
        await act(async () => {
          notify('background');
          if (timing === 'background') await failure();
          notify('active');
        });
        if (timing === 'after lookup') await act(failure);
        await waitFor(() =>
          expect(Toast.show).toHaveBeenCalledWith(
            expect.objectContaining({ text2: 'La connessione è stata persa.' })
          )
        );
        expect(Toast.show).toHaveBeenCalledTimes(1);
        expect(mockReconnect).not.toHaveBeenCalled();
        expect(expoFetch).toHaveBeenCalledTimes(1);
      } finally {
        load.mockRestore();
      }
    }
  );

  it.each([
    { transport: 'http', failed: true },
    { transport: 'http', failed: false },
    { transport: 'stream', failed: true },
    { transport: 'stream', failed: false },
  ])(
    'adopts committed approval history after a terminal $transport response (failed=$failed)',
    async ({ transport, failed }) => {
      const turnId = 'c37bc122-75db-4e57-aac0-e58bfff12131';
      const original = 'e21bc122-75db-4e57-aac0-e58bfff12132';
      const pending: chatApi.ChatHistoryEntry = {
        id: 'assistant',
        message_type: 'assistant',
        created_at: '',
        content: 'Log this meal?',
        metadata: { turnId: original, pendingTurnId: turnId },
        parts: [
          { type: 'text', text: 'Log this meal?' },
          {
            type: 'tool-log_food',
            toolCallId: 'call',
            state: 'approval-requested',
            input: {},
            approval: { id: 'a' },
          },
        ],
      };
      const settled: chatApi.ChatHistoryEntry = {
        ...pending,
        metadata: failed ? pending.metadata : { turnId: original },
        parts: [
          { type: 'text', text: 'Log this meal?' },
          {
            type: 'tool-log_food',
            toolCallId: 'call',
            state: 'output-available',
            input: {},
            output: { saved: true },
          },
        ],
      };
      const seed = chatApi.mapHistoryToInitialMessages([pending]);
      mockUseChatHistory.mockReturnValue({
        ...mockUseChatHistory(),
        data: seed,
      });
      const refresh = deferred<chatApi.ChatHistoryEntry[]>();
      const load = jest
        .spyOn(chatApi, 'loadChatHistory')
        .mockResolvedValueOnce([pending])
        .mockReturnValueOnce(refresh.promise);
      const error = 'Provider unavailable';
      if (transport === 'http') {
        const responseBody = JSON.stringify(
          failed ? { error } : { cancelled: true }
        );
        mockReconnect.mockImplementationOnce(async () => {
          if (failed) {
            mockRuntimeCallbacks.onError(new Error(error));
            mockRuntimeCallbacks.onFinish({
              isAbort: false,
              isDisconnect: false,
              isError: true,
            });
          }
          throw Object.assign(new Error(responseBody), {
            statusCode: failed ? 422 : 410,
            responseBody,
          });
        });
      } else {
        mockReconnect.mockResolvedValueOnce({
          getReader: () => ({
            read: async () => ({
              done: false,
              value: failed
                ? { type: 'error', errorText: error }
                : { type: 'abort' },
            }),
            cancel: async () => {},
            releaseLock: () => {},
          }),
        });
      }
      try {
        renderScreen();
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(seed);
        expect(mockReconnect.mock.invocationCallOrder[0]).toBeLessThan(
          load.mock.invocationCallOrder[1]!
        );
        await act(async () => {
          // The original live transport may finish while the replay is refreshing history.
          if (failed) mockRuntimeCallbacks.onError(new Error(error));
          mockRuntimeCallbacks.onFinish({
            isAbort: !failed,
            isDisconnect: false,
            isError: failed,
          });
          refresh.resolve([settled]);
        });
        await waitFor(() =>
          expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
            chatApi.mapHistoryToInitialMessages([settled])
          )
        );
        expect(mockReconnect).toHaveBeenCalledTimes(1);
        expect(load).toHaveBeenCalledTimes(2);
        if (failed) {
          expect(Toast.show).toHaveBeenCalledTimes(1);
          expect(Toast.show).toHaveBeenCalledWith(
            expect.objectContaining({ text2: error })
          );
        } else expect(Toast.show).not.toHaveBeenCalled();
        expect(expoFetch).not.toHaveBeenCalled();
      } finally {
        load.mockRestore();
      }
    }
  );

  it('keeps a transport exception recoverable and retries an interrupted post-failure history read without replay', async () => {
    const turnId = 'c37bc122-75db-4e57-aac0-e58bfff12131';
    const prompt: chatApi.ChatHistoryEntry = {
      id: 'u',
      message_type: 'user',
      content: 'request',
      created_at: '',
      metadata: { turnId },
    };
    const settled = { ...prompt, metadata: { turnId, turnState: 'failed' } };
    const seed = chatApi.mapHistoryToInitialMessages([prompt]);
    mockUseChatHistory.mockReturnValue({ ...mockUseChatHistory(), data: seed });
    const load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockResolvedValueOnce([prompt])
      .mockResolvedValueOnce([prompt])
      .mockRejectedValueOnce(Error('History offline'))
      .mockResolvedValueOnce([settled]);
    const foreground = () => {
      const listeners = jest
        .mocked(AppState.addEventListener)
        .mock.calls.filter(([event]) => event === 'change');
      listeners.forEach(([, notify]) => notify('background'));
      listeners.forEach(([, notify]) => notify('active'));
    };
    mockReconnect
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockRejectedValueOnce(
        Object.assign(Error('unprocessable'), {
          statusCode: 422,
          responseBody: JSON.stringify({ error: 'Provider failure' }),
        })
      );
    try {
      renderScreen();
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ text2: 'Connection lost' })
        )
      );
      expect(load).toHaveBeenCalledTimes(1);
      await act(async () => foreground());
      expect(load).toHaveBeenCalledTimes(3);
      expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(seed);
      await act(async () => foreground());
      await waitFor(() =>
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
          chatApi.mapHistoryToInitialMessages([settled])
        )
      );
      expect(Toast.show).toHaveBeenCalledTimes(2);
      expect(Toast.show).toHaveBeenLastCalledWith(
        expect.objectContaining({ text2: 'Provider failure' })
      );
      expect(mockReconnect).toHaveBeenCalledTimes(2);
      expect(load).toHaveBeenCalledTimes(4);
      expect(expoFetch).not.toHaveBeenCalled();
    } finally {
      load.mockRestore();
    }
  });

  it('reattaches a cold pending turn using the read-only transport then restores the saved answer', async () => {
    const turnId = 'c37bc122-75db-4e57-aac0-e58bfff12131';
    const user: chatApi.ChatHistoryEntry = {
      id: 'u',
      message_type: 'user',
      metadata: { turnId },
      parts: [],
      content: 'prompt',
      created_at: '',
    };
    const answer: chatApi.ChatHistoryEntry = {
      ...user,
      id: 'a',
      message_type: 'assistant',
      content: 'answer',
    };
    mockUseChatHistory.mockReturnValue({
      ...mockUseChatHistory(),
      data: chatApi.mapHistoryToInitialMessages([user]),
    });
    const load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockResolvedValueOnce([user])
      .mockResolvedValueOnce([user, answer]);
    const read = jest
      .fn()
      .mockResolvedValueOnce({
        done: false,
        value: { type: 'tool-input-available' },
      })
      .mockResolvedValueOnce({ done: true });
    mockReconnect.mockResolvedValueOnce({
      getReader: () => ({
        read,
        cancel: async () => {},
        releaseLock: () => {},
      }),
    });
    try {
      const screen = renderScreen();
      await waitFor(() =>
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
          chatApi.mapHistoryToInitialMessages([user, answer])
        )
      );
      expect(mockReconnect).toHaveBeenCalledTimes(1);
      expect(mockReconnect).toHaveBeenCalledWith({
        chatId: turnId,
        abortSignal: expect.anything(),
      });
      expect(read).toHaveBeenCalledTimes(2);
      expect(expoFetch).not.toHaveBeenCalled();
      // More exchanges have been saved since the immediate recovery remount.
      const latest = chatApi.mapHistoryToInitialMessages([
        user,
        answer,
        { ...answer, id: 'newer', content: 'later exchange' },
      ]);
      mockUseChatHistory.mockReturnValue({
        ...mockUseChatHistory(),
        data: latest,
      });
      mockUseActiveAiServiceSetting.mockReturnValue({
        ...mockUseActiveAiServiceSetting(),
        data: { ...ACTIVE_SETTING, id: 'new-provider' },
      });
      screen.rerenderThread();
      await waitFor(() =>
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toBe(latest)
      );
    } finally {
      load.mockRestore();
    }
  });

  it('holds the loading gate (no thread) while history is loading', async () => {
    mockUseChatHistory.mockReturnValue({
      data: undefined,
      isLoading: true,
    } as any);

    const { queryByText, queryByTestId } = renderScreen();
    // Flush the async server-config load so only the history gate remains.
    await act(async () => {
      await Promise.resolve();
    });

    expect(queryByTestId('composer-send')).toBeNull();
    expect(
      queryByText(
        'Ask Sparky anything about your nutrition, exercise, or goals.'
      )
    ).toBeNull();
  });
});

interface MockPhotoMessage {
  id?: string;
  role: 'user' | 'assistant';
  status?: { type: string };
  content: { type: 'text'; text: string }[];
  parts?: { type: 'text'; text: string }[];
  attachments: readonly unknown[];
  metadata?: unknown;
}

const mockPhotoState = globalThis as typeof globalThis & {
  __mockComposerText: string;
  __mockChatIsRunning: boolean;
  __mockChatIsEmpty: boolean;
  __mockComposerAttachments: readonly unknown[];
  __mockComposerAddAttachment: jest.Mock;
  __mockComposerRemoveAttachment: jest.Mock;
  __mockMessageState: MockPhotoMessage | undefined;
};
const photoTestState = mockPhotoState;

describe('ChatScreen photo attachments', () => {
  const mockPickCamera = jest.mocked(pickChatImageFromCamera);
  const mockPickLibrary = jest.mocked(pickChatImagesFromLibrary);

  beforeEach(() => {
    mockPickCamera.mockReset();
    mockPickLibrary.mockReset();
    jest
      .mocked(useFocusEffect)
      .mockImplementation(function useMockFocus(effect) {
        React.useEffect(effect, [effect]);
      });
  });

  afterEach(() => {
    // Unmount before removing the useEffect-backed navigation hook mock.
    cleanup();
    jest.mocked(useFocusEffect).mockReset();
    jest.restoreAllMocks();
  });

  async function openPhotoSheet() {
    const screen = renderScreen();
    fireEvent.press(await screen.findByTestId('composer-attach-photo'));
    return screen;
  }

  it('opens an icon-tile sheet instead of a system alert and dismisses the keyboard', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const keyboardSpy = jest.spyOn(Keyboard, 'dismiss');
    const screen = await openPhotoSheet();
    expect(screen.getByTestId('photo-source-grid')).toBeTruthy();
    expect(screen.getByText('Take Photo')).toBeTruthy();
    expect(screen.getByText('Choose from Library')).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(keyboardSpy).toHaveBeenCalled();
    expect(
      screen.getByTestId('composer-attach-photo').props.accessibilityState
    ).toMatchObject({ expanded: true });
    fireEvent.press(screen.getByTestId('composer-attach-photo'));
    expect(mockPhotoSheet.present).toHaveBeenCalledTimes(1);
  });

  it('opens the camera only after the sheet finishes closing', async () => {
    mockPickCamera.mockResolvedValueOnce({
      status: 'ok',
      image: {
        uri: 'file:///camera-meal.jpg',
        dataUrl: 'data:image/jpeg;base64,CAMERA_BASE64',
        name: 'camera-meal.jpg',
        mimeType: 'image/jpeg',
      },
    });

    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Take Photo'));
    expect(mockPhotoSheet.dismiss).toHaveBeenCalledTimes(1);
    expect(mockPickCamera).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Choose from Library'));
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickLibrary).not.toHaveBeenCalled();

    expect(mockPickCamera).toHaveBeenCalled();
    expect(photoTestState.__mockComposerAddAttachment).toHaveBeenCalledWith({
      type: 'image',
      name: 'camera-meal.jpg',
      contentType: 'image/jpeg',
      content: [
        {
          type: 'image',
          image: 'data:image/jpeg;base64,CAMERA_BASE64',
          filename: 'camera-meal.jpg',
        },
      ],
    });
  });

  it('shows a permission toast when camera access is denied', async () => {
    mockPickCamera.mockResolvedValueOnce({ status: 'denied' });

    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Take Photo'));
    await act(async () => mockPhotoSheet.finishDismiss());

    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        text1: 'Camera permission needed',
        text2: 'Enable camera access to add a photo.',
      })
    );
    expect(photoTestState.__mockComposerAddAttachment).not.toHaveBeenCalled();
  });

  it('attaches selected photos from the library', async () => {
    mockPickLibrary.mockResolvedValueOnce([
      {
        uri: 'file:///lib-1.jpg',
        dataUrl: 'data:image/jpeg;base64,LIB1',
        name: 'lib-1.jpg',
        mimeType: 'image/jpeg',
        takenAt: '2026-12-03 12:40',
      },
      {
        uri: 'file:///lib-2.jpg',
        dataUrl: 'data:image/jpeg;base64,LIB2',
        name: 'lib-2.jpg',
        mimeType: 'image/jpeg',
      },
    ]);

    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Choose from Library'));
    expect(mockPickLibrary).not.toHaveBeenCalled();
    await act(async () => mockPhotoSheet.finishDismiss());

    expect(mockPickLibrary).toHaveBeenCalledWith(5);
    expect(
      photoTestState.__mockComposerAddAttachment.mock.calls.map(
        ([attachment]) => attachment.content
      )
    ).toEqual([
      [
        {
          type: 'image',
          image: 'data:image/jpeg;base64,LIB1',
          filename: 'lib-1.jpg',
          providerMetadata: { sparky: { takenAt: '2026-12-03 12:40' } },
        },
      ],
      [
        {
          type: 'image',
          image: 'data:image/jpeg;base64,LIB2',
          filename: 'lib-2.jpg',
        },
      ],
    ]);
  });

  it('can dismiss and reopen the sheet without opening a native picker', async () => {
    const screen = await openPhotoSheet();
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickCamera).not.toHaveBeenCalled();
    expect(mockPickLibrary).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('composer-attach-photo').props.accessibilityState
    ).toMatchObject({ expanded: false });
    fireEvent.press(screen.getByTestId('composer-attach-photo'));
    expect(mockPhotoSheet.present).toHaveBeenCalledTimes(2);
  });

  it('does not open a queued picker after leaving chat', async () => {
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Take Photo'));
    screen.unmount();
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickCamera).not.toHaveBeenCalled();
  });

  it('drops the queued selection if a response starts before dismissal finishes', async () => {
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Take Photo'));
    photoTestState.__mockChatIsRunning = true;
    screen.rerenderThread();
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickCamera).not.toHaveBeenCalled();
  });

  it('leaves normal Send availability to the runtime, including image-only messages', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    expect(
      screen.UNSAFE_getByType(ComposerPrimitive.Send).props.disabled
    ).toBeUndefined();
    photoTestState.__mockComposerAttachments = [
      {
        id: 'photo',
        type: 'image',
        content: [{ type: 'image', image: 'data:image/jpeg;base64,PHOTO' }],
      },
    ];
    screen.rerenderThread();
    expect(
      screen.UNSAFE_getByType(ComposerPrimitive.Send).props.disabled
    ).toBeUndefined();
  });

  it('keeps Send disabled while the native picker is open', async () => {
    let finishPick:
      | ((value: Awaited<ReturnType<typeof pickChatImageFromCamera>>) => void)
      | undefined;
    mockPickCamera.mockReturnValueOnce(
      new Promise((resolve) => {
        finishPick = resolve;
      })
    );
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Take Photo'));
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(
      screen.getByTestId('composer-send').props.accessibilityState
    ).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('composer-attach-photo')).toBeDisabled();
    await act(async () => finishPick?.({ status: 'cancelled' }));
    expect(screen.getByTestId('composer-attach-photo')).toBeEnabled();
  });

  it('discards native picker results after leaving chat', async () => {
    const pending =
      deferred<Awaited<ReturnType<typeof pickChatImagesFromLibrary>>>();
    mockPickLibrary.mockReturnValueOnce(pending.promise);
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Choose from Library'));
    await act(async () => mockPhotoSheet.finishDismiss());
    screen.unmount();
    await act(async () =>
      pending.resolve([
        {
          uri: 'file:///late.jpg',
          dataUrl: 'data:image/jpeg;base64,LATE',
          name: 'late.jpg',
          mimeType: 'image/jpeg',
        },
      ])
    );
    expect(photoTestState.__mockComposerAddAttachment).not.toHaveBeenCalled();
  });

  it('unlocks the picker after an error and allows retrying', async () => {
    mockPickLibrary.mockRejectedValueOnce(new Error('Cannot decode photo'));
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Choose from Library'));
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', text1: 'Could not add photo' })
    );
    expect(screen.getByTestId('composer-attach-photo')).toBeEnabled();
    mockPickLibrary.mockResolvedValueOnce([]);
    fireEvent.press(screen.getByTestId('composer-attach-photo'));
    fireEvent.press(screen.getByText('Choose from Library'));
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickLibrary).toHaveBeenCalledTimes(2);
  });

  it('respects the available slots even if the native picker returns extra photos', async () => {
    photoTestState.__mockComposerAttachments = Array.from(
      { length: 4 },
      (_, index) => ({
        id: String(index),
        type: 'image',
        content: [{ type: 'image', image: 'data:image/jpeg;base64,EXISTING' }],
      })
    );
    mockPickLibrary.mockResolvedValueOnce(
      Array.from({ length: 3 }, (_, index) => ({
        uri: `file:///photo-${index}.jpg`,
        dataUrl: `data:image/jpeg;base64,PHOTO${index}`,
        name: `photo-${index}.jpg`,
        mimeType: 'image/jpeg',
      }))
    );
    const screen = await openPhotoSheet();
    fireEvent.press(screen.getByText('Choose from Library'));
    await act(async () => mockPhotoSheet.finishDismiss());
    expect(mockPickLibrary).toHaveBeenCalledWith(1);
    expect(photoTestState.__mockComposerAddAttachment).toHaveBeenCalledTimes(1);
  });

  it('cannot open the sheet at the five-photo limit', async () => {
    photoTestState.__mockComposerAttachments = Array.from(
      { length: 5 },
      (_, index) => ({
        id: String(index),
        type: 'image',
        content: [{ type: 'image', image: 'data:image/jpeg;base64,IMAGE' }],
      })
    );
    const screen = renderScreen();
    const button = await screen.findByTestId('composer-attach-photo');
    expect(button).toBeDisabled();
    fireEvent.press(button);
    expect(mockPhotoSheet.present).not.toHaveBeenCalled();
  });

  it('renders pending composer image attachments, opens lightbox on tap, and removes on close', async () => {
    photoTestState.__mockComposerAttachments = [
      {
        id: 'att-1',
        type: 'image',
        name: 'bowl.jpg',
        content: [{ type: 'image', image: 'data:image/jpeg;base64,BOWL' }],
      },
    ];

    const screen = renderScreen();
    const thumb = await screen.findByTestId('composer-attachment-0');
    const removeBtn = screen.getByTestId('composer-attachment-remove-0');

    fireEvent.press(thumb);
    expect(screen.getByTestId('lightbox-close')).toBeTruthy();

    fireEvent.press(removeBtn);
    expect(photoTestState.__mockComposerRemoveAttachment).toHaveBeenCalledWith({
      id: 'att-1',
    });
  });

  it('renders user message image attachments and hides the empty text bubble and Copy button for image-only messages', async () => {
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = {
      id: 'msg-img-only',
      role: 'user',
      status: { type: 'complete' },
      content: [],
      parts: [],
      attachments: [
        {
          id: '0',
          type: 'image',
          name: 'plate.jpg',
          content: [{ type: 'image', image: 'data:image/jpeg;base64,PLATE' }],
        },
      ],
    };

    const screen = renderScreen();
    expect(await screen.findByTestId('message-attachment-0')).toBeTruthy();
    expect(screen.queryByTestId('user-message-bubble')).toBeNull();
    expect(screen.queryByText('Copy')).toBeNull();

    photoTestState.__mockMessageState = {
      id: 'msg-img-text',
      role: 'user',
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'How many calories in this?' }],
      parts: [{ type: 'text', text: 'How many calories in this?' }],
      attachments: [
        {
          id: '0',
          type: 'image',
          name: 'plate.jpg',
          content: [{ type: 'image', image: 'data:image/jpeg;base64,PLATE' }],
        },
      ],
    };
    screen.rerenderThread();

    expect(screen.getByTestId('message-attachment-0')).toBeTruthy();
    expect(screen.getByTestId('user-message-bubble')).toBeTruthy();
    expect(screen.getByText('How many calories in this?')).toBeTruthy();
    expect(screen.getByText('Copy')).toBeTruthy();
  });
});

describe('ChatScreen tool calls', () => {
  it('keeps the approval card when a new message drops an unanswered approval', async () => {
    photoTestState.__mockChatIsEmpty = false;
    const show = (call: object) => {
      const parts = [
        {
          type: 'tool-call',
          toolCallId: 'call',
          toolName: 'sparky_manage_food',
          args: {},
          argsText: '{}',
          ...call,
        },
      ] as never;
      photoTestState.__mockMessageState = {
        id: 'skipped',
        role: 'assistant',
        status: { type: 'complete' },
        content: parts,
        parts,
        attachments: [],
      };
    };
    show({ approval: { id: 'approval' } });
    const screen = renderScreen();
    expect(await screen.findByText('approval pending')).toBeTruthy();

    show({ isError: true });
    screen.rerenderThread();
    expect(screen.getByText('approval cancelled')).toBeTruthy();
  });
});

describe('ChatScreen coach messages', () => {
  beforeAll(() => {
    i18n.addResourceBundle(
      'en',
      'translation',
      { coaches: en.coaches },
      true,
      true
    );
  });

  beforeEach(() => {
    jest.mocked(Clipboard.setString).mockClear();
    jest
      .mocked(useFocusEffect)
      .mockImplementation(function useMockFocus(effect) {
        React.useEffect(effect, [effect]);
      });
  });

  afterEach(() => {
    cleanup();
    jest.mocked(useFocusEffect).mockReset();
    jest.restoreAllMocks();
  });

  it('renders and copies the translated template for a fallback coach message and hides Retry', async () => {
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = {
      id: 'coach-fallback-1',
      role: 'assistant',
      status: { type: 'complete' },
      content: [
        {
          type: 'text',
          text: 'Coach note (daily_outlook): verdict normal, sleep_minutes_vs_avg -36, training_load_ratio 1.1.',
        },
      ],
      parts: [
        {
          type: 'text',
          text: 'Coach note (daily_outlook): verdict normal, sleep_minutes_vs_avg -36, training_load_ratio 1.1.',
        },
      ],
      attachments: [],
      metadata: {
        custom: {
          coach: {
            nudgeId: 'n1',
            coachId: 'c1',
            builtinKey: 'daily_outlook',
            name: null,
            source: 'template_fallback',
            kind: 'outlook',
            because: [
              {
                signal: 'sleep_minutes_vs_avg',
                value: -36,
                op: 'gt',
                threshold: -90,
              },
              {
                signal: 'training_load_ratio',
                value: 1.1,
                op: 'lte',
                threshold: 1.5,
              },
            ],
            templateKey: 'coaches.templates.daily_outlook.outlook.normal',
            templateParams: {
              verdict: 'normal',
              sleep_minutes_vs_avg: -36,
              training_load_ratio: 1.1,
            },
          },
        },
      },
    };

    const screen = renderScreen();
    expect(
      await screen.findByText(
        'A normal training day: sleep and training load look steady.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/Coach note \(daily_outlook\)/)).toBeNull();
    expect(screen.queryByText('Retry')).toBeNull();

    fireEvent.press(screen.getByTestId('message-copy-button'));
    expect(Clipboard.setString).toHaveBeenCalledWith(
      'A normal training day: sleep and training load look steady.'
    );
  });

  it('normalizes and interpolates weekly review parameters when rendering and copying', async () => {
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = {
      id: 'coach-weekly-1',
      role: 'assistant',
      status: { type: 'complete' },
      content: [
        {
          type: 'text',
          text: 'Coach note (weekly review). Days logged: 6, Average intake: 95%.',
        },
      ],
      parts: [
        {
          type: 'text',
          text: 'Coach note (weekly review). Days logged: 6, Average intake: 95%.',
        },
      ],
      attachments: [],
      metadata: {
        custom: {
          coach: {
            nudgeId: 'n3',
            coachId: 'c2',
            builtinKey: 'weekly_review',
            name: null,
            source: 'template_fallback',
            because: [],
            templateKey: 'coaches.templates.weekly_review.weekly',
            templateParams: {
              average_intake_percent_of_target: 95,
              days_logged: 6,
            },
          },
        },
      },
    };

    const screen = renderScreen();
    const expected =
      'Your week: your weighted average intake was about 95% of your calorie target over 6 logged days.';
    expect(await screen.findByText(expected)).toBeTruthy();
    expect(screen.queryByText(/Coach note \(weekly review\)/)).toBeNull();
    expect(screen.queryByText('Retry')).toBeNull();

    fireEvent.press(screen.getByTestId('message-copy-button'));
    expect(Clipboard.setString).toHaveBeenCalledWith(expected);
  });

  it('hides Retry on AI-authored coach messages while showing Retry on normal assistant replies', async () => {
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = {
      id: 'coach-ai-1',
      role: 'assistant',
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'Great day to stick to your plan.' }],
      parts: [{ type: 'text', text: 'Great day to stick to your plan.' }],
      attachments: [],
      metadata: {
        custom: {
          coach: {
            nudgeId: 'n2',
            coachId: 'c1',
            builtinKey: 'daily_outlook',
            name: null,
            source: 'ai',
            because: [],
          },
        },
      },
    };

    const screen = renderScreen();
    expect(
      await screen.findByText('Great day to stick to your plan.')
    ).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();

    photoTestState.__mockMessageState = {
      id: 'assistant-normal-1',
      role: 'assistant',
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'Regular Sparky answer.' }],
      parts: [{ type: 'text', text: 'Regular Sparky answer.' }],
      attachments: [],
    };
    screen.rerenderThread();

    expect(screen.getByText('Regular Sparky answer.')).toBeTruthy();
    expect(screen.getByText('Retry')).toBeTruthy();
  });

  it('shows timestamps on coach, assistant, and user messages and hides them when disabled', async () => {
    useAppPreferencesStore.setState({ chatTimestampsVisible: true });
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = {
      id: 'coach-ts-1',
      role: 'assistant',
      status: { type: 'complete' },
      content: [{ type: 'text', text: 'Great job logging 38 minutes!' }],
      parts: [{ type: 'text', text: 'Great job logging 38 minutes!' }],
      attachments: [],
      metadata: {
        custom: {
          createdAt: '2026-12-24T14:05:00.000Z',
          savedMessageId: 'coach-ts-1',
          coach: {
            nudgeId: 'n-ts',
            coachId: 'c-ts',
            builtinKey: 'training',
            name: null,
            source: 'ai',
            because: [],
          },
        },
      },
    };

    const screen = renderScreen();
    expect(
      await screen.findByText('Great job logging 38 minutes!')
    ).toBeTruthy();
    expect(screen.getByTestId('coach-message-header')).toBeTruthy();
    const coachTs = screen.getByTestId('message-timestamp');
    expect(coachTs.props.children).toMatch(/^· /);

    // Non-coach user message also shows its timestamp.
    photoTestState.__mockMessageState = {
      id: 'user-ts-1',
      role: 'user',
      content: [{ type: 'text', text: 'Thanks!' }],
      parts: [{ type: 'text', text: 'Thanks!' }],
      attachments: [],
      metadata: {
        custom: {
          createdAt: '2026-12-24T14:10:00.000Z',
          savedMessageId: 'user-ts-1',
        },
      },
    };
    screen.rerenderThread();
    expect(screen.getByTestId('message-timestamp')).toBeTruthy();

    // Turning the preference off hides timestamps everywhere.
    act(() => {
      useAppPreferencesStore.getState().setChatTimestampsVisible(false);
    });
    expect(screen.queryByTestId('message-timestamp')).toBeNull();

    // Restore default so later tests stay clean.
    act(() => {
      useAppPreferencesStore.getState().setChatTimestampsVisible(true);
    });
  });
});

describe('ChatScreen coach thread without an AI provider', () => {
  const REPLY_HINT = 'Add an AI provider in Settings to reply to your coaches.';
  const coachMessage = {
    id: 'coach-1',
    role: 'assistant' as const,
    status: { type: 'complete' as const },
    content: [{ type: 'text' as const, text: 'You slept less this week.' }],
    parts: [{ type: 'text' as const, text: 'You slept less this week.' }],
    attachments: [],
  };
  const history = [
    { id: 'coach-1', role: 'assistant', parts: coachMessage.parts },
  ];

  beforeEach(() => {
    mockCoaches.available = true;
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: null,
      isLoading: false,
    } as any);
    mockUseChatHistory.mockReturnValue({
      data: history,
      isLoading: false,
    } as any);
    photoTestState.__mockChatIsEmpty = false;
    photoTestState.__mockMessageState = coachMessage;
  });

  it('shows the messages with a hint in place of the composer', async () => {
    const screen = renderScreen('c1');

    expect(await screen.findByText('You slept less this week.')).toBeTruthy();
    expect((global as any).__mockCapturedMessages).toEqual(history);
    expect(screen.getByText(REPLY_HINT)).toBeTruthy();
    expect(screen.queryByTestId('composer-send')).toBeNull();
    expect(screen.queryByText(/No active AI provider/i)).toBeNull();
  });

  it('offers no Retry, because nothing can answer', async () => {
    const screen = renderScreen('c1');

    expect(await screen.findByText('You slept less this week.')).toBeTruthy();
    expect(screen.getByText('Copy')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('offers no starter suggestions in an empty thread', async () => {
    photoTestState.__mockChatIsEmpty = true;
    photoTestState.__mockMessageState = undefined;
    mockUseChatHistory.mockReturnValue({ data: [], isLoading: false } as any);
    const screen = renderScreen('c1');

    expect(await screen.findByText(REPLY_HINT)).toBeTruthy();
    expect(screen.queryByTestId(/^suggestion-/)).toBeNull();
  });

  it('keeps the provider prompt for the Sparky chat and marks nothing read', async () => {
    const screen = renderScreen();

    expect(await screen.findByText(/No active AI provider/i)).toBeTruthy();
    expect(screen.queryByText('You slept less this week.')).toBeNull();
    expect(mockCoaches.markRead).not.toHaveBeenCalled();
  });

  it('marks the thread read once its messages are on screen', async () => {
    mockUseChatHistory.mockReturnValue({
      data: undefined,
      isLoading: true,
    } as any);
    const screen = renderScreen('c1');
    await act(async () => {});
    expect(mockCoaches.markRead).not.toHaveBeenCalled();

    mockUseChatHistory.mockReturnValue({
      data: history,
      isLoading: false,
    } as any);
    screen.rerenderThread();

    expect(await screen.findByText('You slept less this week.')).toBeTruthy();
    expect(mockCoaches.markRead).toHaveBeenCalledTimes(1);
    expect(mockCoaches.markRead).toHaveBeenCalledWith({
      coachId: 'c1',
      upToMessageId: 'coach-1',
    });
  });

  it('leaves a message unread that a refetch brings in behind the open thread', async () => {
    const screen = renderScreen('c1');
    expect(await screen.findByText('You slept less this week.')).toBeTruthy();
    expect(mockCoaches.markRead).toHaveBeenCalledTimes(1);

    mockUseChatHistory.mockReturnValue({
      data: [...history, { ...history[0], id: 'coach-2' }],
      isLoading: false,
    } as any);
    screen.rerenderThread();
    await act(async () => {});

    expect(mockCoaches.markRead).toHaveBeenCalledTimes(1);
  });

  it('marks nothing read when the thread has no messages', async () => {
    mockUseChatHistory.mockReturnValue({ data: [], isLoading: false } as any);
    const screen = renderScreen('c1');

    expect(await screen.findByText(REPLY_HINT)).toBeTruthy();
    expect(mockCoaches.markRead).not.toHaveBeenCalled();
  });

  it('offers a retry and leaves the thread unread when loading its messages failed', async () => {
    const refetch = jest.fn();
    mockUseChatHistory.mockReturnValue({
      data: undefined,
      isLoading: false,
      refetch,
    } as any);
    const screen = renderScreen('c1');

    expect(
      await screen.findByText('Something went wrong. Tap retry to try again.')
    ).toBeTruthy();
    expect(screen.queryByText(REPLY_HINT)).toBeNull();
    expect(mockCoaches.markRead).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('Retry'));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the open conversation when the provider goes away and comes back', async () => {
    const withProvider = { data: ACTIVE_SETTING, isLoading: false } as any;
    mockUseActiveAiServiceSetting.mockReturnValue(withProvider);
    const screen = renderScreen('c1');
    expect(await screen.findByTestId('composer-send')).toBeTruthy();
    const mounts = mockRuntimeMount.mock.calls.length;

    mockUseActiveAiServiceSetting.mockReturnValue({
      data: null,
      isLoading: false,
    } as any);
    screen.rerenderThread();
    expect(await screen.findByText(REPLY_HINT)).toBeTruthy();
    expect(screen.queryByTestId('composer-send')).toBeNull();

    mockUseActiveAiServiceSetting.mockReturnValue(withProvider);
    screen.rerenderThread();
    expect(await screen.findByTestId('composer-send')).toBeTruthy();

    // A new runtime would start from the history loaded on opening, without
    // what was said since.
    expect(mockRuntimeMount).toHaveBeenCalledTimes(mounts);
  });

  it('marks the thread read and keeps the composer with a provider', async () => {
    mockUseActiveAiServiceSetting.mockReturnValue({
      data: ACTIVE_SETTING,
      isLoading: false,
    } as any);
    const screen = renderScreen('c1');

    expect(await screen.findByTestId('composer-send')).toBeTruthy();
    expect(screen.queryByText(REPLY_HINT)).toBeNull();
    expect(mockCoaches.markRead).toHaveBeenCalledWith({
      coachId: 'c1',
      upToMessageId: 'coach-1',
    });
  });
});

describe('ChatScreen coach thread after recovering a turn', () => {
  const turnId = 'c37bc122-75db-4e57-aac0-e58bfff12131';
  const user: chatApi.ChatHistoryEntry = {
    id: 'u',
    message_type: 'user',
    metadata: { turnId },
    parts: [],
    content: 'prompt',
    created_at: '',
  };
  const answer: chatApi.ChatHistoryEntry = {
    ...user,
    id: 'a',
    message_type: 'assistant',
    content: 'answer',
  };
  const nudge: chatApi.ChatHistoryEntry = {
    ...answer,
    id: 'nudge',
    metadata: {},
    content: 'came in meanwhile',
  };
  let load: jest.SpyInstance;

  const showHistory = (entries: chatApi.ChatHistoryEntry[]) => {
    const data = chatApi.mapHistoryToInitialMessages(entries);
    mockUseChatHistory.mockReturnValue({ data, isLoading: false } as any);
    return data;
  };
  const shownMessages = () =>
    Reflect.get(globalThis, '__mockCapturedMessages') as unknown;

  beforeEach(() => {
    mockCoaches.available = true;
    showHistory([user]);
    load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockResolvedValue([user, answer, nudge]);
  });

  afterEach(() => {
    load.mockRestore();
  });

  const renderRecovered = async () => {
    const screen = renderScreen('c1');
    await waitFor(() =>
      expect(shownMessages()).toEqual(
        chatApi.mapHistoryToInitialMessages([user, answer, nudge])
      )
    );
    return screen;
  };

  it('marks the thread read up to the newest recovered message', async () => {
    await renderRecovered();

    expect(mockCoaches.markRead).toHaveBeenLastCalledWith({
      coachId: 'c1',
      upToMessageId: 'nudge',
    });
  });

  it('shows the loaded history, not the recovered one, after switching away and back', async () => {
    const screen = await renderRecovered();

    showHistory([]);
    screen.rerenderThread('c2');
    await waitFor(() => expect(shownMessages()).toEqual([]));

    const latest = showHistory([
      user,
      answer,
      nudge,
      { ...answer, id: 'newer', metadata: {}, content: 'later exchange' },
    ]);
    screen.rerenderThread('c1');

    await waitFor(() => expect(shownMessages()).toBe(latest));
    expect(mockCoaches.markRead).toHaveBeenLastCalledWith({
      coachId: 'c1',
      upToMessageId: 'newer',
    });
  });
});

describe('ChatScreen with several chats', () => {
  const chats = [
    { id: 'c1', title: 'Race week', last_message_at: '2026-12-30T10:00:00Z' },
    { id: null, title: 'First', last_message_at: '2026-12-29T10:00:00Z' },
  ];
  const historyFor = () => mockUseChatHistory.mock.lastCall?.[0];
  // A new chat is saved first, so its request comes as a promise.
  const send = async () =>
    (await mockTransportOptions.prepareSendMessagesRequest!({
      messages: [{ role: 'user' }],
    })) as { body: Record<string, unknown> };
  const confirm = (alert: jest.SpyInstance) =>
    alert.mock.lastCall[2][1].onPress();
  let alert: jest.SpyInstance;
  const trash = () =>
    mockNavigation.setOptions.mock.calls
      .at(-1)[0]
      .unstable_headerRightItems()[0];

  beforeEach(() => {
    mockChats.data = chats;
    mockCreateChat.mockResolvedValue({ id: 'c2' });
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => alert.mockRestore());

  it('opens the chat used last and sends to it', async () => {
    const screen = renderScreen();
    expect(
      await screen.findByLabelText('Race week. Show your chats')
    ).toBeTruthy();
    expect(historyFor()).toEqual({
      enabled: true,
      coachId: null,
      chatId: 'c1',
    });
    const { body } = await send();
    expect(body.chatId).toBe('c1');
    expect(body.conversationId).toMatch(/:c1$/);
  });

  it('sends to the original chat as before', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    fireEvent.press(screen.getByTestId('chat-row-original'));
    expect(historyFor()).toEqual({
      enabled: true,
      coachId: null,
      chatId: null,
    });
    const { body } = await send();
    expect(body).not.toHaveProperty('chatId');
    expect(body).not.toHaveProperty('conversationId');
  });

  it('saves a new chat once, with its first message, and keeps the thread', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    fireEvent.press(screen.getByTestId('chat-list-new'));
    expect(screen.getByLabelText('New chat. Show your chats')).toBeTruthy();
    expect(mockCreateChat).not.toHaveBeenCalled();
    expect(trash().disabled).toBe(true);
    expect(historyFor()).toMatchObject({ enabled: false });
    const mounted = mockRuntimeMount.mock.calls.length;

    await act(async () => {
      expect((await send()).body.chatId).toBe('c2');
    });
    await act(async () => {
      expect((await send()).body.chatId).toBe('c2');
    });
    expect(mockCreateChat).toHaveBeenCalledTimes(1);
    expect(mockRuntimeMount).toHaveBeenCalledTimes(mounted);
    // Loading its history now would replace the thread.
    expect(historyFor()).toMatchObject({ enabled: false, chatId: 'c2' });

    fireEvent.press(screen.getByTestId('chat-row-c1'));
    expect(historyFor()).toMatchObject({ enabled: true, chatId: 'c1' });
  });

  it('leaves a newer chat alone when an older one is saved late', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    let saveFirst: (chat: { id: string }) => void = () => {};
    mockCreateChat.mockReturnValueOnce(
      new Promise((resolve) => (saveFirst = resolve))
    );
    fireEvent.press(screen.getByTestId('chat-list-new'));
    const first = send();
    fireEvent.press(screen.getByTestId('chat-list-new'));
    mockCreateChat.mockResolvedValueOnce({ id: 'c3' });
    await act(async () => {
      expect((await send()).body.chatId).toBe('c3');
    });
    const mounted = mockRuntimeMount.mock.calls.length;
    await act(async () => {
      saveFirst({ id: 'c2' });
      await first;
    });
    expect(historyFor()).toMatchObject({ enabled: false, chatId: 'c3' });
    expect(mockRuntimeMount).toHaveBeenCalledTimes(mounted);
  });

  it('saves another chat for a new one opened after a look at a coach', async () => {
    mockCoaches.available = true;
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    let saveFirst: (chat: { id: string }) => void = () => {};
    mockCreateChat.mockReturnValueOnce(
      new Promise((resolve) => (saveFirst = resolve))
    );
    fireEvent.press(screen.getByTestId('chat-list-new'));
    const first = send();
    screen.rerenderThread('coach-1');
    screen.rerenderThread(undefined);
    await act(async () => {
      saveFirst({ id: 'c2' });
      await first;
    });
    // The thread on screen is empty, and its first message saves its own chat.
    expect(historyFor()).toMatchObject({ enabled: false, chatId: undefined });
    mockCreateChat.mockResolvedValueOnce({ id: 'c3' });
    await act(async () => {
      expect((await send()).body.chatId).toBe('c3');
    });
  });

  it.each([
    ['another provider', [{ ...ACTIVE_SETTING, id: 'other' }]],
    ['a provider that was gone for a moment', [null, ACTIVE_SETTING]],
  ])('saves another chat for a new one shown with %s', async (_, settings) => {
    const composer = global as unknown as { __mockComposerText: string };
    mockRuntimeMount.mockImplementation(() => {
      composer.__mockComposerText = '';
    });
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    let saveFirst: (chat: { id: string }) => void = () => {};
    mockCreateChat.mockReturnValueOnce(
      new Promise((resolve) => (saveFirst = resolve))
    );
    fireEvent.press(screen.getByTestId('chat-list-new'));
    const first = send();
    composer.__mockComposerText = 'a follow-up';
    for (const data of settings) {
      mockUseActiveAiServiceSetting.mockReturnValue({
        ...mockUseActiveAiServiceSetting(),
        data,
      });
      screen.rerenderThread();
    }
    await screen.findByTestId('composer-send');
    await act(async () => {
      // The chat in the list stands for the one that was saved.
      saveFirst({ id: 'c1' });
      await first;
    });
    expect(historyFor()).toMatchObject({ enabled: false, chatId: undefined });
    expect(composer.__mockComposerText).toBe('');
    mockCreateChat.mockResolvedValueOnce({ id: 'c3' });
    await act(async () => {
      expect((await send()).body.chatId).toBe('c3');
    });
    fireEvent.press(screen.getByTestId('chat-row-c1'));
    expect(composer.__mockComposerText).toBe('a follow-up');
    mockRuntimeMount.mockReset();
  });

  it('loads a chat again when its provider was gone for a moment', async () => {
    mockUseChatHistory.mockImplementation(
      jest.requireActual('../../src/hooks/useChatHistory').useChatHistory
    );
    const entry = (id: string): chatApi.ChatHistoryEntry => ({
      id,
      message_type: 'user',
      content: id,
      created_at: '',
    });
    const load = jest
      .spyOn(chatApi, 'loadChatHistory')
      .mockResolvedValue([entry('first')]);
    const shown = (...ids: string[]) =>
      waitFor(() =>
        expect(Reflect.get(globalThis, '__mockCapturedMessages')).toEqual(
          chatApi.mapHistoryToInitialMessages(ids.map(entry))
        )
      );
    const reset = jest.spyOn(QueryClient.prototype, 'resetQueries');
    const provide = (data: typeof ACTIVE_SETTING | null) =>
      mockUseActiveAiServiceSetting.mockReturnValue({
        ...mockUseActiveAiServiceSetting(),
        data,
      });
    try {
      // Opened without one, it is loading already.
      provide(null);
      const screen = renderScreen();
      await screen.findByText(/No active AI provider/);
      fireEvent.press(screen.getByTestId('chat-row-original'));
      provide(ACTIVE_SETTING);
      screen.rerenderThread();
      await shown('first');
      expect(reset).not.toHaveBeenCalled();
      // Said since the chat was opened.
      load.mockResolvedValue([entry('first'), entry('since')]);
      for (const data of [null, ACTIVE_SETTING]) {
        provide(data);
        screen.rerenderThread();
      }
      await shown('first', 'since');
      // Every other thread's key starts with the original chat's.
      expect(reset.mock.calls).toEqual([
        [{ queryKey: ['chatHistory'], exact: true }],
      ]);
    } finally {
      reset.mockRestore();
      load.mockRestore();
    }
  });

  it('keeps what was typed while a new chat was being saved', async () => {
    const composer = global as unknown as { __mockComposerText: string };
    mockRuntimeMount.mockImplementation(() => {
      composer.__mockComposerText = '';
    });
    try {
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      let save: (chat: { id: string }) => void = () => {};
      mockCreateChat.mockReturnValueOnce(
        new Promise((resolve) => (save = resolve))
      );
      fireEvent.press(screen.getByTestId('chat-list-new'));
      const first = send();
      composer.__mockComposerText = 'a follow-up';
      fireEvent.press(screen.getByTestId('chat-row-original'));
      await act(async () => {
        // The chat in the list stands for the one that was saved.
        save({ id: 'c1' });
        await first;
      });
      fireEvent.press(screen.getByTestId('chat-list-new'));
      expect(composer.__mockComposerText).toBe('');
      fireEvent.press(screen.getByTestId('chat-row-c1'));
      expect(composer.__mockComposerText).toBe('a follow-up');
    } finally {
      mockRuntimeMount.mockReset();
    }
  });

  it('gives what was typed back to New when the chat cannot be saved', async () => {
    const composer = global as unknown as { __mockComposerText: string };
    mockRuntimeMount.mockImplementation(() => {
      composer.__mockComposerText = '';
    });
    try {
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      let fail: (error: Error) => void = () => {};
      mockCreateChat.mockReturnValueOnce(
        new Promise((_, reject) => (fail = reject))
      );
      fireEvent.press(screen.getByTestId('chat-list-new'));
      const first = send().catch(() => {});
      composer.__mockComposerText = 'a follow-up';
      fireEvent.press(screen.getByTestId('chat-row-original'));
      await act(async () => {
        fail(new Error('offline'));
        await first;
      });
      fireEvent.press(screen.getByTestId('chat-list-new'));
      expect(composer.__mockComposerText).toBe('a follow-up');
    } finally {
      mockRuntimeMount.mockReset();
    }
  });

  it('starts a new chat empty, whatever the original has cached', async () => {
    mockUseChatHistory.mockReturnValue({
      data: [{ id: 'old', role: 'user', parts: [] }],
      isLoading: false,
    } as any);
    const captured = () => Reflect.get(globalThis, '__mockCapturedMessages');
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    expect(captured()).toHaveLength(1);
    fireEvent.press(screen.getByTestId('chat-list-new'));
    expect(captured()).toEqual([]);
  });

  it('starts a new conversation in the original chat once it was deleted', async () => {
    const conversation = () =>
      (mockTransportOptions as unknown as { body: { conversationId: string } })
        .body.conversationId;
    mockChats.data = [chats[1]!];
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    const before = conversation();
    expect(before).toBeTruthy();
    act(() => trash().onPress());
    act(() => confirm(alert));
    act(() => mockChats.remove.mock.lastCall[1].onSuccess());
    fireEvent.press(screen.getByTestId('chat-row-original'));
    expect(conversation()).toBeTruthy();
    expect(conversation()).not.toBe(before);
  });

  it('answers an approval in the conversation that asked, also from another device', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    const { body } = (await mockTransportOptions.prepareSendMessagesRequest!({
      messages: [
        {
          role: 'assistant',
          parts: [],
          metadata: { chat_conversation_id: 'in the browser' },
        },
      ],
    })) as { body: Record<string, unknown> };
    expect(body.conversationId).toBe('in the browser');
  });

  it.each([
    ['left while it was saved', false, { ok: true }, 1, false],
    ['stopped, then left', true, { ok: true }, 0, false],
    [
      'left, and says so when it is refused',
      false,
      {
        ok: false,
        status: 429,
        json: async () => ({ error: 'Too many.' }),
      },
      1,
      true,
    ],
  ])(
    'sends a first message whose chat was %s',
    async (_name, isStopped, reply, times, isShown) => {
      jest
        .mocked(expoFetch)
        .mockReset()
        .mockImplementation(async (_url, init) => {
          if (init?.signal?.aborted) throw init.signal.reason;
          return reply as never;
        });
      const toast = jest.spyOn(Toast, 'show').mockImplementation(() => {});
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      fireEvent.press(screen.getByTestId('chat-list-new'));
      const { fetch } = mockTransportOptions as unknown as {
        fetch: typeof globalThis.fetch;
      };
      const cut = new AbortController();
      // The library sends with a copy, made like this.
      const Copied = mockTransport.constructor as new (
        options: object
      ) => typeof mockTransport;
      new Copied(mockTransportOptions).sendMessages({
        abortSignal: cut.signal,
      });
      if (isStopped) cut.abort();
      fireEvent.press(screen.getByTestId('chat-row-original'));
      cut.abort();
      await expect(
        fetch('/stream', { method: 'POST', signal: cut.signal })
      ).rejects.toBeDefined();
      expect(
        jest.mocked(expoFetch).mock.calls.filter(([, init]) => !init?.signal)
      ).toHaveLength(times);
      expect(
        toast.mock.calls.some(([shown]) => shown.text2 === 'Too many.')
      ).toBe(isShown);
      toast.mockRestore();
    }
  );

  it.each([
    ['did not arrive', 404, 'did not get your last message'],
    ['arrived', 410, undefined],
    ['cannot be asked for', 502, 'Could not check whether'],
  ])(
    'checks on a message whose chat was left while it was sent: it %s',
    async (_name, status, shown) => {
      const toast = jest.spyOn(Toast, 'show').mockImplementation(() => {});
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      await act(async () => {
        await send();
      });
      const { fetch } = mockTransportOptions as unknown as {
        fetch: typeof globalThis.fetch;
      };
      jest
        .mocked(expoFetch)
        .mockReset()
        .mockImplementation(async (url, init) => {
          if (String(url).includes('/turns/'))
            return { ok: false, status, headers: new Headers() } as never;
          return new Promise((_resolve, reject) =>
            init!.signal!.addEventListener('abort', () =>
              reject(init!.signal!.reason)
            )
          );
        });
      const cut = new AbortController();
      const Copied = mockTransport.constructor as new (
        options: object
      ) => typeof mockTransport;
      new Copied(mockTransportOptions).sendMessages({
        abortSignal: cut.signal,
      });
      jest.useFakeTimers();
      try {
        const ended = expect(
          fetch('https://sparky.test/api/chat/stream', {
            method: 'POST',
            headers: { Authorization: 'Bearer me' },
            signal: cut.signal,
          })
        ).rejects.toBeDefined();
        fireEvent.press(screen.getByTestId('chat-row-original'));
        cut.abort();
        await act(() => jest.advanceTimersByTimeAsync(30_000));
        await ended;
        expect(expoFetch).toHaveBeenLastCalledWith(
          expect.stringMatching(/\/api\/chat\/turns\/[^/]+\/stream$/),
          { headers: { Authorization: 'Bearer me' } }
        );
        const reports = toast.mock.calls
          .map(([{ text2 }]) => text2)
          .filter((text) => /last message/.test(text ?? ''));
        expect(reports).toEqual(shown ? [expect.stringContaining(shown)] : []);
      } finally {
        jest.useRealTimers();
        toast.mockRestore();
      }
    }
  );

  it('keeps what was not sent for each chat', async () => {
    const composer = global as unknown as { __mockComposerText: string };
    mockRuntimeMount.mockImplementation(() => {
      composer.__mockComposerText = '';
      mockPhotoState.__mockComposerAttachments = [];
    });
    const photo = { id: 'p', name: 'meal.jpg', type: 'image', content: [] };
    const addPhoto = mockPhotoState.__mockComposerAddAttachment;
    addPhoto.mockClear();
    try {
      const screen = renderScreen();
      await screen.findByTestId('composer-send');
      composer.__mockComposerText = 'half a thought';
      mockPhotoState.__mockComposerAttachments = [photo];
      fireEvent.press(screen.getByTestId('chat-row-original'));
      expect(composer.__mockComposerText).toBe('');
      expect(addPhoto).not.toHaveBeenCalled();
      composer.__mockComposerText = 'for the original';
      fireEvent.press(screen.getByTestId('chat-row-c1'));
      expect(composer.__mockComposerText).toBe('half a thought');
      // Turning voice off mounts the composer again, but not the thread.
      mockPhotoState.__mockComposerAttachments = [photo];
      mockVoicePreferences.enabled = false;
      screen.rerenderThread();
      expect(addPhoto.mock.calls).toEqual([[photo]]);
      mockPhotoState.__mockComposerAttachments = [];
      fireEvent.press(screen.getByTestId('chat-row-original'));
      expect(composer.__mockComposerText).toBe('for the original');
    } finally {
      mockRuntimeMount.mockReset();
      mockVoicePreferences.enabled = true;
    }
  });

  it('saves a new chat once, also for two messages at a time', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    fireEvent.press(screen.getByTestId('chat-list-new'));
    mockCreateChat.mockClear();
    await act(async () => {
      const sent = await Promise.all([send(), send()]);
      expect(sent.map(({ body }) => body.chatId)).toEqual(['c2', 'c2']);
    });
    expect(mockCreateChat).toHaveBeenCalledTimes(1);
  });

  it('tries to save a new chat again after a failure', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    fireEvent.press(screen.getByTestId('chat-list-new'));
    mockCreateChat.mockRejectedValueOnce(new Error('offline'));
    await expect(send()).rejects.toThrow('offline');
    await act(async () => {
      expect((await send()).body.chatId).toBe('c2');
    });
  });

  it('deletes only the open chat, then opens a new one', async () => {
    const clearAll = jest.spyOn(chatApi, 'clearAllChatHistory');
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    expect(trash().accessibilityLabel).toBe('Delete chat');
    act(() => trash().onPress());
    expect(alert.mock.lastCall[0]).toBe('Delete this chat?');
    expect(alert.mock.lastCall[1]).toContain('“Race week”');
    act(() => confirm(alert));
    expect(mockChats.remove.mock.lastCall[0]).toBe('c1');
    act(() => mockChats.remove.mock.lastCall[1].onSuccess());
    expect(screen.getByLabelText('New chat. Show your chats')).toBeTruthy();
    expect(clearAll).not.toHaveBeenCalled();
  });

  it('stays in the open chat when another one is deleted', async () => {
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    fireEvent.press(screen.getByLabelText('Options for First'));
    fireEvent.press(screen.getByText('Delete'));
    act(() => confirm(alert));
    expect(mockChats.remove.mock.lastCall[0]).toBeNull();
    act(() => mockChats.remove.mock.lastCall[1].onSuccess());
    expect(screen.getByLabelText('Race week. Show your chats')).toBeTruthy();
  });

  it('never clears everything when the list did not load', async () => {
    mockChats.data = undefined;
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    expect(trash().accessibilityLabel).toBe('Delete chat');
    act(() => trash().onPress());
    act(() => confirm(alert));
    expect(mockChats.remove.mock.lastCall[0]).toBeNull();
  });

  it("clears only the coach's messages in its thread", async () => {
    mockCoaches.available = true;
    const clearAll = jest.spyOn(chatApi, 'clearAllChatHistory');
    const clearCoach = jest
      .spyOn(coachesApi, 'clearCoachThread')
      .mockResolvedValue(undefined);
    const screen = renderScreen('coach-1');
    await screen.findByTestId('composer-send');
    expect(screen.queryByTestId('chat-list-open')).toBeNull();
    const { body } = await send();
    expect(body).not.toHaveProperty('chatId');
    expect(trash().accessibilityLabel).toBe('Clear chat');
    act(() => trash().onPress());
    const mounted = mockRuntimeMount.mock.calls.length;
    await act(async () => confirm(alert));
    expect(clearCoach).toHaveBeenCalledWith('coach-1');
    expect(clearAll).not.toHaveBeenCalled();
    expect(mockRuntimeMount.mock.calls.length).toBeGreaterThan(mounted);
  });

  it('says so when the messages do not load', async () => {
    const refetch = jest.fn();
    mockUseChatHistory.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    } as any);
    const screen = renderScreen();
    fireEvent.press((await screen.findAllByText('Retry'))[0]);
    expect(refetch).toHaveBeenCalled();
    expect(screen.queryByTestId('composer-send')).toBeNull();
  });

  it('keeps the one chat of an older server as it was', async () => {
    mockChats.data = null;
    const clearAll = jest
      .spyOn(chatApi, 'clearAllChatHistory')
      .mockResolvedValue(undefined);
    const screen = renderScreen();
    await screen.findByTestId('composer-send');
    expect(screen.queryByTestId('chat-list-open')).toBeNull();
    const { body } = await send();
    expect(body).not.toHaveProperty('chatId');
    expect(trash().accessibilityLabel).toBe('Clear chat');
    act(() => trash().onPress());
    await act(async () => confirm(alert));
    expect(clearAll).toHaveBeenCalledTimes(1);
  });
});
