import { Dimensions } from 'react-native';

export function mockWindowSize(width: number, fontScale: number) {
  return jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width, height: 800, scale: 3, fontScale });
}
