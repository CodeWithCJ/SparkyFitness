import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  clipShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  multilineTextAlignment,
  padding,
  resizable,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity } from 'expo-widgets';

/**
 * Live Activity for a running fast (#2192). Like the brushing one, import it
 * only from `fastingLiveActivity.ios.ts`: `createLiveActivity` runs at module
 * scope and would evaluate iOS-only native modules in the Android bundle. The
 * OS counts the timer up from `startMs`. Every string arrives translated.
 */
export type FastingLiveActivityProps = {
  title: string;
  startMs: number;
  /** "Goal at 12:00", or empty for a fast with no goal. */
  goalLabel: string;
  /** file:// URI of the app icon in the shared app group container. */
  appIconUri?: string | null;
};

const FastingLiveActivity = (props: FastingLiveActivityProps) => {
  'widget';
  // The bundler serializes only this function body into the widget runtime, so
  // every helper must live inside it.
  const secondaryText = () =>
    foregroundStyle({ type: 'hierarchical', style: 'secondary' });

  const clock = (size: number, maxWidth: number) => (
    <Text
      date={new Date(props.startMs)}
      dateStyle="timer"
      modifiers={[
        font({ weight: 'semibold', size }),
        monospacedDigit(),
        multilineTextAlignment('trailing'),
        minimumScaleFactor(0.6),
        frame({ maxWidth, alignment: 'trailing' }),
      ]}
    />
  );

  const appIcon = (size: number) =>
    props.appIconUri != null ? (
      <Image
        uiImage={props.appIconUri}
        modifiers={[
          resizable(),
          frame({ width: size, height: size }),
          clipShape('circle'),
        ]}
      />
    ) : null;

  const icon = () => <Image systemName="timer" />;

  const goal = (size: number) => (
    <Text modifiers={[secondaryText(), font({ size }), lineLimit(1)]}>
      {props.goalLabel}
    </Text>
  );

  return {
    banner: (
      <VStack
        alignment="leading"
        spacing={6}
        modifiers={[padding({ horizontal: 16, vertical: 12 })]}
      >
        <HStack spacing={6}>
          {appIcon(16)}
          <Text modifiers={[font({ weight: 'semibold', size: 15 })]}>
            {props.title}
          </Text>
          <Spacer />
        </HStack>
        <HStack>
          {goal(14)}
          <Spacer />
          {clock(28, 140)}
        </HStack>
      </VStack>
    ),
    // Apple Watch Smart Stack (watchOS 11+) and CarPlay.
    bannerSmall: (
      <VStack alignment="leading" spacing={2} modifiers={[padding({ all: 8 })]}>
        <HStack>
          <Text modifiers={[font({ weight: 'bold', size: 13 }), lineLimit(1)]}>
            {props.title}
          </Text>
          <Spacer />
          {clock(13, 76)}
        </HStack>
        {goal(12)}
      </VStack>
    ),
    compactLeading: appIcon(24) ?? icon(),
    compactTrailing: clock(14, 64),
    minimal: appIcon(22) ?? icon(),
    expandedLeading: (
      <HStack spacing={6} modifiers={[padding({ leading: 12 })]}>
        {appIcon(22) ?? icon()}
        <Text modifiers={[font({ weight: 'bold' }), lineLimit(1)]}>
          {props.title}
        </Text>
      </HStack>
    ),
    expandedTrailing: (
      <HStack modifiers={[padding({ trailing: 12 })]}>{clock(18, 90)}</HStack>
    ),
    expandedBottom: (
      <HStack modifiers={[padding({ horizontal: 12, bottom: 8 })]}>
        {goal(14)}
        <Spacer />
      </HStack>
    ),
  };
};

export default createLiveActivity<FastingLiveActivityProps>(
  'FastingLiveActivity',
  FastingLiveActivity
);
