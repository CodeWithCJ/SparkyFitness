import { render, screen } from '@testing-library/react';
import { ChatWriteModeSettings } from '@/components/ai/ChatWriteModeSettings';
import { useChatWriteMode } from '@/hooks/AI/useChatWriteMode';

jest.mock('@/hooks/AI/useChatWriteMode', () => ({
  useChatWriteMode: jest.fn(),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mocked = jest.mocked(useChatWriteMode);

describe('ChatWriteModeSettings', () => {
  it('shows the saved choice and what it does', () => {
    mocked.mockReturnValue({
      mode: 'read_only',
      saving: false,
      save: jest.fn(),
    });
    render(<ChatWriteModeSettings />);
    expect(screen.getByRole('combobox').textContent).toContain(
      'settings.chatWrite.modes.read_only'
    );
    expect(screen.getByText('settings.chatWrite.hints.read_only')).toBeTruthy();
  });

  it('renders nothing until the choice is known', () => {
    mocked.mockReturnValue({
      mode: undefined,
      saving: false,
      save: jest.fn(),
    });
    const { container } = render(<ChatWriteModeSettings />);
    expect(container.innerHTML).toBe('');
  });
});
