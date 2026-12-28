import { render, fireEvent } from '@testing-library/react';
import { UnitInput } from '@/components/ui/UnitInput';

it.each(['kg', 'lbs', 'st_lbs', 'ft_in', 'inches'])(
  'only submits intentional changes to rounded %s displays',
  (unit) => {
    const onChange = jest.fn();
    const height = unit === 'ft_in' || unit === 'inches';
    const { getAllByRole } = render(
      <UnitInput
        value={height ? 175.03 : 80.04}
        unit={unit}
        type={height ? 'height' : 'weight'}
        onChange={onChange}
      />
    );
    const fields = getAllByRole('spinbutton');
    for (const field of fields) {
      fireEvent.focus(field);
      fireEvent.blur(field);
    }
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(fields[0]!, { target: { value: '10' } });
    fireEvent.blur(fields[0]!);
    expect(onChange).toHaveBeenCalledWith(expect.any(Number));
  }
);
