import { replaceOwnRoute } from '../../src/utils/replaceOwnRoute';

describe('replaceOwnRoute', () => {
  it('replaces with the stack named as the target, so the caller is the route replaced', () => {
    const dispatch = jest.fn();

    replaceOwnRoute(
      { dispatch, getState: () => ({ key: 'stack-1' }) },
      'WorkoutPlans'
    );

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'REPLACE',
      payload: { name: 'WorkoutPlans', params: undefined },
      target: 'stack-1',
    });
  });
});
