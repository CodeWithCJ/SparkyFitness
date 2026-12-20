import { describe, expect, it } from 'vitest';
import { pickGarminGear } from '../services/garminGearService.js';

describe('pickGarminGear', () => {
  it('names gear by its own label, else make and model, else the id', () => {
    expect(
      pickGarminGear([
        { uuid: 'a-1', displayName: 'Daily trainers', gearTypeName: 'Shoes' },
        { uuid: 'b-2', customMakeModel: 'Nike Pegasus' },
        { uuid: 'd-4', gearMakeName: 'Brooks', gearModelName: 'Ghost Max 4' },
        { uuid: 'e-5', gearModelName: 'Ghost Max 4' },
        { uuid: 'c-3' },
      ])
    ).toEqual([
      { uuid: 'a-1', name: 'Daily trainers', type: 'Shoes', retired: false },
      { uuid: 'b-2', name: 'Nike Pegasus', type: null, retired: false },
      { uuid: 'd-4', name: 'Brooks Ghost Max 4', type: null, retired: false },
      { uuid: 'e-5', name: 'Ghost Max 4', type: null, retired: false },
      { uuid: 'c-3', name: 'c-3', type: null, retired: false },
    ]);
  });

  it('flags retired gear instead of dropping it', () => {
    expect(
      pickGarminGear([
        { uuid: 'a-1', displayName: 'Old', gearStatusName: 'retired' },
      ])[0].retired
    ).toBe(true);
  });

  it('skips entries without an id and tolerates a non-list', () => {
    expect(pickGarminGear([{ displayName: 'No id' }, null, 'x'])).toEqual([]);
    expect(pickGarminGear(undefined)).toEqual([]);
  });
});
