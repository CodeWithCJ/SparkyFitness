import React from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

/** One split or lap: label, pace, and a bar that is longer the faster it was. */
export const SplitRow: React.FC<{
  label: string;
  detail?: string;
  pace: string;
  fraction: number;
  fastest: boolean;
  fastestLabel: string;
}> = ({ label, detail, pace, fraction, fastest, fastestLabel }) => (
  <View className="py-1">
    <View className="flex-row flex-wrap justify-between gap-x-2">
      <Text className="max-w-full text-text-secondary text-sm">
        {label}
        {detail ? ` · ${detail}` : ''}
      </Text>
      <Text className="max-w-full text-text-primary text-sm font-semibold">
        {fastest ? `${fastestLabel} · ` : ''}
        {pace}
      </Text>
    </View>
    <View className="h-1.5 rounded-full bg-form-disabled mt-1">
      <View
        className={`h-1.5 rounded-full ${
          fastest ? 'bg-accent-primary' : 'bg-text-muted'
        }`}
        style={{ width: `${Math.round(fraction * 100)}%` }}
      />
    </View>
  </View>
);

/** A headline figure on a card. */
export const Stat: React.FC<{
  label: string;
  value: string;
  unit?: string;
}> = ({ label, value, unit }) => {
  const { fontScale } = useWindowDimensions();
  return (
    <View
      className={`grow shrink bg-surface rounded-xl py-3 mx-1 items-center ${value.length > 6 ? 'px-0.5' : 'px-3'}`}
      style={{
        flexBasis:
          (fontScale > 1.15 && value.length > 6 ? 110 : 76) * fontScale,
      }}
    >
      <Text className="text-center text-text-muted text-xs mb-1">{label}</Text>
      <Text className="text-center text-text-primary text-xl font-bold">
        {value}
      </Text>
      {unit ? (
        <Text className="text-center text-text-muted text-xs">{unit}</Text>
      ) : null}
    </View>
  );
};
