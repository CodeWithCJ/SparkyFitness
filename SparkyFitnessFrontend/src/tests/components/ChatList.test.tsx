import i18n from 'i18next';
import translations from '../../../public/locales/en/translation.json';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ChatList } from '@/components/ai/ChatList';

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();
const training = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '10K training',
  last_message_at: hoursAgo(2),
};
const original = { id: null, title: null, last_message_at: hoursAgo(24) };

const show = (openChat: typeof training | typeof original | undefined) => {
  const on = {
    onOpen: jest.fn(),
    onNew: jest.fn(),
    onRename: jest.fn(),
    onDelete: jest.fn(),
  };
  render(<ChatList chats={[training, original]} openChat={openChat} {...on} />);
  return on;
};

const openMenu = (name: string) =>
  fireEvent.keyDown(
    screen.getByRole('button', { name: `Options for ${name}` }),
    { key: 'Enter' }
  );

// The list and its menu are placed on the page a moment after they open.
afterEach(() => act(async () => {}));

beforeAll(() =>
  i18n.addResourceBundle('en', 'translation', translations, true, true)
);

it('lists each chat with when it was last used and marks the open one', () => {
  const { onOpen } = show(original);
  fireEvent.click(screen.getByRole('button', { name: 'Untitled chat' }));

  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent(/10K training.*2 hr\. ago/);
  expect(rows[1]).toHaveTextContent(/Untitled chat.*yesterday/);
  const [first, second] = rows.map(
    (row) => within(row).getAllByRole('button')[0]
  );
  expect(first).toHaveAttribute('aria-current', 'false');
  expect(second).toHaveAttribute('aria-current', 'true');

  fireEvent.click(first!);
  expect(onOpen).toHaveBeenCalledWith(training);
  expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
});

it('marks no chat while a new one is open', () => {
  const { onNew } = show(undefined);
  fireEvent.click(screen.getByRole('button', { name: 'New' }));
  expect(onNew).toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(document.querySelector('[aria-current="true"]')).toBeNull();
});

it('renames any chat from its row, never to a blank name', () => {
  const { onRename, onOpen } = show(original);
  fireEvent.click(screen.getByRole('button', { name: 'Untitled chat' }));
  openMenu('10K training');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));

  const name = screen.getByRole('textbox', { name: 'Chat name' });
  expect(name).toHaveValue('10K training');
  fireEvent.change(name, { target: { value: '   ' } });
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  fireEvent.change(name, { target: { value: ' Race plan ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  expect(onRename).toHaveBeenCalledWith(training, 'Race plan');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(onOpen).not.toHaveBeenCalled();
});

it('asks to delete any chat from its row', () => {
  const { onDelete, onOpen } = show(training);
  fireEvent.click(screen.getByRole('button', { name: '10K training' }));
  openMenu('Untitled chat');
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

  expect(onDelete).toHaveBeenCalledWith(original);
  expect(onOpen).not.toHaveBeenCalled();
});
