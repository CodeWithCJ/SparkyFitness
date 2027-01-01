import type { TextProps } from 'react-native';

/** Check the native text props, independently of how Yoga wraps its row. */
export function expectScalableSleepText(...elements: { props: TextProps }[]) {
  for (const { props } of elements) {
    expect(props.numberOfLines).toBeUndefined();
    expect(props.adjustsFontSizeToFit).not.toBe(true);
    expect(props.allowFontScaling).not.toBe(false);
    expect(props.maxFontSizeMultiplier).toBeUndefined();
  }
}
