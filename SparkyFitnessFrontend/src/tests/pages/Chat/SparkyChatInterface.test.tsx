import { render } from '@testing-library/react';
import SparkyChatInterface from '@/pages/Chat/SparkyChatInterface';

const mockMarkRead = jest.fn();
let mockCoachId: string | null = 'coach-1';
let mockHistory: { data?: unknown[]; isLoading: boolean };

jest.mock('@workspace/shared', () => ({
  chatApprovalResponsesReady: jest.fn(),
  savedChatMessageMetadata: () => undefined,
}));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  AssistantChatTransport: jest.fn(),
  useChatRuntime: () => ({}),
}));
jest.mock('@/components/thread', () => ({ Thread: () => null }));
jest.mock('@/components/ai/FoodAssistantState', () => ({
  FoodAssistantState: () => null,
}));
jest.mock('@/utils/imageResize', () => ({ resizeImageBase64: jest.fn() }));
jest.mock('@/utils/chatConversationId', () => ({
  getChatConversationId: jest.fn(),
}));
jest.mock('@/lib/utils', () => ({ formatDateToYYYYMMDD: () => '2026-12-28' }));
jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: jest.fn() }),
}));
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'me' } }),
}));
jest.mock('@/hooks/useInvalidateKeys', () => ({
  useChatInvalidation: () => jest.fn(),
  useDiaryInvalidation: () => jest.fn(),
}));
jest.mock('@/hooks/AI/useAIServiceSettings', () => ({
  useActiveAIService: () => ({ data: null, isLoading: false }),
}));
jest.mock('@/hooks/AI/useSparkyChat', () => ({
  useChatPreferencesQuery: () => ({ data: undefined, isLoading: false }),
  useChatHistoryQuery: () => mockHistory,
}));
jest.mock('@/hooks/Coaches/useCoaches', () => ({
  useCoachesAvailable: () => true,
  useMarkCoachThreadRead: () => ({ mutate: mockMarkRead }),
}));
jest.mock('@/contexts/ChatToolCategoriesContext', () => ({
  useChatToolCategories: () => ({
    getSelected: jest.fn(),
    setActiveService: jest.fn(),
    hasCustomSelection: false,
  }),
}));
jest.mock('@/contexts/ChatbotVisibilityContext', () => ({
  useChatbotVisibility: () => ({ activeCoachId: mockCoachId }),
}));
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ activeUserId: 'me' }),
}));
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));

const message = (id: string) => ({ id, content: 'Hi', isUser: false });

describe('SparkyChatInterface marking a coach thread read', () => {
  beforeEach(() => {
    mockMarkRead.mockClear();
    mockCoachId = 'coach-1';
    mockHistory = { data: [message('m1'), message('m2')], isLoading: false };
  });

  it('waits for the messages, then marks up to the newest one', () => {
    mockHistory = { data: undefined, isLoading: true };
    const view = render(<SparkyChatInterface />);
    expect(mockMarkRead).not.toHaveBeenCalled();

    mockHistory = { data: [message('m1'), message('m2')], isLoading: false };
    view.rerender(<SparkyChatInterface />);
    expect(mockMarkRead).toHaveBeenCalledTimes(1);
    expect(mockMarkRead).toHaveBeenCalledWith({
      coachId: 'coach-1',
      upToMessageId: 'm2',
    });
  });

  it('leaves a message unread that a refetch brings in behind the open thread', () => {
    const view = render(<SparkyChatInterface />);
    mockHistory = {
      data: [message('m1'), message('m2'), message('m3')],
      isLoading: false,
    };
    view.rerender(<SparkyChatInterface />);
    expect(mockMarkRead).toHaveBeenCalledTimes(1);
  });

  it('marks nothing when loading failed or in the Sparky chat', () => {
    mockHistory = { data: undefined, isLoading: false };
    render(<SparkyChatInterface />);
    mockCoachId = null;
    mockHistory = { data: [message('m1')], isLoading: false };
    render(<SparkyChatInterface />);
    expect(mockMarkRead).not.toHaveBeenCalled();
  });
});
