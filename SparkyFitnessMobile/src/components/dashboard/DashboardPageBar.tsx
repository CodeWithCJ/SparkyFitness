import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  type LayoutRectangle,
  type ScrollViewInstance,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon, { type IconName } from '../Icon';
import {
  type DashboardPage,
  type DashboardPageIcon,
} from '../../utils/dashboardLayout';
import { dashboardImageUri } from '../../services/dashboardImages';

const symbols: Record<
  Extract<DashboardPageIcon, { type: 'symbol' }>['name'],
  IconName
> = {
  home: 'tab-dashboard',
  fitness: 'page-fitness',
  moon: 'page-moon',
  nutrition: 'food',
  water: 'water',
  heart: 'heart-rate',
  pulse: 'page-activity',
  star: 'star',
  journal: 'document-text',
  person: 'page-person',
};

export function DashboardIcon({
  icon,
  color,
  size = 22,
}: {
  icon: DashboardPageIcon;
  color?: string;
  size?: number;
}) {
  const defaultColor = useCSSVariable('--color-text-primary') as string;
  const [failedImage, setFailedImage] = useState<string>();
  if (icon.type === 'emoji')
    return (
      <Text style={{ fontSize: size }} allowFontScaling={false}>
        {icon.value}
      </Text>
    );
  if (icon.type === 'image' && icon.id !== failedImage) {
    return (
      <Image
        source={{ uri: dashboardImageUri(icon.id) }}
        style={{ width: size, height: size, borderRadius: size / 4 }}
        onError={() => setFailedImage(icon.id)}
      />
    );
  }
  return (
    <Icon
      name={icon.type === 'symbol' ? symbols[icon.name] : 'page-home'}
      color={color ?? defaultColor}
      size={size}
    />
  );
}

export default function DashboardPageBar({
  pages,
  selectedId,
  onSelect,
  onEdit,
}: {
  pages: DashboardPage[];
  selectedId: string;
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const { t } = useTranslation();
  const home = t('dashboardPages.home', { defaultValue: 'Home' });
  const selectedColor = useCSSVariable('--color-text-link') as string;
  const scroll = useRef<ScrollViewInstance>(null);
  const measurements = useRef(new Map<string, LayoutRectangle>());
  const [width, setWidth] = useState(0);
  const itemWidth = Math.max(48, width / pages.length);
  const reveal = useCallback(() => {
    const item = measurements.current.get(selectedId);
    if (item && width)
      scroll.current?.scrollTo({
        x: Math.max(0, item.x + (item.width - width) / 2),
        animated: true,
      });
  }, [selectedId, width]);
  useEffect(() => {
    reveal();
  }, [reveal]);
  if (pages.length < 2) return null;
  return (
    <View
      className="mx-4 mt-1 mb-2 rounded-full bg-surface overflow-hidden"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroll}
        horizontal
        showsHorizontalScrollIndicator={false}
      >
        {pages.map((page) => {
          const selected = page.id === selectedId;
          const name = page.name || home;
          return (
            <Pressable
              key={page.id}
              accessibilityRole="tab"
              accessibilityLabel={name}
              accessibilityHint={t('dashboardPages.editHint', {
                defaultValue: 'Long press to edit this page',
              })}
              accessibilityState={{ selected }}
              className="items-center justify-center py-1"
              style={{ width: itemWidth, minHeight: 48 }}
              onLayout={(event) => {
                measurements.current.set(page.id, event.nativeEvent.layout);
                if (selected) reveal();
              }}
              onPress={() => onSelect(page.id)}
              onLongPress={() => onEdit(page.id)}
              accessibilityActions={[
                {
                  name: 'longpress',
                  label: t('dashboardPages.edit', {
                    defaultValue: 'Edit page',
                  }),
                },
              ]}
              onAccessibilityAction={(event) => {
                if (event.nativeEvent.actionName === 'longpress')
                  onEdit(page.id);
              }}
            >
              <View
                className={
                  selected ? 'rounded-full bg-accent-primary/15 p-2' : 'p-2'
                }
              >
                <DashboardIcon
                  icon={page.icon}
                  color={selected ? selectedColor : undefined}
                />
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
