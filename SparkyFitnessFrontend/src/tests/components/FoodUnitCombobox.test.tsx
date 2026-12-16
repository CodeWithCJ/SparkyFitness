import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FoodUnitCombobox } from '@/components/FoodUnitSelector/FoodUnitCombobox';
import type { FoodVariant } from '@/types/food';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);

let mockActiveUserId = 'user-1';
jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', activeUserId: mockActiveUserId },
  }),
}));
const mockMutateAsync = jest.fn();
jest.mock('@/hooks/Foods/useFoodVariants', () => ({
  useCreateFoodVariantMutation: () => ({ mutateAsync: mockMutateAsync }),
}));

const variant = (overrides: Partial<FoodVariant> = {}): FoodVariant => ({
  id: 'base',
  serving_size: 100,
  serving_unit: 'g',
  calories: 100,
  protein: 2,
  carbs: 4,
  fat: 6,
  ...overrides,
});

function setup(ownerId: string, base: FoodVariant = variant()) {
  const onUnitAdded = jest.fn();
  render(
    <FoodUnitCombobox
      food={{ id: 'food-1', user_id: ownerId }}
      variants={[base]}
      selectedVariant={base}
      convertibleUnits={[]}
      value="base"
      onSelect={jest.fn()}
      onUnitAdded={onUnitAdded}
      labelPrefix="foodUnitSelector"
    />
  );
  fireEvent.click(screen.getByRole('combobox'));
  return { onUnitAdded };
}

const type = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText('Pick or type a unit'), {
    target: { value: text },
  });

beforeEach(() => {
  mockActiveUserId = 'user-1';
  mockMutateAsync.mockReset();
});

describe('FoodUnitCombobox typed units', () => {
  it('saves a named portion on your own food and hands it back', async () => {
    mockMutateAsync.mockResolvedValue({ id: 'jar' });
    const { onUnitAdded } = setup('user-1');
    type('Jar');
    fireEvent.click(screen.getByRole('option', { name: 'Use "Jar"' }));
    fireEvent.change(screen.getByLabelText('Weight (g)'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onUnitAdded).toHaveBeenCalled());
    expect(mockMutateAsync).toHaveBeenCalledWith({
      foodId: 'food-1',
      variant: expect.objectContaining({
        serving_unit: 'Jar (500 g)',
        serving_size: 1,
        calories: 500,
        fat: 30,
      }),
    });
    expect(onUnitAdded).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'jar', serving_unit: 'Jar (500 g)' })
    );
  });

  it('counts the selected unit for a food without a weight or volume', async () => {
    mockMutateAsync.mockResolvedValue({ id: 'sleeve' });
    const { onUnitAdded } = setup(
      'user-1',
      variant({ serving_size: 1, serving_unit: 'piece' })
    );
    type('Sleeve');
    fireEvent.click(screen.getByRole('option', { name: 'Use "Sleeve"' }));
    fireEvent.change(screen.getByLabelText('Amount (piece)'), {
      target: { value: '3' },
    });
    expect(screen.getByText('1 Sleeve = 3 piece')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(onUnitAdded).toHaveBeenCalled());
    expect(mockMutateAsync.mock.calls[0]![0].variant).toMatchObject({
      serving_unit: 'Sleeve',
      serving_size: 1,
      calories: 300,
    });
  });

  it('stays open with an error when the save fails', async () => {
    mockMutateAsync.mockRejectedValue(new Error('offline'));
    const { onUnitAdded } = setup('user-1');
    type('Jar');
    fireEvent.click(screen.getByRole('option', { name: 'Use "Jar"' }));
    fireEvent.change(screen.getByLabelText('Weight (g)'), {
      target: { value: '500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the unit"
    );
    expect(onUnitAdded).not.toHaveBeenCalled();
  });

  it("offers no new unit on someone else's food", () => {
    setup('other-user');
    type('Jar');
    expect(screen.queryByRole('option', { name: 'Use "Jar"' })).toBeNull();
  });

  it('offers no new unit while acting for someone else', () => {
    mockActiveUserId = 'someone-else';
    setup('user-1');
    type('Jar');
    expect(screen.queryByRole('option', { name: 'Use "Jar"' })).toBeNull();
  });
});

describe('FoodUnitCombobox long labels (#4161)', () => {
  it('keeps the full unit text in a title when the control cuts it', () => {
    const long = variant({
      id: 'jar',
      serving_size: 1,
      serving_unit: 'Half jar (250 g) with a very long name',
    });
    render(
      <FoodUnitCombobox
        food={{ id: 'food-1', user_id: 'user-1' }}
        variants={[long]}
        selectedVariant={long}
        convertibleUnits={[]}
        value="jar"
        onSelect={jest.fn()}
        onUnitAdded={jest.fn()}
        labelPrefix="foodUnitSelector"
      />
    );
    expect(screen.getByRole('combobox')).toHaveAttribute(
      'title',
      expect.stringContaining('Half jar (250 g) with a very long name')
    );
  });
});
