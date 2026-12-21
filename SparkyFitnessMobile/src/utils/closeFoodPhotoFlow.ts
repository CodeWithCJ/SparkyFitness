import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types/navigation';

type RootNavigation = Pick<
  NativeStackNavigationProp<RootStackParamList>,
  'pop' | 'popToTop'
> & {
  getState?: () => { routes: readonly { name: string }[] } | undefined;
};

/**
 * Closes the photo / describe flow. Started from the chat's Meal Card it goes
 * back to the chat (one pop); from anywhere else it returns to the tabs, as
 * the flow always has.
 */
export function closeFoodPhotoFlow(
  rootNavigation: RootNavigation | undefined
): void {
  if (!rootNavigation) return;
  const routes = rootNavigation.getState?.()?.routes ?? [];
  const below = routes.length >= 2 ? routes[routes.length - 2] : undefined;
  if (below?.name === 'Chat') {
    rootNavigation.pop();
    return;
  }
  rootNavigation.popToTop();
}
