import React from 'react';
import { render, screen } from '@testing-library/react-native';
import ExerciseMachineLine from '../../src/components/ExerciseMachineLine';

const machine = {
  id: 'machine-1',
  name: 'Chest press',
  label: 'R04',
  brand: 'gym80',
  notes: 'Seat 4, low grip',
};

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
});
