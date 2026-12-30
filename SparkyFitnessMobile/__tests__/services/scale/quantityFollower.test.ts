import {
  INITIAL_FOLLOW_STATE,
  followReducer,
  type FollowAction,
  type FollowState,
} from '../../../src/services/scale/quantityFollower';

const run = (
  actions: FollowAction[],
  from: FollowState = INITIAL_FOLLOW_STATE
) => actions.reduce(followReducer, from);

describe('followReducer', () => {
  it('starts following with nothing to show', () => {
    expect(INITIAL_FOLLOW_STATE).toEqual({
      mode: 'following',
      grams: null,
      negative: false,
    });
  });

  it('follows the live magnitude and remembers the sign', () => {
    expect(run([{ type: 'live', grams: 150 }])).toEqual({
      mode: 'following',
      grams: 150,
      negative: false,
    });
    expect(run([{ type: 'live', grams: -150 }])).toEqual({
      mode: 'following',
      grams: 150,
      negative: true,
    });
  });

  it('ignores an empty scale until a real weight arrives, so a pre-filled quantity survives', () => {
    expect(
      run([
        { type: 'live', grams: 0 },
        { type: 'live', grams: 0 },
      ])
    ).toBe(INITIAL_FOLLOW_STATE);
    expect(run([{ type: 'live', grams: 1 }]).grams).toBe(1);
  });

  it('follows a drop back to zero once a real weight has been seen', () => {
    expect(
      run([
        { type: 'live', grams: 150 },
        { type: 'live', grams: 0 },
      ])
    ).toEqual({ mode: 'following', grams: 0, negative: false });
  });

  it('ignores an empty scale again after weigh again', () => {
    expect(
      run([
        { type: 'live', grams: 176 },
        { type: 'capture' },
        { type: 'resume' },
        { type: 'live', grams: 0 },
      ])
    ).toBe(INITIAL_FOLLOW_STATE);
  });

  it('keeps following the live reading, however steady, until the user captures', () => {
    expect(
      run([
        { type: 'live', grams: 176 },
        { type: 'live', grams: 177 },
        { type: 'live', grams: 175 },
      ])
    ).toEqual({ mode: 'following', grams: 175, negative: false });
  });

  it('captures the reading on screen and ignores live readings afterwards', () => {
    const locked = run([
      { type: 'live', grams: 90 },
      { type: 'live', grams: 91 },
      { type: 'capture' },
    ]);
    expect(locked).toEqual({ mode: 'locked', grams: 91, negative: false });
    expect(
      run(
        [
          { type: 'live', grams: 0 },
          { type: 'live', grams: -500 },
        ],
        locked
      )
    ).toBe(locked);
  });

  it('captures a negative reading on its magnitude', () => {
    expect(run([{ type: 'live', grams: -150 }, { type: 'capture' }])).toEqual({
      mode: 'locked',
      grams: 150,
      negative: true,
    });
  });

  it('has nothing to capture before the scale reports a weight, or after a manual edit', () => {
    expect(run([{ type: 'capture' }])).toBe(INITIAL_FOLLOW_STATE);
    const manual = run([{ type: 'live', grams: 80 }, { type: 'manual' }]);
    expect(run([{ type: 'capture' }], manual)).toBe(manual);
  });

  it('a tare press releases a kept weight so the next weighing is followed', () => {
    const kept = run([{ type: 'live', grams: 176 }, { type: 'capture' }]);
    expect(run([{ type: 'tare' }], kept)).toEqual(INITIAL_FOLLOW_STATE);
  });

  it('a tare press leaves a manual edit and a live weighing alone', () => {
    const manual = run([{ type: 'live', grams: 80 }, { type: 'manual' }]);
    expect(run([{ type: 'tare' }], manual)).toBe(manual);
    const following = run([{ type: 'live', grams: 80 }]);
    expect(run([{ type: 'tare' }], following)).toBe(following);
  });

  it('stops following after a manual edit and ignores the scale until resumed', () => {
    const manual = run([{ type: 'live', grams: 80 }, { type: 'manual' }]);
    expect(manual.mode).toBe('manual');
    expect(
      run([{ type: 'live', grams: 500 }, { type: 'capture' }], manual)
    ).toBe(manual);
  });

  it('weigh again (resume) returns to following from locked or manual', () => {
    expect(
      run([
        { type: 'live', grams: 176 },
        { type: 'capture' },
        { type: 'resume' },
      ])
    ).toEqual(INITIAL_FOLLOW_STATE);
    expect(run([{ type: 'manual' }, { type: 'resume' }])).toEqual(
      INITIAL_FOLLOW_STATE
    );
  });

  it('confirm updates the shown weight and locks from following, locked, or manual', () => {
    expect(run([{ type: 'confirm', grams: 150 }])).toEqual({
      mode: 'locked',
      grams: 150,
      negative: false,
    });
    const locked = run([{ type: 'live', grams: 100 }, { type: 'capture' }]);
    expect(run([{ type: 'confirm', grams: 150 }], locked)).toEqual({
      mode: 'locked',
      grams: 150,
      negative: false,
    });
    const manual = run([{ type: 'live', grams: 80 }, { type: 'manual' }]);
    expect(run([{ type: 'confirm', grams: -120 }], manual)).toEqual({
      mode: 'locked',
      grams: 120,
      negative: true,
    });
    expect(run([{ type: 'confirm', grams: 0 }], locked)).toBe(locked);
  });
});
