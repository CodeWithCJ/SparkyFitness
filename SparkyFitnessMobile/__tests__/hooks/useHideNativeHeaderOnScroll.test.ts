import { renderHook } from '@testing-library/react-native';
import { setHidesBarsOnSwipe } from '../../modules/side-bar-metrics';
import { useHideNativeHeaderOnScroll } from '../../src/hooks/useHideNativeHeaderOnScroll';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void) => {
    const React = jest.requireActual('react');
    React.useEffect(effect, [effect]);
  },
}));
jest.mock('../../modules/side-bar-metrics', () => ({
  setHidesBarsOnSwipe: jest.fn(),
}));

const setMock = jest.mocked(setHidesBarsOnSwipe);

describe('useHideNativeHeaderOnScroll', () => {
  beforeEach(() => setMock.mockClear());

  it('leaves a screen without a native header alone', async () => {
    await renderHook(() =>
      useHideNativeHeaderOnScroll({ active: false, enabled: true, view: 'a' })
    );
    expect(setMock).not.toHaveBeenCalled();
  });

  it('applies again when the view or the permission changes', async () => {
    const { rerender } = await renderHook(
      (props: { enabled: boolean; view: string }) =>
        useHideNativeHeaderOnScroll({ active: true, ...props }),
      { initialProps: { enabled: true, view: 'a' } }
    );
    await rerender({ enabled: true, view: 'b' });
    await rerender({ enabled: false, view: 'b' });
    expect(setMock.mock.calls).toEqual([[true], [true], [false]]);
  });

  it('turns it off again when the screen stops being active', async () => {
    const { rerender } = await renderHook(
      (props: { active: boolean }) =>
        useHideNativeHeaderOnScroll({ ...props, enabled: true, view: 'a' }),
      { initialProps: { active: true } }
    );
    await rerender({ active: false });
    expect(setMock.mock.calls).toEqual([[true], [false]]);
  });
});
