/** Feature choices for meal screen tests that do not load account settings. */
export const mockRecipeBook = {
  enabled: true,
  setFeatureOn: jest.fn(),
};

beforeEach(() => {
  mockRecipeBook.enabled = true;
  mockRecipeBook.setFeatureOn.mockClear();
});

jest.mock('../../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key !== 'recipeBook' || mockRecipeBook.enabled,
  }),
}));

jest.mock('../../../src/hooks/useFeatureChoices', () => ({
  useSetMobileFeatureChoice: () => ({
    state: 'ready',
    setFeatureOn: mockRecipeBook.setFeatureOn,
  }),
}));
