import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import CopyFoodEntryDialog from '@/pages/Diary/CopyFoodEntryDialog';
import { addDays, todayInZone } from '@workspace/shared';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockTimezone = 'UTC';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: mockTimezone,
    loggingLevel: 'ERROR',
  }),
}));

jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [
      { id: 'b', name: 'breakfast', default_time: '00:00' },
      { id: 'l', name: 'lunch', default_time: '12:00' },
    ],
  }),
}));

const openDialog = (foodName?: string) => {
  const onCopy = jest.fn();
  const dialog = () => (
    <CopyFoodEntryDialog
      isOpen
      onClose={jest.fn()}
      onCopy={onCopy}
      sourceMealType="lunch"
      foodName={foodName}
    />
  );
  const { rerender } = render(dialog());
  return {
    onCopy,
    loadTimezone: (timezone: string) => {
      mockTimezone = timezone;
      rerender(dialog());
    },
  };
};

describe('CopyFoodEntryDialog', () => {
  afterEach(() => {
    mockTimezone = 'UTC';
    jest.useRealTimers();
  });

  it.each([
    [
      'America/Los_Angeles',
      '2027-01-01T05:30:00Z',
      'December 31st, 2026',
      '2026-12-31',
    ],
    [
      'Pacific/Kiritimati',
      '2026-12-31T14:30:00Z',
      'January 1st, 2027',
      '2027-01-01',
    ],
  ])('opens on the day it submits in %s', (zone, instant, label, day) => {
    jest.useFakeTimers().setSystemTime(new Date(instant));
    mockTimezone = zone;
    const { onCopy } = openDialog();
    expect(screen.getByText(label)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(day, 'lunch', null);
  });

  it('submits the displayed default if midnight passes without a render', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T23:59:00Z'));
    const { onCopy } = openDialog();

    jest.setSystemTime(new Date('2027-01-02T00:01:00Z'));
    expect(screen.getByText('January 1st, 2027')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('2027-01-01', 'lunch', null);
  });

  it.each([
    ['Today', '2027-01-02'],
    ['Tomorrow', '2027-01-03'],
    ['Now', '2027-01-02'],
  ])('resolves %s at submit time across midnight', (shortcut, day) => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T23:59:00Z'));
    const { onCopy } = openDialog('Coffee');
    fireEvent.click(screen.getByRole('button', { name: shortcut }));

    jest.setSystemTime(new Date('2027-01-02T00:01:00Z'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(day, 'lunch', shortcut.toLowerCase());
  });

  it.each([
    ['default', 'December 31st, 2026', '2026-12-31'],
    ['Today', 'December 31st, 2026', '2026-12-31'],
    ['Tomorrow', 'January 1st, 2027', '2027-01-01'],
    ['Now', 'December 31st, 2026', '2026-12-31'],
  ])(
    'updates the displayed and submitted day for %s when preferences arrive',
    (choice, label, day) => {
      jest.useFakeTimers().setSystemTime(new Date('2027-01-01T07:00:00Z'));
      const shortcut = choice === 'default' ? null : choice;
      const { onCopy, loadTimezone } = openDialog(
        choice === 'Now' ? 'Coffee' : undefined
      );
      if (shortcut)
        fireEvent.click(screen.getByRole('button', { name: shortcut }));
      expect(
        screen.getByText(
          shortcut === 'Tomorrow' ? 'January 2nd, 2027' : 'January 1st, 2027'
        )
      ).toBeVisible();
      loadTimezone('America/Los_Angeles');
      expect(screen.getByText(label)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(onCopy).toHaveBeenCalledWith(
        day,
        'lunch',
        shortcut?.toLowerCase() ?? null
      );
    }
  );

  it('updates the open calendar across New Year and keeps a cleared selection empty', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T07:00:00Z'));
    const { loadTimezone } = openDialog();
    fireEvent.click(screen.getByText('January 1st, 2027'));
    expect(screen.getByRole('grid', { name: 'January 2027' })).toBeVisible();
    loadTimezone('America/Los_Angeles');
    expect(screen.getByRole('grid', { name: 'December 2026' })).toBeVisible();
    fireEvent.click(
      within(screen.getByRole('grid')).getByRole('button', {
        name: /December 31st/,
      })
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
  });

  it('preserves an explicit calendar day when the diary timezone loads', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T07:00:00Z'));
    const { onCopy, loadTimezone } = openDialog();
    fireEvent.click(screen.getByText('January 1st, 2027'));
    fireEvent.click(screen.getByRole('button', { name: /January 2nd/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    loadTimezone('America/Los_Angeles');
    expect(screen.getByText('January 2nd, 2027')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('2027-01-02', 'lunch', null);
  });

  it('resets a previously chosen destination when the whole-day dialog reopens', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T05:30:00Z'));
    mockTimezone = 'America/Los_Angeles';
    const onCopy = jest.fn();
    const dialog = (open: boolean) => (
      <CopyFoodEntryDialog
        isOpen={open}
        onClose={jest.fn()}
        onCopy={onCopy}
        sourceMealType="all"
      />
    );
    const view = render(dialog(true));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    view.rerender(dialog(false));
    view.rerender(dialog(true));
    expect(screen.getByText('December 31st, 2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('2026-12-31', 'all', null);
  });

  it('keeps the switch available across dates and resets the shortcut separately', () => {
    const change = jest.fn();
    const reset = jest.fn();
    render(
      <CopyFoodEntryDialog
        isOpen
        onClose={jest.fn()}
        onCopy={jest.fn()}
        sourceMealType="lunch"
        copyTimeChoice={{ enabled: false, change }}
        shortcut={{ enabled: true, skipPrompt: true, change: reset }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(
      screen.getByRole('switch', {
        name: 'Set eaten time to the current time of day',
      })
    );
    expect(change).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(screen.getByRole('switch')).toBeEnabled();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByText('Ask again when copying from yesterday'));
    expect(reset).toHaveBeenCalledWith(true, false);
    expect(change).toHaveBeenCalledTimes(1);
  });

  it('blocks a meal copy during a preference error without blocking a whole day', () => {
    const retry = jest.fn();
    const onCopy = jest.fn();
    const props = {
      isOpen: true,
      onClose: jest.fn(),
      onCopy,
      copyTimeChoice: { enabled: false, change: jest.fn(), retry },
    };
    const view = render(
      <CopyFoodEntryDialog {...props} sourceMealType="lunch" />
    );
    const copy = screen.getByRole('button', { name: 'Copy' });
    expect(copy).toBeDisabled();
    fireEvent.click(screen.getByText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
    view.rerender(<CopyFoodEntryDialog {...props} sourceMealType="all" />);
    expect(screen.queryByText('Retry')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeEnabled();
  });

  it('offers Now only when copying a single food', () => {
    openDialog();
    expect(screen.queryByRole('button', { name: 'Now' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Today' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Tomorrow' })
    ).toBeInTheDocument();
  });

  it('copies a food to now in the meal for the current time', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T09:00:00Z'));
    const { onCopy } = openDialog('Coffee');
    fireEvent.click(screen.getByRole('button', { name: 'Now' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(todayInZone('UTC'), 'breakfast', 'now');
  });

  it('copies to tomorrow and keeps the meal type', () => {
    const { onCopy } = openDialog('Coffee');
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(
      addDays(todayInZone('UTC'), 1),
      'lunch',
      'tomorrow'
    );
  });
});
