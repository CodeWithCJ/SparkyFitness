import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { UnitCombobox } from '@/components/UnitCombobox';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

const groups = [
  {
    items: [
      { value: 'v1', label: '100 g' },
      { value: 'v2', label: '1 Jar (500 g)' },
    ],
  },
  { items: [{ value: 'cup', label: 'cup' }] },
];

function setup() {
  const onSelect = jest.fn();
  const onCreate = jest.fn();
  render(
    <UnitCombobox
      value="v1"
      groups={groups}
      existingUnits={['g', 'Jar (500 g)']}
      onSelect={onSelect}
      onCreate={onCreate}
    />
  );
  fireEvent.click(screen.getByRole('combobox'));
  const input = screen.getByPlaceholderText('Pick or type a unit');
  return { onSelect, onCreate, input };
}

describe('UnitCombobox', () => {
  it('filters the list by what is typed', () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'jar (' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option')).toHaveTextContent('1 Jar (500 g)');
  });

  it.each(['jar', 'cup', 'G', 'serving'])(
    'offers no new unit for "%s", which the food or the list has',
    (typed) => {
      const { input } = setup();
      fireEvent.change(input, { target: { value: typed } });
      expect(screen.queryByRole('option', { name: /^Use / })).toBeNull();
    }
  );

  it('adds new text as the last row', () => {
    const { input, onCreate, onSelect } = setup();
    fireEvent.change(input, { target: { value: '  My   bottle ' } });
    fireEvent.click(screen.getByRole('option', { name: 'Use "My bottle"' }));
    expect(onCreate).toHaveBeenCalledWith('My bottle');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('picks with the arrow keys and Enter', () => {
    const { input, onSelect } = setup();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('cup');
  });

  it('creates with Enter when nothing else matches', () => {
    const { input, onCreate } = setup();
    fireEvent.change(input, { target: { value: 'Sleeve' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCreate).toHaveBeenCalledWith('Sleeve');
  });
});
