import React from 'react';
import { Text } from 'react-native';

/** A heading over settings that are each their own card. */
const SettingsSectionTitle: React.FC<{ title: string }> = ({ title }) => (
  <Text
    className="text-xs font-bold text-text-secondary uppercase tracking-wider px-2 mb-2"
    accessibilityRole="header"
  >
    {title}
  </Text>
);

export default SettingsSectionTitle;
