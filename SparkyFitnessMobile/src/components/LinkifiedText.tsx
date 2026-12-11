import { Linking, Text } from 'react-native';
import type { TextProps } from 'react-native';
import { splitTextLinks } from '@workspace/shared';
import { addLog } from '../services/LogService';

function openLink(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  Linking.openURL(url).catch((error) => {
    addLog('Failed to open a link', 'WARNING', [url, String(error)]);
  });
}

/**
 * A `Text` whose http(s) addresses open in the browser when tapped (#3511).
 * A tap on a link is handled by the link, so a pressable parent (such as an
 * expandable description) does not also react to it.
 */
export default function LinkifiedText({
  children,
  ...textProps
}: Omit<TextProps, 'children'> & { children: string }) {
  const parts = splitTextLinks(children);
  return (
    <Text {...textProps}>
      {parts.map((part, index) =>
        part.href ? (
          <Text
            key={index}
            accessibilityRole="link"
            className="text-accent-primary underline"
            onPress={() => openLink(part.href!)}
          >
            {part.text}
          </Text>
        ) : (
          part.text
        )
      )}
    </Text>
  );
}
