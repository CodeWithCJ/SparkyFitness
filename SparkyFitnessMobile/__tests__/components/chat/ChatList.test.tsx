import React from 'react';
import { Keyboard } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import ChatList from '../../../src/components/chat/ChatList';

const recent = new Date(Date.now() - 2 * 3_600_000).toISOString();
const chats = [
  { id: 'c1', title: 'Race week', last_message_at: recent },
  { id: null, title: null, last_message_at: '2026-01-05T10:00:00.000Z' },
];
const actions = {
  onShow: jest.fn(),
  onOpen: jest.fn(),
  onNew: jest.fn(),
  onRename: jest.fn(),
  onDelete: jest.fn(),
};
const show = (props: Partial<React.ComponentProps<typeof ChatList>> = {}) =>
  render(<ChatList chats={chats} openChatId="c1" {...actions} {...props} />);

beforeEach(() => jest.clearAllMocks());

it('names the open chat and lists them all with when they were used', () => {
  const screen = show();
  expect(screen.getByLabelText('Race week. Show your chats')).toBeTruthy();
  expect(screen.getByText('2h ago')).toBeTruthy();
  expect(
    screen.getByTestId('chat-row-c1').props.accessibilityState.selected
  ).toBe(true);
  fireEvent.press(screen.getByTestId('chat-list-open'));
  expect(actions.onShow).toHaveBeenCalledTimes(1);
  fireEvent.press(screen.getByTestId('chat-row-original'));
  expect(actions.onOpen).toHaveBeenCalledWith(chats[1]);
  fireEvent.press(screen.getByTestId('chat-list-new'));
  expect(actions.onNew).toHaveBeenCalledTimes(1);
});

it('renames a chat, but not to nothing', () => {
  const screen = show();
  fireEvent.press(screen.getByLabelText('Options for Race week'));
  fireEvent.press(screen.getByText('Rename'));
  const input = screen.getByLabelText('Chat name');
  expect(input.props.defaultValue).toBe('Race week');
  fireEvent.changeText(input, '   ');
  fireEvent(input, 'submitEditing');
  expect(actions.onRename).not.toHaveBeenCalled();
  fireEvent.changeText(input, ' Taper ');
  // Text coming back from the app could overwrite a letter typed meanwhile.
  const { value, defaultValue } = screen.getByLabelText('Chat name').props;
  expect([value, defaultValue]).toEqual([undefined, 'Race week']);
  fireEvent.press(screen.getByText('Save'));
  expect(actions.onRename).toHaveBeenCalledWith(chats[0], 'Taper');
});

it('hands over the chat to delete', () => {
  const screen = show();
  fireEvent.press(screen.getByLabelText('Options for Untitled chat'));
  fireEvent.press(screen.getByText('Delete'));
  expect(actions.onDelete).toHaveBeenCalledWith(chats[1]);
});

it('says what a new, an empty and a failed list are', () => {
  const screen = show({ chats: [], openChatId: undefined });
  expect(screen.getByLabelText('New chat. Show your chats')).toBeTruthy();
  expect(
    screen.getByText('No chats yet. Send a message to start one.')
  ).toBeTruthy();
  screen.rerender(
    <ChatList chats={undefined} openChatId={null} {...actions} />
  );
  expect(screen.getByLabelText('Your chats. Show your chats')).toBeTruthy();
  fireEvent.press(screen.getByText('Retry'));
  expect(actions.onShow).toHaveBeenCalledTimes(1);
});

it('puts the keyboard away, which would cover the list', () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  try {
    const screen = show();
    fireEvent.press(screen.getByTestId('chat-list-open'));
    expect(dismiss).toHaveBeenCalled();
  } finally {
    dismiss.mockRestore();
  }
});
