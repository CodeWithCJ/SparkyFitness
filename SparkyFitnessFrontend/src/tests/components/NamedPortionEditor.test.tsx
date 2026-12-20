import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { NamedPortionEditor } from '@/components/FoodSearch/NamedPortionEditor';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

describe('NamedPortionEditor', () => {
  it('shows saved portion summaries beside the add action', () => {
    render(
      <NamedPortionEditor unit="g" onAdd={jest.fn()}>
        <p>1 Package (150 g) - 180 kcal</p>
      </NamedPortionEditor>
    );
    expect(
      screen.getByText('1 Package (150 g) - 180 kcal')
    ).toBeInTheDocument();
  });
  it('can be given an id so the form can scroll to it', () => {
    const { container } = render(
      <NamedPortionEditor id="named-portions-card" unit="g" onAdd={jest.fn()} />
    );
    expect(container.querySelector('#named-portions-card')).toHaveTextContent(
      'Named portions'
    );
  });
  it('adds a named measured portion and keeps cancel local to the draft', () => {
    const onAdd = jest.fn().mockReturnValue(true);
    render(<NamedPortionEditor unit="g" onAdd={onAdd} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add portion' }));
    fireEvent.change(screen.getByLabelText('Portion name'), {
      target: { value: 'Packung' },
    });
    fireEvent.change(screen.getByLabelText('Weight (g)'), {
      target: { value: '150' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Add portion to food' })
    );
    expect(onAdd).toHaveBeenCalledWith({
      name: 'Packung',
      amount: 150,
      unit: 'g',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add portion' }));
    fireEvent.change(screen.getByLabelText('Portion name'), {
      target: { value: 'Discarded' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Portion name')).not.toBeInTheDocument();
  });

  it('explains when a metric reference is required', () => {
    render(<NamedPortionEditor unit={null} onAdd={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Add portion' })).toBeDisabled();
    expect(
      screen.getByText(
        'Add a weight or volume unit first to calculate portions.'
      )
    ).toBeInTheDocument();
  });

  it('refuses a long name or a unit the food already has', () => {
    render(
      <NamedPortionEditor
        unit="g"
        onAdd={jest.fn()}
        existingUnits={['g', 'Jar (500 g)']}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add portion' }));
    fireEvent.change(screen.getByLabelText('Weight (g)'), {
      target: { value: '150' },
    });
    const name = screen.getByLabelText('Portion name');
    const add = screen.getByRole('button', { name: 'Add portion to food' });
    fireEvent.change(name, { target: { value: 'a'.repeat(41) } });
    expect(add).toBeDisabled();
    fireEvent.change(name, { target: { value: 'jar' } });
    expect(add).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This food already has that unit.'
    );
    fireEvent.change(name, { target: { value: 'Tube' } });
    expect(add).toBeEnabled();
  });
});
