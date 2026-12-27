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

let mockMealName = 'lunch';
let mockHideBreakfast = false;
jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [
      {
        id: 'b',
        name: 'breakfast',
        user_id: null,
        default_time: '00:00',
        is_visible: !mockHideBreakfast,
      },
      { id: 'l', name: mockMealName, user_id: 'owner', default_time: '12:00' },
      { id: 'custom', name: 'all', default_time: null },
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
      sourceMealTypeId="l"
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
    mockMealName = 'lunch';
    mockHideBreakfast = false;
  });

  it('requires a destination for mixed rows and lets Now choose one without changing the saved time setting', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T08:30:00Z'));
    const change = jest.fn();
    const onCopy = jest.fn();
    render(
      <CopyFoodEntryDialog
        isOpen
        selectionAction="copy"
        multipleSources
        sourceMealTypeId="l"
        copyTimeChoice={{ enabled: false, change }}
        onClose={jest.fn()}
        onCopy={onCopy}
      />
    );
    const submit = screen.getByRole('button', { name: 'Copy' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Now' }));
    expect(screen.getByRole('switch')).toBeChecked();
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(submit);
    expect(onCopy).toHaveBeenCalledWith('2027-01-01', 'b', 'now');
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
    expect(onCopy).toHaveBeenCalledWith(day, 'l', null);
  });

  it('submits the displayed default if midnight passes without a render', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T23:59:00Z'));
    const { onCopy } = openDialog();

    jest.setSystemTime(new Date('2027-01-02T00:01:00Z'));
    expect(screen.getByText('January 1st, 2027')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('2027-01-01', 'l', null);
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
    expect(onCopy).toHaveBeenCalledWith(day, 'l', shortcut.toLowerCase());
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
        'l',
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
    expect(onCopy).toHaveBeenCalledWith('2027-01-02', 'l', null);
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
        wholeDay
      />
    );
    const view = render(dialog(true));
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    view.rerender(dialog(false));
    view.rerender(dialog(true));
    expect(screen.getByText('December 31st, 2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith('2026-12-31', '', null);
  });

  it('distinguishes a custom name matching the translated default and copies by ID', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-01-01T09:00:00Z'));
    mockMealName = 'Breakfast';
    const { onCopy } = openDialog('Coffee');
    const destination = screen.getByRole('combobox');
    expect(destination).toHaveTextContent('Breakfast (Custom)');
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(todayInZone('UTC'), 'l', 'today');
    fireEvent.click(screen.getByRole('button', { name: 'Now' }));
    expect(destination).toHaveTextContent('Breakfast (Default)');
  });

  it('ignores hidden categories when labeling and selecting a destination for Now', () => {
    mockHideBreakfast = true;
    mockMealName = 'Breakfast';
    const { onCopy } = openDialog('Coffee');
    fireEvent.click(screen.getByRole('button', { name: 'Now' }));
    expect(screen.getByRole('combobox')).toHaveTextContent(/^Breakfast$/);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(todayInZone('UTC'), 'l', 'now');
  });

  it('blocks copying a meal onto itself while allowing another date or a single food', () => {
    const onCopy = jest.fn();
    const props = {
      isOpen: true,
      onCopy,
      onClose: jest.fn(),
      sourceDate: todayInZone('UTC'),
      sourceMealTypeId: 'l',
    };
    const view = render(<CopyFoodEntryDialog {...props} />);
    const copy = screen.getByRole('button', { name: 'Copy' });
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    expect(onCopy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(copy).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(copy).toBeDisabled();
    view.rerender(<CopyFoodEntryDialog {...props} foodName="Coffee" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(props.sourceDate, 'l', 'today');
  });

  it('keeps the same destination ID after a category rename', () => {
    const onCopy = jest.fn();
    for (const name of ['Post workout', 'Post Workout']) {
      mockMealName = name;
      const view = render(
        <CopyFoodEntryDialog
          isOpen
          onClose={jest.fn()}
          onCopy={onCopy}
          sourceMealTypeId="l"
          sourceDate={todayInZone('UTC')}
        />
      );
      fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
      view.unmount();
    }
    mockMealName = 'lunch';
    expect(onCopy).toHaveBeenCalledTimes(2);
    expect(onCopy.mock.calls.map(([, target]) => target)).toEqual(['l', 'l']);
  });

  it('distinguishes a meal named all from a whole day', () => {
    const onCopy = jest.fn();
    const props = {
      isOpen: true,
      onClose: jest.fn(),
      onCopy,
      sourceDate: todayInZone('UTC'),
    };
    const view = render(
      <CopyFoodEntryDialog {...props} sourceMealTypeId="custom" />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
    view.rerender(
      <CopyFoodEntryDialog
        {...props}
        sourceMealTypeId="custom"
        foodName="Coffee"
      />
    );
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(props.sourceDate, 'custom', 'today');
    view.rerender(<CopyFoodEntryDialog {...props} wholeDay />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(screen.getByRole('button', { name: 'Copy' })).toBeEnabled();
  });

  it('keeps the switch available across dates and resets the shortcut separately', () => {
    const change = jest.fn();
    const reset = jest.fn();
    render(
      <CopyFoodEntryDialog
        isOpen
        onClose={jest.fn()}
        onCopy={jest.fn()}
        sourceMealTypeId="l"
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
      <CopyFoodEntryDialog {...props} sourceMealTypeId="l" />
    );
    const copy = screen.getByRole('button', { name: 'Copy' });
    expect(copy).toBeDisabled();
    fireEvent.click(screen.getByText('Retry'));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
    view.rerender(<CopyFoodEntryDialog {...props} wholeDay />);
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
    expect(onCopy).toHaveBeenCalledWith(todayInZone('UTC'), 'b', 'now');
  });

  it('copies to tomorrow and keeps the meal type', () => {
    const { onCopy } = openDialog('Coffee');
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopy).toHaveBeenCalledWith(
      addDays(todayInZone('UTC'), 1),
      'l',
      'tomorrow'
    );
  });
});
