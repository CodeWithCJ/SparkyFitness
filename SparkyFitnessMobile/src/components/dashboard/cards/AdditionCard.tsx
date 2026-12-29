import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  LinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import { useCSSVariable, useUniwind } from 'uniwind';
import Icon from '../../Icon';
import { formatLocalizedNumber } from '../../../localization';
import type { DashboardSize } from './defineDashboardCard';

export type ViewStatus = {
  isConnected: boolean;
  onPress?: () => void;
  loading?: boolean;
  error?: boolean;
};

export const number = (value: number, digits = 0) =>
  formatLocalizedNumber(value, { maximumFractionDigits: digits });

export function AdditionCard({
  title,
  showTitle,
  tone,
  size,
  onPress,
  children,
}: {
  title: string;
  showTitle: boolean;
  tone: string;
  size: DashboardSize;
  onPress?: () => void;
  children: ReactNode;
}) {
  const { theme } = useUniwind();
  const gradient = useId();
  const color = useCSSVariable(`--color-${tone}`) as string;
  const accent = useCSSVariable('--color-accent-primary') as string;
  const { fontScale } = useWindowDimensions();
  const compact = size.rowSpan === 1;
  const [height, setHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const scale =
    height > 0 && contentHeight > height ? height / contentHeight : 1;
  return (
    <View
      className="flex-1 rounded-xl bg-surface overflow-hidden"
      testID={`dashboard-addition-${tone}`}
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
    >
      <View
        pointerEvents="none"
        className="absolute inset-0"
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width="100%" height="100%">
          <Defs>
            <LinearGradient id={gradient} x1="0%" y1="0%" x2="46%" y2="100%">
              <Stop
                offset="0%"
                stopColor={color}
                stopOpacity={theme === 'light' ? 0.15 : 0.23}
              />
              <Stop
                offset={theme === 'light' ? '72%' : '76%'}
                stopColor={color}
                stopOpacity={0}
              />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${gradient})`} />
        </Svg>
      </View>
      {/* Measure natural content height independently of the fixed grid cell.
          The transform changes the display size without changing that layout. */}
      <View
        testID="dashboard-addition-content"
        accessibilityLabel={showTitle ? undefined : title}
        className="absolute inset-x-0 top-0"
        onLayout={({ nativeEvent }) =>
          setContentHeight(nativeEvent.layout.height)
        }
        style={{
          minHeight: height,
          transformOrigin: 'top center',
          transform: [{ scale }],
          gap: compact ? 2 : 5,
          paddingHorizontal: compact ? 9 : 11,
          paddingVertical: compact ? 5 : 8,
          paddingRight: !showTitle && onPress ? 26 : compact ? 9 : 11,
        }}
      >
        {showTitle ? (
          <Pressable
            disabled={!onPress}
            onPress={onPress}
            accessibilityRole={onPress ? 'button' : 'header'}
            accessibilityLabel={title}
            className="flex-row items-center gap-1"
          >
            <Text
              className="flex-1 text-text-primary font-bold"
              style={{ fontSize: compact ? 11 : 13 }}
            >
              {title}
            </Text>
            {onPress && (
              <Icon name="chevron-forward" size={13} color={accent} />
            )}
          </Pressable>
        ) : null}
        {onPress ? (
          <Pressable
            accessible={false}
            onPress={onPress}
            style={{ flexGrow: 1, gap: compact ? 2 : 5 }}
          >
            {children}
          </Pressable>
        ) : (
          <View
            style={{
              flexGrow: 1,
              gap: compact ? 2 : 5,
              justifyContent:
                compact && fontScale <= 1.15 ? 'center' : undefined,
            }}
          >
            {children}
          </View>
        )}
      </View>
      {!showTitle && onPress && (
        <Pressable
          className="absolute right-0 top-0 items-center justify-center w-7 h-8"
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={onPress}
        >
          <Icon name="chevron-forward" size={14} color={accent} />
        </Pressable>
      )}
    </View>
  );
}

export function Caption({ children }: { children: ReactNode }) {
  return <Text className="text-xs text-text-secondary">{children}</Text>;
}

export function Headline({
  children,
  color,
  compact,
  suffix,
}: {
  children: ReactNode;
  color?: string;
  compact?: boolean;
  suffix?: string;
}) {
  const textColor = useCSSVariable('--color-text-primary') as string;
  const value = (
    <Text
      className="font-bold"
      style={{
        color: color ?? textColor,
        fontSize: compact ? 19 : 26,
        fontVariant: ['tabular-nums'],
      }}
    >
      {children}
    </Text>
  );
  if (!suffix) return value;

  // Keep the suffix's line height from affecting the larger text on Android.
  return (
    <View accessible className="flex-row flex-wrap items-baseline gap-x-1">
      {value}
      <Text className="text-xs font-bold text-text-secondary">{suffix}</Text>
    </View>
  );
}

export function Panel({ children }: { children: ReactNode }) {
  return (
    <View className="rounded-lg bg-surface/65 px-2 py-1.5 gap-1">
      {children}
    </View>
  );
}

export function CardAction({
  label,
  onPress,
}: {
  label: string;
  onPress?: () => void;
}) {
  if (!onPress)
    return (
      <Text className="self-start py-1 text-accent-primary text-sm font-bold">
        {label}
      </Text>
    );
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="self-start py-1"
    >
      <Text className="text-accent-primary text-sm font-bold">{label}</Text>
    </Pressable>
  );
}

export function CardStatus({
  label,
  loading,
  error,
  connected = true,
  children,
}: {
  label: string;
  loading?: boolean;
  error?: boolean;
  connected?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <View className="flex-1 justify-center items-center gap-1">
      <Text className="text-center text-text-primary text-sm font-semibold">
        {loading
          ? t('dashboardAdditions.loading', { defaultValue: 'Loading…' })
          : !connected && error
            ? t('dashboardAdditions.offline', {
                defaultValue: 'Data unavailable offline',
              })
            : error
              ? t('dashboardAdditions.unavailable', {
                  defaultValue: 'Data unavailable',
                })
              : label}
      </Text>
      {!loading && children}
    </View>
  );
}

export function Track({
  fraction,
  color,
}: {
  fraction: number;
  color: string;
}) {
  return (
    <View
      className="h-1.5 rounded-full bg-progress-track overflow-hidden"
      importantForAccessibility="no"
    >
      <View
        className="h-full rounded-full"
        style={{
          backgroundColor: color,
          width: `${100 * Math.max(0, Math.min(1, fraction))}%`,
        }}
      />
    </View>
  );
}

export function Trend({
  series,
  height = 37,
  label,
}: {
  series: { values: (number | null)[]; color: string }[];
  height?: number;
  label: string;
}) {
  const points = series.flatMap(({ values }) =>
    values.filter(
      (value): value is number => value != null && Number.isFinite(value)
    )
  );
  if (!points.length) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ height }}
    >
      <Svg
        width="100%"
        height={height}
        viewBox={`0 0 200 ${height}`}
        preserveAspectRatio="none"
      >
        {series.map(({ values, color }) => {
          let path = '';
          const marks = values.map((value, i) => {
            if (value == null) return null;
            const x = 3 + (194 * i) / Math.max(1, values.length - 1);
            const y =
              min === max
                ? height / 2
                : 3 + ((height - 6) * (max - value)) / (max - min);
            path += `${i === 0 || values[i - 1] == null ? 'M' : 'L'}${x} ${y} `;
            return values[i - 1] == null && values[i + 1] == null ? (
              <Circle key={i} cx={x} cy={y} r={2} fill={color} />
            ) : null;
          });
          return (
            <G key={color}>
              <Path d={path} stroke={color} strokeWidth={2} fill="none" />
              {marks}
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

export function useCardLayout(size: DashboardSize) {
  const { fontScale } = useWindowDimensions();
  return {
    wide: size.columnSpan >= 3 && fontScale <= 1.65,
    tall: size.rowSpan >= 3,
    expanded: size.columnSpan === 4 && size.rowSpan >= 3,
  };
}
