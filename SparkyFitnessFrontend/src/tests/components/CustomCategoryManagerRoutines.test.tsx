import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import type { CustomCategoriesResponse } from '@workspace/shared';
import CustomCategoryManager from '@/pages/Settings/CustomCategoryManager';

const mockCategories: CustomCategoriesResponse[] = [];
let routinesShown = true;
const mockAddCategory = jest.fn();
const mockUpdateCategory = jest.fn();
const mockDeleteCategory = jest.fn();

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1', activeUserId: 'u1' },
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    firstDayOfWeek: 1,
    timeFormat: 'HH:mm',
  }),
}));
jest.mock('@/hooks/use-toast', () => ({
  toast: jest.fn(),
}));
jest.mock('@/hooks/Settings/useWebFeatures', () => ({
  useWebFeatures: () => ({
    isShown: (key: string) => key === 'routines' && routinesShown,
  }),
}));
jest.mock('@/hooks/Settings/useCustomCategories', () => ({
  useCustomCategories: () => ({ data: mockCategories }),
  useAddCategoryMutation: () => ({ mutateAsync: mockAddCategory }),
  useUpdateCategoryMutation: () => ({ mutateAsync: mockUpdateCategory }),
  useDeleteCategoryMutation: () => ({ mutateAsync: mockDeleteCategory }),
}));
jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const category = (
  overrides: Partial<CustomCategoriesResponse>
): CustomCategoriesResponse => ({
  id: 'c1',
  name: 'cat',
  measurement_type: '',
  frequency: 'Daily',
  data_type: 'boolean',
  display_name: 'Brush teeth',
  routine_group: null,
  notes: null,
  schedule_type: null,
  schedule_days_of_week: null,
  schedule_interval_days: null,
  schedule_start_date: null,
  reminder_times: null,
  updated_at: undefined,
  ...overrides,
});

beforeEach(() => {
  mockCategories.length = 0;
  routinesShown = true;
  mockAddCategory.mockReset().mockResolvedValue(undefined);
  mockUpdateCategory.mockReset().mockResolvedValue(undefined);
  mockDeleteCategory.mockReset().mockResolvedValue(undefined);
});

const renderManager = (url = '/settings') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <CustomCategoryManager />
    </MemoryRouter>
  );

