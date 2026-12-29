import { renderHook, waitFor } from '@testing-library/react-native';
import { useChatTurnRecovery } from '../../src/hooks/useChatTurnRecovery';
import {
  loadChatHistory,
  mapHistoryToInitialMessages,
  type ChatHistoryEntry,
} from '../../src/services/api/chatApi';
import { getActiveServerConfig } from '../../src/services/storage';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  AssistantChatTransport: class {
    reconnectToStream = jest.fn().mockResolvedValue(null);
  },
}));
jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn(),
}));
jest.mock('../../src/services/api/chatApi', () => ({
  ...jest.requireActual('../../src/services/api/chatApi'),
  loadChatHistory: jest.fn(),
}));

const OWNER = {
  id: 'srv-1',
  url: 'https://sparky.example',
  proxyHeaders: [],
} as any;
const TURN = '11111111-1111-4111-8111-111111111111';

const prompt: ChatHistoryEntry = {
  id: 'u',
  message_type: 'user',
  content: 'How was my week?',
  metadata: { turnId: TURN },
  created_at: '',
};
const answered: ChatHistoryEntry[] = [
  prompt,
  {
    id: 'a',
    message_type: 'assistant',
    content: 'You trained three times.',
    metadata: { turnId: TURN },
    created_at: '',
  },
];

// The server keeps each coach's thread apart from the main Sparky chat.
it.each([
  ["a coach's thread", 'c1'],
  ['the main Sparky chat', null],
])('recovers a saved answer from %s', async (_thread, coachId) => {
  jest.mocked(getActiveServerConfig).mockResolvedValue(OWNER);
  jest
    .mocked(loadChatHistory)
    .mockImplementation(async (_config, _signal, requested) =>
      (requested ?? null) === coachId ? answered : []
    );
  const seed = mapHistoryToInitialMessages([prompt]);
  const onRecovered = jest.fn();
  const onError = jest.fn();

  renderHook(() =>
    useChatTurnRecovery(OWNER, coachId, seed, undefined, onRecovered, onError)
  );

  await waitFor(() =>
    expect(onRecovered).toHaveBeenCalledWith(
      mapHistoryToInitialMessages(answered),
      TURN
    )
  );
  expect(onError).not.toHaveBeenCalled();
});
