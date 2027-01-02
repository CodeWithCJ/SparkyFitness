import { powerCurveTicks } from '../../src/utils/powerCurveFormat';

describe('powerCurveTicks', () => {
  it('labels every duration where there is room', () => {
    expect(powerCurveTicks(10, 600)).toHaveLength(10);
  });

  it('thins the labels on a phone so they do not collide', () => {
    expect(powerCurveTicks(10, 310)).toEqual([0, 2, 4, 6, 8]);
    expect(powerCurveTicks(10, 180)).toEqual([0, 4, 8]);
  });

  it('starts thinned before the width is known', () => {
    expect(powerCurveTicks(10, 0)).toEqual([0, 2, 4, 6, 8]);
  });
});