describe('CustomCategoryManager routine section', () => {
  it('opens the add dialog as a routine from a setup link', () => {
    renderManager('/settings?section=custom-categories&add=routine');

    const dialog = screen.getByRole('dialog', { name: 'Add Custom Category' });
    expect(dialog).toBeInTheDocument();
    expect(document.querySelector('[id="new-is-routine"]')).toBeChecked();
    // The usual form, preset, so people learn where routines live.
    expect(document.querySelector('[id="measurement_type"]')).toHaveValue(
      'yes/no'
    );
  });

  it('shows the routine section only for a yes/no category', () => {
    mockCategories.push(
      category({ id: 'n1', display_name: 'Weight', data_type: 'numeric' }),
      category({ id: 'b1', display_name: 'Brush teeth', data_type: 'boolean' })
    );
    renderManager();
    const editButtons = screen.getAllByRole('button', { name: 'Edit' });

    fireEvent.click(editButtons[0]!);
    expect(screen.queryByText('Show as a routine')).not.toBeInTheDocument();
    expect(
      document.querySelector('[id="edit-is-routine"]')
    ).not.toBeInTheDocument();

    // Close by clicking the first (numeric) edit dialog's close button, then
    // open the boolean category's dialog.
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });
  });

  it('shows the routine section in the edit dialog of a boolean category', () => {
    mockCategories.push(
      category({ id: 'b1', display_name: 'Brush teeth', data_type: 'boolean' })
    );
    renderManager();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByText('Show as a routine')).toBeInTheDocument();
    const toggle = document.getElementById('edit-is-routine');
    expect(toggle).not.toBeNull();
    fireEvent.click(toggle!);
    expect(screen.getByText('Schedule')).toBeInTheDocument();
    expect(screen.getByText('Reminder times')).toBeInTheDocument();
    expect(
      screen.getByText('Reminders are sent by the mobile app.')
    ).toBeInTheDocument();
  });

  it('shows the routine schedule and reminders in the category list', () => {
    mockCategories.push(
      category({
        id: 'b1',
        display_name: 'Brush teeth',
        is_routine: true,
        routine_group: 'Care',
        schedule_type: 'specific_days',
        schedule_days_of_week: [1, 3, 5],
        reminder_times: ['08:00', '21:00'],
      }),
      category({
        id: 'b2',
        display_name: 'Face mask',
        is_routine: true,
        schedule_type: 'every_n_days',
        schedule_interval_days: 3,
      }),
      category({
        id: 'n1',
        display_name: 'Weight',
        data_type: 'numeric',
      })
    );
    renderManager();

    expect(
      screen.getByText(
        'Routine • Care • Mon, Wed, Fri • Reminder times: 08:00, 21:00'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Routine • Every 3 days')).toBeInTheDocument();
    expect(screen.getAllByText(/Routine •/)).toHaveLength(2);
  });

  it('hides the routine summary while the routines feature is off', () => {
    routinesShown = false;
    mockCategories.push(
      category({
        id: 'b1',
        display_name: 'Brush teeth',
        is_routine: true,
        routine_group: 'Care',
        schedule_type: 'daily',
        reminder_times: ['08:00'],
      })
    );
    renderManager();
    expect(screen.queryByText(/Routine •/)).not.toBeInTheDocument();
  });

  it('hides the routine section when the routines feature is off', () => {
    routinesShown = false;
    mockCategories.push(
      category({
        id: 'b1',
        display_name: 'Brush teeth',
        data_type: 'boolean',
        routine_group: 'Care',
        schedule_type: 'daily',
        reminder_times: ['08:00'],
      })
    );
    renderManager();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByDisplayValue('Brush teeth')).toBeInTheDocument();
    expect(screen.queryByText('Show as a routine')).not.toBeInTheDocument();
    expect(
      document.querySelector('[id="edit-is-routine"]')
    ).not.toBeInTheDocument();
  });

  it('omits routine fields when saving while the routines feature is off', async () => {
    routinesShown = false;
    mockCategories.push(
      category({
        id: 'b1',
        name: 'brush_teeth',
        measurement_type: 'routine',
        display_name: 'Brush teeth',
        data_type: 'boolean',
        is_routine: true,
        routine_group: 'Care',
        notes: 'Morning and night',
        schedule_type: 'daily',
        reminder_times: ['08:00', '21:00'],
      })
    );
    renderManager();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByText('Show as a routine')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Update Category' }));
    await waitFor(() => expect(mockUpdateCategory).toHaveBeenCalledTimes(1));
    const payload = mockUpdateCategory.mock.calls[0][0].categoryData;
    expect(payload).not.toHaveProperty('is_routine');
    expect(payload).not.toHaveProperty('routine_group');
    expect(payload).not.toHaveProperty('notes');
    expect(payload).not.toHaveProperty('schedule_type');
    expect(payload).not.toHaveProperty('schedule_days_of_week');
    expect(payload).not.toHaveProperty('schedule_interval_days');
    expect(payload).not.toHaveProperty('schedule_start_date');
    expect(payload).not.toHaveProperty('reminder_times');
  });
});

describe('CustomCategoryManager history choices', () => {
  it('waits for a choice and hides with history by default', async () => {
    mockCategories.push(category({}));
    renderManager();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(mockDeleteCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Hide (keep history)'));
    expect(mockDeleteCategory).toHaveBeenCalledWith({
      categoryId: 'c1',
      mode: 'hide',
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

  it('can cancel the second step and only permanently deletes after confirmation', async () => {
    mockCategories.push(category({}));
    renderManager();
    const chooseDelete = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      fireEvent.click(screen.getByText('Delete including history'));
      expect(
        screen.getByText(
          'This permanently deletes Brush teeth and all measurements logged under it. This cannot be undone.'
        )
      ).toBeInTheDocument();
    };
    chooseDelete();
    fireEvent.click(screen.getByText('Cancel'));
    chooseDelete();
    expect(mockDeleteCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Delete permanently'));
    expect(mockDeleteCategory).toHaveBeenCalledWith({
      categoryId: 'c1',
      mode: 'delete_with_history',
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

  it('shows hidden rows separately with restore and confirmed deletion', () => {
    mockCategories.push(category({ is_archived: true }));
    renderManager();
    expect(screen.getByText('Hidden')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Edit' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText('Delete permanently')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancel'));
    expect(mockDeleteCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Show again'));
    expect(mockUpdateCategory).toHaveBeenCalledWith({
      categoryId: 'c1',
      categoryData: { is_archived: false },
    });
  });
});
