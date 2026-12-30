import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';

jest.mock('@assistant-ui/react', () => ({ useAuiState: () => 'message' }));
jest.mock('@assistant-ui/react-ai-sdk', () => ({
  getThreadMessageTokenUsage: jest.fn(),
}));
jest.mock('@/components/attachment', () => ({
  ComposerAddAttachment: () => null,
  ComposerAttachments: () => null,
  UserMessageAttachments: () => null,
}));
jest.mock('@/components/markdown-text', () => ({ MarkdownText: () => null }));
jest.mock('@/components/reasoning', () => ({ Reasoning: () => null }));
jest.mock('@/components/ai/AskUserToolUI', () => ({
  AskUserToolUI: () => null,
}));
jest.mock('@/components/ai/FoodPhotoEstimateToolUI', () => ({
  FoodPhotoEstimateToolUI: () => <div data-testid="food-photo-estimate-card" />,
}));
jest.mock('@/components/tool-fallback', () => ({
  ToolFallback: () => null,
}));
jest.mock('@/components/ai/ApprovalCard', () => ({
  ApprovalCard: () => <div data-testid="approval-card" />,
}));
jest.mock('@/components/ai/OutsideSourceLine', () => ({
  OutsideSourceLine: () => null,
}));
jest.mock('@/components/ai/CoachMessageHeader', () => ({
  CoachMessageHeader: () => null,
}));
jest.mock('@/components/ai/CoachMessageFooter', () => ({
  CoachMessageFooter: () => null,
}));
jest.mock('@/components/ai/ChatToolCategoriesSelector', () => ({
  ChatToolCategoriesSelector: () => null,
}));
jest.mock('@/components/ai/VoiceInputControl', () => ({
  VoiceInputControl: () => null,
}));
jest.mock('@/hooks/Coaches/useCoachTemplateText', () => ({
  useCoachTemplateText: () => null,
}));
jest.mock('@/hooks/AI/useAIServiceSettings', () => ({
  useUserAIPreferences: () => ({ data: undefined }),
}));
jest.mock('@/hooks/AI/useVoiceInput', () => ({
  useVoiceInput: () => ({}),
}));
jest.mock('@/contexts/ChatbotVisibilityContext', () => ({
  useChatbotVisibility: () => ({ closeChat: jest.fn() }),
}));

import {
  ApprovalToolFallback,
  assistantToolComponents,
} from '@/components/thread';

const props = {
  toolName: 'sparky_estimate_meal_description',
  toolCallId: 'call',
  args: {},
  argsText: '{}',
} as unknown as ToolCallMessagePartProps;

describe('assistant chat tool cards', () => {
  it('renders the meal review card for a described meal', () => {
    const Card = assistantToolComponents['sparky_estimate_meal_description']!;
    render(<Card {...props} />);
    expect(screen.getByTestId('food-photo-estimate-card')).toBeInTheDocument();
  });

  it('keeps the photo estimate card for food images', () => {
    const Card = assistantToolComponents['sparky_analyze_food_image']!;
    render(<Card {...props} toolName="sparky_analyze_food_image" />);
    expect(screen.getByTestId('food-photo-estimate-card')).toBeInTheDocument();
  });

  it.each([
    ['sparky_manage_food', ApprovalToolFallback],
    [
      'sparky_analyze_food_image',
      assistantToolComponents['sparky_analyze_food_image']!,
    ],
  ])(
    'keeps the approval card of %s when a new message drops an unanswered approval',
    (toolCallId, Card) => {
      const call = { ...props, toolCallId };
      render(<Card {...call} approval={{ id: 'approval' }} />).unmount();
      render(<Card {...call} isError />);
      expect(screen.getByTestId('approval-card')).toBeInTheDocument();
    }
  );
});
