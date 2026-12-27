import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { CustomReportResponse } from '@workspace/shared';
import { CustomReportCard } from '@/pages/Diary/CustomReportCard';

const mockWidget = jest.fn();
jest.mock('@/pages/Reports/CustomReports/CustomReportWidget', () => ({
  CustomReportWidget: (props: { actions?: React.ReactNode }) => {
    mockWidget(props);
    return <div>{props.actions}</div>;
  },
}));

const report = { id: 'r1', name: 'BP' } as CustomReportResponse;
const show = (userId = 'u1', selectedDate = '2026-11-30') =>
  render(
    <CustomReportCard
      report={report}
      selectedDate={selectedDate}
      userId={userId}
    />
  );
const range = () => {
  const { startDate, endDate } = mockWidget.mock.calls.at(-1)![0];
  return [startDate, endDate];
};

beforeEach(() => {
  window.localStorage.clear();
  mockWidget.mockClear();
});

it('ends on the day the Diary shows, 30 days long', () => {
  show();
  expect(range()).toEqual(['2026-11-01', '2026-11-30']);
  expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
});

it('remembers the days picked, for that person only', () => {
  const { unmount } = show();
  fireEvent.click(screen.getByRole('button', { name: '7 days' }));
  expect(range()).toEqual(['2026-11-24', '2026-11-30']);
  unmount();
  const again = show();
  expect(range()[0]).toBe('2026-11-24');
  again.unmount();
  show('u2');
  expect(range()[0]).toBe('2026-11-01');
});
