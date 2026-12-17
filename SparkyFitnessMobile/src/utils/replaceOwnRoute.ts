import { StackActions, type NavigationAction } from '@react-navigation/native';

interface StackNavigationLike {
  dispatch: (action: NavigationAction) => void;
  getState: () => { key: string };
}

/**
 * Replaces the screen that calls it with another route.
 *
 * `navigation.replace` sends the calling route as the action's `source`, but
 * the stack router only honours `source` when the action also names the stack
 * as its `target`; without one it replaces whichever route is focused. If
 * another screen was pushed on top meanwhile (the active workout, opened from
 * its bar), that would remove it and leave the caller mounted. Naming the
 * stack makes the router replace the caller itself.
 */
export function replaceOwnRoute(
  navigation: StackNavigationLike,
  name: string
): void {
  navigation.dispatch({
    ...StackActions.replace(name),
    target: navigation.getState().key,
  });
}
