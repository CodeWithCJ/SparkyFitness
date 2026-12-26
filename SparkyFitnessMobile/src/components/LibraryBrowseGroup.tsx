import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';

export interface LibraryBrowseRow {
  key: string;
  title: string;
  subtitle?: string;
  /** Shown before the chevron, e.g. how many items are saved. */
  count?: number | string;
  onPress: () => void;
}

interface LibraryBrowseGroupProps {
  title: string;
  /** Rows to draw, in order. A group with none is not drawn. */
  rows: (LibraryBrowseRow | false)[];
  testIDPrefix?: string;
}

/** A titled card of Library rows, with a divider between rows. */
const LibraryBrowseGroup: React.FC<LibraryBrowseGroupProps> = ({
  title,
  rows,
  testIDPrefix,
}) => {
  const mutedColor = useCSSVariable('--color-text-muted') as string;
  const shown = rows.filter((row): row is LibraryBrowseRow => row !== false);
  if (shown.length === 0) return null;

  return (
    <View className="mb-6">
      <Text
        className="text-lg font-semibold text-text-primary mb-3"
        accessibilityRole="header"
      >
        {title}
      </Text>
      <View className="bg-surface rounded-xl shadow-sm overflow-hidden">
        {shown.map((row, index) => (
          <Pressable
            key={row.key}
            testID={testIDPrefix ? `${testIDPrefix}-${row.key}` : undefined}
            accessibilityRole="button"
            className={`px-4 py-4 flex-row items-center justify-between ${
              index < shown.length - 1 ? 'border-b border-border-subtle' : ''
            }`}
            onPress={row.onPress}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          >
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-text-primary">
                {row.title}
              </Text>
              {row.subtitle ? (
                <Text className="text-sm text-text-secondary mt-0.5">
                  {row.subtitle}
                </Text>
              ) : null}
            </View>
            <View className="flex-row items-center">
              {row.count !== undefined && (
                <Text className="text-text-secondary text-base mr-2">
                  {row.count}
                </Text>
              )}
              <Icon name="chevron-forward" size={20} color={mutedColor} />
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
};

export default LibraryBrowseGroup;
