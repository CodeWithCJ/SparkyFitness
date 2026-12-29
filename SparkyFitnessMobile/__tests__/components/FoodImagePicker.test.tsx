import React from 'react';
import { Alert, Platform, type AlertButton } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import FoodImagePicker from '../../src/components/FoodImagePicker';
import type { ImageLightboxProps } from '../../src/components/ImageLightbox';
import type { PickerImage } from '../../src/utils/pickerImages';

let mockLightbox: ImageLightboxProps;
jest.mock('../../src/components/ImageLightbox', () => ({
  __esModule: true,
  default: (props: ImageLightboxProps) => {
    mockLightbox = props;
    return null;
  },
}));

const mockGetImageSource = jest.fn((path: string) => ({
  uri: `https://server.example${path}`,
  headers: { Authorization: 'token' },
}));
jest.mock('../../src/components/FoodImageSourceProvider', () => ({
  useFoodImageSourceContext: () => mockGetImageSource,
}));

const ITEMS: PickerImage[] = [
  { kind: 'saved', path: '/uploads/a.jpg' },
  { kind: 'new', uri: 'file:///b.jpg', id: 'new-1' },
];

describe('FoodImagePicker photo menu', () => {
  const originalOS = Platform.OS;
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => {
    alertSpy.mockRestore();
    Platform.OS = originalOS;
  });

  function openMenu(index: number): AlertButton[] {
    const { getByTestId } = render(
      <FoodImagePicker items={ITEMS} onItemsChange={jest.fn()} />
    );
    fireEvent.press(getByTestId(`food-image-tile-${index}`));
    return alertSpy.mock.calls[0][2];
  }

  it('opens the tapped photo in the viewer, with the others to swipe to', () => {
    const buttons = openMenu(1);
    act(() => buttons.find((b) => b.text === 'View photo')?.onPress?.());

    expect(mockLightbox.visible).toBe(true);
    expect(mockLightbox.images).toEqual(['/uploads/a.jpg', 'file:///b.jpg']);
    expect(mockLightbox.initialIndex).toBe(1);
    expect(mockLightbox.autoPlay).toBe(false);
  });

  it('reads a new photo from the phone and a saved one from the server', () => {
    const buttons = openMenu(0);
    act(() => buttons.find((b) => b.text === 'View photo')?.onPress?.());

    expect(mockLightbox.getImageSource?.('file:///b.jpg')).toEqual({
      uri: 'file:///b.jpg',
      headers: {},
    });
    expect(mockLightbox.getImageSource?.('/uploads/a.jpg')).toEqual({
      uri: 'https://server.example/uploads/a.jpg',
      headers: { Authorization: 'token' },
    });
  });

  it('keeps every action within the three buttons Android shows', () => {
    Platform.OS = 'android';
    expect(openMenu(1).map((b) => b.text)).toEqual([
      'View photo',
      'Set as main',
      'Remove',
    ]);
    // Without Cancel, a tap outside has to close the menu.
    expect(alertSpy.mock.calls[0][3]).toEqual({ cancelable: true });
  });

  it('keeps Cancel on iOS', () => {
    Platform.OS = 'ios';
    expect(openMenu(1).map((b) => b.text)).toEqual([
      'View photo',
      'Set as main',
      'Remove',
      'Cancel',
    ]);
  });
});
