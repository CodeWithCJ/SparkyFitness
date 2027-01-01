import {
  MOVEMENT_PROFILES,
  MOVEMENT_TYPES,
  resolveRepMovement,
} from '@workspace/shared';

describe('resolveRepMovement', () => {
  it('goes by the choice, whatever the exercise is called', () => {
    const movement = resolveRepMovement('Sentadilla con barra', 'squat');
    expect(movement.defaults.joint).toBe('knee');
    expect(movement.formExercise).toBe('squat');
    expect(movement.known).toBe(true);
  });

  it('lets the choice win over the name', () => {
    const movement = resolveRepMovement('Barbell squat', 'curl');
    expect(movement.defaults.joint).toBe('elbow');
    expect(movement.formExercise).toBeNull();
  });

  it('falls back to the name without a choice', () => {
    expect(resolveRepMovement('Barbell squat', null).formExercise).toBe(
      'squat'
    );
    expect(resolveRepMovement('Sentadilla', 'nonsense').known).toBe(false);
  });

  it('has a profile for every type', () => {
    for (const type of MOVEMENT_TYPES) {
      expect(MOVEMENT_PROFILES[type].joint).toBeTruthy();
    }
  });
});
