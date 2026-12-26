import React from 'react';
import { Text, View } from 'react-native';
import type { SocialPerson } from '@workspace/shared';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

const SocialAvatar: React.FC<{ person: SocialPerson; large?: boolean }> = ({
  person,
  large,
}) => (
  <View
    className={`items-center justify-center rounded-full bg-raised ${
      large ? 'h-16 w-16' : 'h-10 w-10'
    }`}
    accessibilityElementsHidden
  >
    <Text
      className={`font-semibold text-text-secondary ${large ? 'text-xl' : 'text-sm'}`}
    >
      {initials(person.display_name)}
    </Text>
  </View>
);

export default SocialAvatar;
