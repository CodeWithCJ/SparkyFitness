import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { CardioLog } from '@/pages/Exercises/CardioLog';

jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
    getEnergyUnitString: (unit: string) => unit,
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValue?: string) => defaultValue,
  }),
}));

// Stateful wrapper so the controlled value prop round-trips like the real
// dialogs do — without this, NumericInput would reset on the next render.
const Harness = ({
  onDurationChange = () => {},
  onDistanceChange = () => {},
}: {
  onDurationChange?: (v: number | '') => void;
  onDistanceChange?: (v: number | '') => void;
}) => {
  const [duration, setDuration] = useState<number | ''>('');
  const [distance, setDistance] = useState<number | ''>('');
  return (
    <CardioLog
      durationMinutes={duration}
      distance={distance}
      caloriesBurned=""
      avgHeartRate=""
      rpe=""
      distanceUnit="km"
      onDurationChange={(v) => {
        setDuration(v);
        onDurationChange(v);
      }}
      onDistanceChange={(v) => {
        setDistance(v);
        onDistanceChange(v);
      }}
      onCaloriesChange={() => {}}
      onAvgHeartRateChange={() => {}}
      onRpeChange={() => {}}
    />
  );
};

const inputFor = (label: RegExp) =>
  screen
    .getByText(label)
    .closest('div')!
    .querySelector('input') as HTMLInputElement;

describe('CardioLog', () => {
  it('accepts plain minutes and shows them as m:ss', () => {
    const onDurationChange = jest.fn();
    render(<Harness onDurationChange={onDurationChange} />);

    const duration = inputFor(/Duration \(m:ss\)/);
    fireEvent.focus(duration);
    fireEvent.change(duration, { target: { value: '1.25' } });
    fireEvent.blur(duration);

    expect(onDurationChange).toHaveBeenLastCalledWith(1.25);
    expect(duration).toHaveValue('1:15');
  });

  it('accepts a decimal distance', () => {
    const onDistanceChange = jest.fn();
    render(<Harness onDistanceChange={onDistanceChange} />);

    const distance = inputFor(/Distance/);
    fireEvent.focus(distance);
    fireEvent.change(distance, { target: { value: '5.3' } });
    fireEvent.blur(distance);

    expect(onDistanceChange).toHaveBeenLastCalledWith(5.3);
    expect(distance).toHaveValue(5.3);
  });

  it('clamps a negative distance to 0 on blur', () => {
    const onDistanceChange = jest.fn();
    render(<Harness onDistanceChange={onDistanceChange} />);

    const distance = inputFor(/Distance/);
    fireEvent.focus(distance);
    fireEvent.change(distance, { target: { value: '-5' } });
    fireEvent.blur(distance);

    expect(onDistanceChange).toHaveBeenLastCalledWith(0);
    expect(distance).toHaveValue(0);
  });

  it('ignores text that is not a time', () => {
    const onDurationChange = jest.fn();
    render(<Harness onDurationChange={onDurationChange} />);

    const duration = inputFor(/Duration \(m:ss\)/);
    fireEvent.focus(duration);
    fireEvent.change(duration, { target: { value: '-2' } });
    fireEvent.blur(duration);

    expect(onDurationChange).not.toHaveBeenCalled();
    expect(duration).toHaveValue('');
  });

  it('accepts minutes and seconds (#3732)', () => {
    const onDurationChange = jest.fn();
    render(<Harness onDurationChange={onDurationChange} />);

    const duration = inputFor(/Duration \(m:ss\)/);
    fireEvent.change(duration, { target: { value: '7:30' } });
    fireEvent.blur(duration);

    expect(onDurationChange).toHaveBeenLastCalledWith(7.5);
    expect(duration).toHaveValue('7:30');
  });
});
