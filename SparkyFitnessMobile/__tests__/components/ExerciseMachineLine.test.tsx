import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import ExerciseMachineLine from '../../src/components/ExerciseMachineLine';
import { initializeI18n } from '../../src/localization/i18n';

const mockOpenLightbox = jest.fn();
jest.mock('../../src/components/LightboxProvider', () => ({
  useOpenLightbox: () => mockOpenLightbox,
}));
jest.mock('../../src/components/FoodImageSourceProvider', () => ({
  useFoodImageSourceContext: () => (path: string) => ({
    uri: `https://sparky.test${path}`,
    headers: {},
  }),
}));

const machine = {
  id: 'machine-1',
  name: 'Chest press',
  label: 'R04',
  brand: 'gym80',
  notes: 'Seat 4, low grip',
};

beforeAll(async () => {
  await initializeI18n();
});
beforeEach(() => {
  jest.clearAllMocks();
});

describe('ExerciseMachineLine (#3990)', () => {
  it('shows the machine with its number and settings', () => {
    render(<ExerciseMachineLine machine={machine} equipmentBrand="Old text" />);
    expect(screen.getByText('R04 · Chest press')).toBeTruthy();
    expect(screen.getByText('Seat 4, low grip')).toBeTruthy();
    // A linked machine replaces the free-text equipment.
    expect(screen.queryByText('Old text')).toBeNull();
  });

  it('can leave the settings out', () => {
    render(<ExerciseMachineLine machine={machine} showNotes={false} />);
    expect(screen.getByText('R04 · Chest press')).toBeTruthy();
    expect(screen.queryByText('Seat 4, low grip')).toBeNull();
  });

  it('falls back to the free-text equipment without a machine', () => {
    render(<ExerciseMachineLine machine={null} equipmentBrand="Hammer" />);
    expect(screen.getByText('Hammer')).toBeTruthy();
  });

  it('renders nothing when neither is set', () => {
    render(<ExerciseMachineLine />);
    expect(screen.queryByTestId('exercise-machine-line')).toBeNull();
  });

  it('shows the machine photo and opens it enlarged', () => {
    render(
      <ExerciseMachineLine
        machine={{ ...machine, image_url: '/uploads/gym_machines/m/a.jpg' }}
      />
    );
    fireEvent.press(screen.getByTestId('exercise-machine-line-photo'));
    expect(mockOpenLightbox).toHaveBeenCalledWith(
      ['/uploads/gym_machines/m/a.jpg'],
      0,
      'R04 · Chest press'
    );
  });

  it('has no photo for a machine without one, or in the compact line', () => {
    const { rerender } = render(<ExerciseMachineLine machine={machine} />);
    expect(screen.queryByTestId('exercise-machine-line-photo')).toBeNull();
    rerender(
      <ExerciseMachineLine
        machine={{ ...machine, image_url: '/uploads/gym_machines/m/a.jpg' }}
        showNotes={false}
      />
    );
    expect(screen.queryByTestId('exercise-machine-line-photo')).toBeNull();
  });

  it('offers to edit the settings only when asked to', () => {
    const onEdit = jest.fn();
    const { rerender } = render(<ExerciseMachineLine machine={machine} />);
    expect(screen.queryByText('Edit settings')).toBeNull();
    rerender(<ExerciseMachineLine machine={machine} onEditSettings={onEdit} />);
    fireEvent.press(screen.getByText('Edit settings'));
    expect(onEdit).toHaveBeenCalledWith(machine);
  });
});
