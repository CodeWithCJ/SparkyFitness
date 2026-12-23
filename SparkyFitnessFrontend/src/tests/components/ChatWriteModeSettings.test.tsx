import { fireEvent, render, screen } from '@testing-library/react';
import { CHAT_WRITE_MODES } from '@workspace/shared';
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
  it('lists every choice with what it does and does not, and saves a new one', () => {
    const save = jest.fn();
    mocked.mockReturnValue({ mode: 'read_only', saving: false, save });
    render(<ChatWriteModeSettings />);
    for (const mode of CHAT_WRITE_MODES) {
      expect(screen.getByText(`settings.chatWrite.hints.${mode}`)).toBeTruthy();
      expect(
        screen.getByText(`settings.chatWrite.limits.${mode}`)
      ).toBeTruthy();
    }
    expect(
      screen
        .getByRole('radio', { name: 'settings.chatWrite.modes.read_only' })
        .getAttribute('aria-checked')
    ).toBe('true');
    fireEvent.click(
      screen.getByRole('radio', {
        name: 'settings.chatWrite.modes.always_allow',
      })
    );
    expect(save).toHaveBeenCalledWith('always_allow');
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
