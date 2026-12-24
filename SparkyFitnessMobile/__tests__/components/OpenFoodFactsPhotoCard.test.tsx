import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import OpenFoodFactsPhotoCard from '../../src/components/OpenFoodFactsPhotoCard';
import {
  findOpenFoodFactsPhoto,
  updateFood,
} from '../../src/services/api/foodsApi';
import {
  createQueryWrapper,
  createTestQueryClient,
} from '../hooks/queryTestUtils';

jest.mock('../../src/services/api/foodsApi', () => ({
  findOpenFoodFactsPhoto: jest.fn(),
  updateFood: jest.fn(),
}));

jest.mock('../../src/components/SafeImage', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: ({ source }: { source: { uri: string } | null }) => (
      <Text testID="off-photo-image">{source?.uri}</Text>
    ),
  };
});

jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));

const mockFind = findOpenFoodFactsPhoto as jest.MockedFunction<
  typeof findOpenFoodFactsPhoto
>;
const mockUpdate = updateFood as jest.MockedFunction<typeof updateFood>;

const PICTURE = 'https://images.openfoodfacts.org/images/products/1/front.jpg';

const renderCard = (onPhotoAdded = jest.fn()) =>
  render(
    <OpenFoodFactsPhotoCard foodId="food-1" onPhotoAdded={onPhotoAdded} />,
    {
      wrapper: createQueryWrapper(createTestQueryClient()),
    }
  );

describe('OpenFoodFactsPhotoCard (#3287)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers the picture found and saves it only when accepted', async () => {
    mockFind.mockResolvedValue({ status: 'found', image_url: PICTURE });
    mockUpdate.mockResolvedValue({
      images: ['/uploads/foods/food-1/a.jpg'],
    } as never);
    const onPhotoAdded = jest.fn();
    const screen = renderCard(onPhotoAdded);

    fireEvent.press(screen.getByTestId('off-photo-find'));
    const use = await screen.findByTestId('off-photo-use');
    expect(mockFind).toHaveBeenCalledWith('food-1');
    expect(mockUpdate).not.toHaveBeenCalled();

    fireEvent.press(use);
    await waitFor(() =>
      expect(onPhotoAdded).toHaveBeenCalledWith(['/uploads/foods/food-1/a.jpg'])
    );
    expect(mockUpdate).toHaveBeenCalledWith('food-1', { images: [PICTURE] });
  });

  it('does not save when the food gained a photo since the offer', async () => {
    mockFind.mockResolvedValueOnce({ status: 'found', image_url: PICTURE });
    mockFind.mockResolvedValueOnce({ status: 'has_photo', image_url: null });
    const onPhotoAdded = jest.fn();
    const screen = renderCard(onPhotoAdded);

    fireEvent.press(screen.getByTestId('off-photo-find'));
    fireEvent.press(await screen.findByTestId('off-photo-use'));

    await waitFor(() => expect(mockFind).toHaveBeenCalledTimes(2));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(onPhotoAdded).not.toHaveBeenCalled();
  });

  it('shows a different picture instead of saving one the user has not seen', async () => {
    const OTHER =
      'https://images.openfoodfacts.org/images/products/1/other.jpg';
    mockFind.mockResolvedValueOnce({ status: 'found', image_url: PICTURE });
    mockFind.mockResolvedValueOnce({ status: 'found', image_url: OTHER });
    mockFind.mockResolvedValueOnce({ status: 'found', image_url: OTHER });
    mockUpdate.mockResolvedValue({
      images: ['/uploads/foods/food-1/b.jpg'],
    } as never);
    const onPhotoAdded = jest.fn();
    const screen = renderCard(onPhotoAdded);

    fireEvent.press(screen.getByTestId('off-photo-find'));
    fireEvent.press(await screen.findByTestId('off-photo-use'));

    await waitFor(() => expect(mockFind).toHaveBeenCalledTimes(2));
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(onPhotoAdded).not.toHaveBeenCalled();

    // The preview now shows OTHER; accepting it saves OTHER, not the old one.
    await waitFor(() =>
      expect(screen.getByTestId('off-photo-image').props.children).toBe(OTHER)
    );
    fireEvent.press(await screen.findByTestId('off-photo-use'));
    await waitFor(() => expect(onPhotoAdded).toHaveBeenCalled());
    expect(mockUpdate).toHaveBeenCalledWith('food-1', { images: [OTHER] });
  });

  it('says so when Open Food Facts has no picture', async () => {
    mockFind.mockResolvedValue({ status: 'not_found', image_url: null });
    const screen = renderCard();

    fireEvent.press(screen.getByTestId('off-photo-find'));
    expect(
      await screen.findByText('Open Food Facts has no photo of this product.')
    ).toBeTruthy();
    expect(screen.queryByTestId('off-photo-use')).toBeNull();
  });
});
