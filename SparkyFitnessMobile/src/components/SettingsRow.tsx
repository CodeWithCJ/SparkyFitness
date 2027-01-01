import React, { createContext, useContext } from 'react';
import {
  View,
  Text,
  Pressable,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon, { type IconName } from './Icon';

const SettingsRowGroupContext = createContext<{ grouped: boolean }>({
  grouped: false,
});

interface SettingsRowGroupProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export const SettingsRowGroup: React.FC<SettingsRowGroupProps> = ({
  children,
  title,
  subtitle,
  style,
  className = '',
}) => {
  const items = React.Children.toArray(children).filter(Boolean);
  // A titled group whose rows are all hidden leaves its heading out too.
  if (items.length === 0) return null;
  return (
    <SettingsRowGroupContext.Provider value={{ grouped: true }}>
      <View
        className={`bg-surface rounded-xl mb-4 shadow-sm ${className}`}
        style={style}
      >
        {title && (
          <View className="px-4 pt-3 pb-1">
            <Text className="text-xs font-bold text-text-secondary uppercase tracking-wider">
              {title}
            </Text>
            {typeof subtitle === 'string' ? (
              <Text className="text-xs text-text-secondary mt-0.5">
                {subtitle}
              </Text>
            ) : subtitle ? (
              <View className="mt-0.5">{subtitle}</View>
            ) : null}
          </View>
        )}
        {items.map((child, i) => (
          <React.Fragment key={i}>
            {child}
            {i < items.length - 1 && <View className="h-px bg-border-subtle" />}
          </React.Fragment>
        ))}
      </View>
    </SettingsRowGroupContext.Provider>
  );
};

interface SettingsRowProps {
  icon?: IconName;
  title: string;
  subtitle?: React.ReactNode;
  /** Line clamp for string subtitles; 0 lets the text wrap freely. */
  subtitleNumberOfLines?: number;
  onPress?: () => void;
  rightAccessory?: React.ReactNode;
  iconColor?: string;
  iconBackgroundColor?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityActions?: AccessibilityActionInfo[];
  onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
  disabled?: boolean;
  /**
   * An action that belongs to the icon row right above it: its text lines up
   * with that row's text. Leave out the divider between the two.
   */
  nested?: boolean;
  testID?: string;
}

const SettingsRow: React.FC<SettingsRowProps> = ({
  icon,
  title,
  subtitle,
  subtitleNumberOfLines = 1,
  onPress,
  rightAccessory,
  iconColor,
  iconBackgroundColor,
  accessibilityLabel,
  accessibilityHint,
  accessibilityActions,
  onAccessibilityAction,
  disabled,
  nested,
  testID,
}) => {
  const { grouped } = useContext(SettingsRowGroupContext);
  const [textSecondary] = useCSSVariable(['--color-text-secondary']) as [
    string,
  ];

  const wrapperClass = grouped
    ? `${nested ? 'px-4 pb-4' : 'p-4'} flex-row items-center`
    : 'bg-surface rounded-xl p-4 mb-4 shadow-sm flex-row items-center';

  const tintColor = iconColor ?? textSecondary;
  const tileBg = iconBackgroundColor ?? 'transparent';

  const content = (
    <>
      {icon ? (
        <View
          className="w-10 h-10 rounded-lg items-center justify-center mr-3"
          style={{ backgroundColor: tileBg }}
        >
          <Icon name={icon} size={22} color={tintColor} weight="semibold" />
        </View>
      ) : nested ? (
        <View className="w-10 mr-3" />
      ) : null}
      <View className="flex-1 mr-2">
        <Text
          className={`${nested ? 'text-sm' : 'text-base'} font-semibold text-text-primary`}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {title}
        </Text>
        {typeof subtitle === 'string' ? (
          <Text
            className="text-sm text-text-secondary mt-0.5"
            numberOfLines={subtitleNumberOfLines}
            ellipsizeMode="middle"
          >
            {subtitle}
          </Text>
        ) : subtitle ? (
          <View className="mt-0.5">{subtitle}</View>
        ) : null}
      </View>
      {rightAccessory !== undefined ? (
        rightAccessory
      ) : onPress ? (
        <Icon name="chevron-forward" size={20} color={textSecondary} />
      ) : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        className={wrapperClass}
        accessibilityLabel={accessibilityLabel}
        testID={testID}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      className={wrapperClass}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      disabled={disabled}
      testID={testID}
      style={({ pressed }) =>
        disabled ? { opacity: 0.5 } : pressed ? { opacity: 0.7 } : null
      }
    >
      {content}
    </Pressable>
  );
};

export default SettingsRow;
