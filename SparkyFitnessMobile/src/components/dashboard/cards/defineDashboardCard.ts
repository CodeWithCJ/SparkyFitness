import { lazy, type ComponentType } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { TFunction } from 'i18next';
import type { z } from 'zod';
import type { FeatureKey } from '@workspace/shared';
import type { IconName } from '../../Icon';
import type {
  RootStackParamList,
  TabParamList,
} from '../../../types/navigation';

export type DashboardSize = { columnSpan: number; rowSpan: number };
export type DashboardNavigation = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList, 'Dashboard'>,
  NativeStackNavigationProp<RootStackParamList>
>;
type DashboardDependency =
  'summary' | 'preferences' | 'nutrition' | 'water' | 'trends';
type Preview = IconName | 'ring' | 'bars' | 'progress';
type CardContext = {
  instanceId: string;
  date: string;
  size: DashboardSize;
  isConnected: boolean;
};

export type DashboardCardProps<S = undefined> = CardContext & {
  settings: S;
  onPress?: () => void;
};
export type DashboardEditorProps<S> = {
  settings: S;
  onChange: (settings: S) => void;
};
type PreviewProps<S> = { settings: S };
type Loader<P> = () => Promise<{ default: ComponentType<P> }>;
type CardSettings<S> = {
  schema: z.ZodType<S>;
  defaults: S;
  loadEditor?: Loader<DashboardEditorProps<S>>;
};
type RefreshContext = CardContext & { queryClient: QueryClient };

export type DashboardCardMetadata = {
  title: (t: TFunction) => string;
  description: (t: TFunction) => string;
  category: 'nutrition' | 'activity' | 'wellness' | 'general';
  preview: Preview;
  defaultVisible: boolean;
  feature?: FeatureKey;
  dependencies?: readonly DashboardDependency[];
  defaultSize?: DashboardSize;
  minSize?: DashboardSize;
  maxSize?: DashboardSize;
  heightMode?: 'intrinsic' | 'grid';
  isNew?: boolean;
  offline?: boolean;
  singlePage?: boolean;
};

export type DashboardCardRegistration = {
  View?: ComponentType<DashboardCardProps<unknown>>;
  Editor?: ComponentType<DashboardEditorProps<unknown>>;
  Preview?: ComponentType<PreviewProps<unknown>>;
  parseSettings?: (settings: unknown) => unknown;
  resolveSettings?: (settings: unknown) => unknown;
  onPress?: (navigation: DashboardNavigation, context: CardContext) => void;
  refreshKeys?: (context: CardContext) => readonly QueryKey[];
  refresh?: (context: RefreshContext) => Promise<unknown>;
};

type CardDefinition<K extends string, S> = DashboardCardMetadata &
  Omit<
    DashboardCardRegistration,
    'View' | 'Editor' | 'Preview' | 'parseSettings' | 'resolveSettings'
  > & {
    key: K;
    loadView: Loader<DashboardCardProps<S>>;
    loadPreview?: Loader<PreviewProps<S>>;
  };

export function defineDashboardCard<const K extends string>(
  definition: CardDefinition<K, undefined> & { settings?: never }
): DashboardCardMetadata & DashboardCardRegistration & { key: K };
export function defineDashboardCard<const K extends string, S>(
  definition: CardDefinition<K, S> & { settings: CardSettings<S> }
): DashboardCardMetadata & DashboardCardRegistration & { key: K };
export function defineDashboardCard<const K extends string, S>(
  definition: CardDefinition<K, S> & { settings?: CardSettings<S> }
): DashboardCardMetadata & DashboardCardRegistration & { key: K } {
  const { loadView, loadPreview, settings, ...metadata } = definition;
  const defaults = settings?.schema.parse(settings.defaults);
  // The host supplies only schema-validated settings or the validated defaults.
  return {
    ...metadata,
    View: lazy(loadView) as DashboardCardRegistration['View'],
    Preview:
      loadPreview &&
      (lazy(loadPreview) as DashboardCardRegistration['Preview']),
    Editor:
      settings?.loadEditor &&
      (lazy(settings.loadEditor) as DashboardCardRegistration['Editor']),
    parseSettings:
      settings &&
      ((value) => {
        if (value === undefined) return undefined;
        const result = settings.schema.safeParse(value);
        return result.success ? result.data : undefined;
      }),
    resolveSettings:
      settings &&
      ((value) => {
        if (value === undefined) return defaults;
        const result = settings.schema.safeParse(value);
        return result.success ? result.data : defaults;
      }),
  };
}
