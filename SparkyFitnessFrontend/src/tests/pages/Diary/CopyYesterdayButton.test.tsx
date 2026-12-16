import { fireEvent, render, screen } from '@testing-library/react';
import { CopyYesterdayButton } from '@/pages/Diary/CopyYesterdayButton';
import { useCopyTime } from '@/hooks/Diary/useCopyTime';
import { Toaster } from '@/components/ui/toaster';

const mockCopy = jest.fn();
jest.mock('@/hooks/Diary/useFoodEntries', () => ({
  useCopyFoodEntriesFromYesterdayMutation: () => ({ mutate: mockCopy }),
}));

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
function Shortcut() {
  const choice = useCopyTime('shortcut');
  return (
    <CopyYesterdayButton
      name="Breakfast"
      mealType="breakfast"
      targetDate="2026-12-14"
      choice={choice}
    />
  );
}
it('confirms once and edits future copies from the toast without copying again', () => {
  mockCopy.mockImplementation((_payload, { onSuccess }) => onSuccess());
  render(
    <>
      <Shortcut />
      <Toaster />
    </>
  );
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
  fireEvent.click(screen.getByText('Change preference'));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Save'));
  start();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(mockCopy).toHaveBeenCalledTimes(2);
  localStorage.removeItem('diary.copyAtCurrentTime.shortcut');
});
