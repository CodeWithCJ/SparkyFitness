import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PresetEquipment } from '@workspace/shared';
import { PresetEquipmentPicker } from '@/pages/Exercises/PresetEquipmentPicker';

const options = [
  { id: 'm1', kind: 'machine', name: 'Chest press', label: 'R04' },
  { id: 'f1', kind: 'fixed_weight', name: 'Dumbbells rack 1', label: null },
];

const renderPicker = (
  value: PresetEquipment = { machineId: null, text: null }
) => {
  const onChange = jest.fn();
  render(
    <PresetEquipmentPicker
      id="equipment"
      options={options}
      value={value}
      onChange={onChange}
    />
  );
  fireEvent.click(screen.getByRole('combobox'));
  return onChange;
};

const typeQuery = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText('Search or type your own'), {
    target: { value },
  });

describe('PresetEquipmentPicker', () => {
  it('lists machines and fixed weights in their own groups', () => {
    renderPicker();
    expect(
      within(screen.getByRole('group', { name: 'Machines' })).getAllByRole(
        'option'
      )
    ).toHaveLength(1);
    expect(
      within(screen.getByRole('group', { name: 'Fixed weights' })).getByRole(
        'option',
        { name: 'Dumbbells rack 1' }
      )
    ).toBeInTheDocument();
  });

  it('replaces own text with the entry picked', () => {
    const onChange = renderPicker({ machineId: null, text: 'Red band' });
    expect(screen.getByRole('option', { name: 'Red band' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    fireEvent.click(screen.getByRole('option', { name: 'Dumbbells rack 1' }));
    expect(onChange).toHaveBeenCalledWith({ machineId: 'f1', text: null });
  });

  it('replaces a machine with typed text', () => {
    const onChange = renderPicker({ machineId: 'm1', text: null });
    typeQuery('Red band');
    fireEvent.click(screen.getByRole('option', { name: 'Use "Red band"' }));
    expect(onChange).toHaveBeenCalledWith({
      machineId: null,
      text: 'Red band',
    });
  });

  it('does not offer the name of a listed entry as own text', () => {
    renderPicker();
    typeQuery('dumbbells rack 1');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });
});
