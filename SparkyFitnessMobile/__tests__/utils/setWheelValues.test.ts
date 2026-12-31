import { setWheelValues, weightWheelRange } from '../../src/utils/focusView';

describe('setWheelValues', () => {
  it('offers every step in range, without float residue', () => {
    expect(setWheelValues({ base: 0, step: 0.1, min: 0, max: 0.3 })).toEqual([
      0, 0.1, 0.2, 0.3,
    ]);
  });

  it('always holds the opening value, off the grid or past the range', () => {
    expect(setWheelValues({ base: 6.3, step: 2.5, min: 0, max: 10 })).toEqual([
      0, 2.5, 5, 6.3, 7.5, 10,
    ]);
    expect(setWheelValues({ base: 12, step: 5, min: 0, max: 5 })).toEqual([
      0, 5, 10, 12,
    ]);
  });

  it('goes below zero for assisted bodyweight sets', () => {
    const { min, max } = weightWheelRange('kg', true);
    const values = setWheelValues({ base: 0, step: 50, min, max });
    expect(values[0]).toBe(-200);
    expect(values.filter((v) => Object.is(v, -0))).toEqual([]);
    expect(values).toContain(0);
  });

  it("walks a machine's stack both ways instead of the step", () => {
    const stack = [5, 12, 19, 26];
    const stepFrom = (base: number, direction: 1 | -1) =>
      (direction === 1
        ? stack.find((v) => v > base)
        : [...stack].reverse().find((v) => v < base)) ?? null;
    expect(
      setWheelValues({ base: 12, step: 2.5, stepFrom, min: 0, max: 500 })
    ).toEqual(stack);
  });

  it('does not fill every step out to a mistyped value', () => {
    const values = setWheelValues({
      base: 1000000,
      step: 2.5,
      min: 0,
      max: 500,
    });
    expect(values).toContain(1000000);
    expect(values.length).toBeLessThan(500);
  });
});
