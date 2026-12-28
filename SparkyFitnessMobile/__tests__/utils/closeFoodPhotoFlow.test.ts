import { closeFoodPhotoFlow } from '../../src/utils/closeFoodPhotoFlow';

const nav = (names: string[]) => ({
  pop: jest.fn(),
  popToTop: jest.fn(),
  getState: () => ({ routes: names.map((name) => ({ name })) }),
});

describe('closeFoodPhotoFlow', () => {
  it('goes back to the chat when the flow was opened from it', () => {
    const root = nav(['Tabs', 'Chat', 'FoodPhotoFlow']);
    closeFoodPhotoFlow(root);
    expect(root.pop).toHaveBeenCalledTimes(1);
    expect(root.popToTop).not.toHaveBeenCalled();
  });

  it('returns to the tabs from anywhere else', () => {
    const root = nav(['Tabs', 'FoodSearch', 'FoodPhotoFlow']);
    closeFoodPhotoFlow(root);
    expect(root.popToTop).toHaveBeenCalledTimes(1);
    expect(root.pop).not.toHaveBeenCalled();
  });

  it('falls back to popToTop without a state and ignores no navigator', () => {
    const root = { pop: jest.fn(), popToTop: jest.fn() };
    closeFoodPhotoFlow(root);
    expect(root.popToTop).toHaveBeenCalledTimes(1);
    expect(() => closeFoodPhotoFlow(undefined)).not.toThrow();
  });
});
