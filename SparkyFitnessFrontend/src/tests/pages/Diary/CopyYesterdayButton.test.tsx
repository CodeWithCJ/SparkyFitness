import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  CopyYesterdayButton,
  YesterdayChoiceDialog,
} from '@/pages/Diary/CopyYesterdayButton';
import { useCopyTime } from '@/hooks/Diary/useCopyTime';
import { Toaster } from '@/components/ui/toaster';

const mockCopy = jest.fn();
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useCopyFoodEntriesFromYesterdayMutation: () => ({ mutate: mockCopy }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
function Shortcut({ date }: { date: string }) {
  const [editing, setEditing] = useState(false);
  const choice = useCopyTime('shortcut');
  return (
    <>
      {editing && (
        <YesterdayChoiceDialog
          choice={choice}
          onClose={() => setEditing(false)}
        />
      )}
      <CopyYesterdayButton
        key={date}
        onEditPreference={() => setEditing(true)}
        name="Breakfast"
        mealType="breakfast"
        targetDate={date}
        choice={choice}
      />
      <Toaster />
    </>
  );
}
it('edits future copies from the original toast after changing dates', () => {
  mockCopy.mockImplementation((_payload, { onSuccess }) =>
    onSuccess({ title: 'Copied Breakfast from yesterday' })
  );
  const view = render(<Shortcut date="2026-12-14" />);
  const start = () =>
    fireEvent.click(screen.getByTitle('Copy all from yesterday'));
  expect(screen.queryByRole('switch')).toBeNull();
  start();
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Cancel'));
  expect(mockCopy).not.toHaveBeenCalled();
  start();
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe(
    'false'
  );
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Copy'));
  expect(mockCopy.mock.calls[0][0].useCurrentTime).toBe(true);
  start();
  expect(mockCopy).toHaveBeenCalledTimes(2);
  view.rerender(<Shortcut date="2026-12-15" />);
  fireEvent.click(screen.getByText('Change preference'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Save'));
  start();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(mockCopy).toHaveBeenCalledTimes(2);
  localStorage.removeItem('diary.copyAtCurrentTime.shortcut');
});

it('retries a failed storage read and keeps the restored choice until the user confirms', () => {
  mockCopy.mockClear();
  const key = 'diary.copyAtCurrentTime.shortcut';
  localStorage.setItem(key, 'true');
  const read = jest
    .spyOn(Storage.prototype, 'getItem')
    .mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
  try {
    render(<Shortcut date="2026-12-14" />);
    fireEvent.click(screen.getByTitle('Copy all from yesterday'));
    expect(screen.getByRole('alert').textContent).toContain(
      'Could not load your saved copy preference.'
    );
    fireEvent.click(screen.getByText('Copy'));
    expect(mockCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Retry'));
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe(
      'true'
    );
    expect(
      screen
        .getByRole('checkbox', { name: 'Don’t ask again on this device' })
        .getAttribute('aria-checked')
    ).toBe('false');
    expect(mockCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Copy'));
    expect(mockCopy.mock.calls[0][0].useCurrentTime).toBe(true);
  } finally {
    read.mockRestore();
    localStorage.removeItem(key);
  }
});
