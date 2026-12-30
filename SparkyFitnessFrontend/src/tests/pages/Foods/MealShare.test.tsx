import {
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HttpApiError } from '@/api/api';
import * as mealSharesApi from '@/api/Foods/mealShares';
import OpenSharedMealDialog from '@/pages/Foods/OpenSharedMealDialog';
import ShareMealCopyDialog from '@/pages/Foods/ShareMealCopyDialog';
import SharedMealLink from '@/pages/Foods/SharedMealLink';
import { useSharedMealAcrossSignIn } from '@/hooks/Foods/useSharedMealAcrossSignIn';
import { useInviteAcrossSignIn } from '@/hooks/Challenges/useInviteAcrossSignIn';
import {
  rememberPendingInvite,
  takePendingInvite,
} from '@/pages/Challenges/challengeLinks';
import {
  PENDING_SHARE_MAX_AGE_MS,
  rememberPendingShare,
  sharedMealLink,
  takePendingShare,
} from '@/pages/Foods/mealShareLinks';

jest.mock('react-i18next', () =>
  jest.requireActual('@/tests/mocks/reactI18next')
);
jest.mock('@/api/Foods/mealShares');
jest.mock('@/hooks/use-toast', () => ({ toast: jest.fn() }));
const mockPrefs = { energyUnit: 'kcal' as 'kcal' | 'kJ' };
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    formatDate: (d: string) => d.slice(0, 10),
    energyUnit: mockPrefs.energyUnit,
    convertEnergy: (value: number, from: string, to: string) =>
      from === to ? value : value * 4.184,
    getEnergyUnitString: (unit: string) => unit,
  }),
}));

const api = jest.mocked(mealSharesApi);
const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const MEAL = { id: '11111111-1111-4111-8111-111111111111', name: 'Porridge' };

const wrapper = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

const preview = {
  name: 'Porridge',
  description: 'Warm',
  notes: null,
  serving_size: 1,
  serving_unit: 'serving',
  total_servings: 2,
  image: '/uploads/meals/m1/dish.jpg' as string | null,
  items: [
    {
      kind: 'food' as const,
      name: 'Oats',
      brand: 'Brand',
      quantity: 1,
      unit: 'cup',
      calories: 300,
    },
    {
      kind: 'meal' as const,
      name: 'Topping',
      brand: null,
      quantity: 1,
      unit: 'serving',
      calories: null,
    },
  ],
  foods_to_copy: 1,
  linked_meals: 1,
  expires_at: '2027-01-01T00:00:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
});

describe('share links', () => {
  it('puts the code in the fragment', () => {
    expect(sharedMealLink('https://fit.example', CODE)).toBe(
      `https://fit.example/foods/shared-meal#${CODE}`
    );
  });

  it('keeps a code across sign-in for a while only', () => {
    rememberPendingShare(`#${CODE}`, 1000);
    expect(takePendingShare(2000)).toBe(CODE);
    expect(takePendingShare(2000)).toBeNull();
    rememberPendingShare(`#${CODE}`, 1000);
    expect(takePendingShare(1000 + PENDING_SHARE_MAX_AGE_MS + 1)).toBeNull();
  });

  it('carries only the last link opened before signing in', () => {
    const INVITE = 'ZyXwVuTsRqPoNmLkJiHgFe';
    const at = (path: string) => {
      const Router = ({ children }: { children: ReactNode }) => (
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      );
      return Router;
    };
    // An invite kept first, then a meal link: the meal link wins.
    rememberPendingInvite(`#${INVITE}`);
    renderHook(() => useSharedMealAcrossSignIn(false, false), {
      wrapper: at(`/foods/shared-meal#${CODE}`),
    });
    expect(takePendingInvite()).toBeNull();
    expect(takePendingShare()).toBe(CODE);

    // A meal link kept first, then an invite: the invite wins.
    rememberPendingShare(`#${CODE}`);
    renderHook(() => useInviteAcrossSignIn(false, false), {
      wrapper: at(`/challenges/join#${INVITE}`),
    });
    expect(takePendingShare()).toBeNull();
    expect(takePendingInvite()).toBe(INVITE);
  });

  it('hands the code from the link to the Foods page', () => {
    const Foods = () => {
      const location = useLocation();
      return (
        <p>{(location.state as { sharedMealCode?: string }).sharedMealCode}</p>
      );
    };
    render(
      <MemoryRouter initialEntries={[`/foods/shared-meal#${CODE}`]}>
        <Routes>
          <Route path="/foods/shared-meal" element={<SharedMealLink />} />
          <Route path="/foods" element={<Foods />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText(CODE)).toBeInTheDocument();
  });
});

describe('ShareMealCopyDialog', () => {
  it('does not call a link inactive until its status is known', async () => {
    api.getMealShareStatus
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        active: true,
        expires_at: '2027-01-01T00:00:00.000Z',
        code: CODE,
        link_id: '0123456789abcdef',
      });
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ShareMealCopyDialog meal={MEAL} onOpenChange={jest.fn()} />
      </Wrapper>
    );
    expect(screen.getByTestId('meal-share-loading')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Make a link/ })).toBeDisabled();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.queryByText('No link is active.')).not.toBeInTheDocument();
    expect(
      await screen.findByDisplayValue(
        `${window.location.origin}/foods/shared-meal#${CODE}`
      )
    ).toBeInTheDocument();
  });

  it('makes a link and shows it', async () => {
    api.getMealShareStatus.mockResolvedValue({
      active: false,
      expires_at: null,
      code: null,
      link_id: null,
    });
    api.createMealShare.mockResolvedValue({
      code: CODE,
      expires_at: '2027-01-01T00:00:00.000Z',
      link_id: '0123456789abcdef',
    });
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ShareMealCopyDialog meal={MEAL} onOpenChange={jest.fn()} />
      </Wrapper>
    );
    expect(await screen.findByText('No link is active.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Make a link/ }));
    expect(
      await screen.findByDisplayValue(
        `${window.location.origin}/foods/shared-meal#${CODE}`
      )
    ).toBeInTheDocument();
    expect(api.createMealShare).toHaveBeenCalledWith(MEAL.id);
  });

  it('shows the live link again for copying', async () => {
    api.getMealShareStatus.mockResolvedValue({
      active: true,
      expires_at: '2027-01-01T00:00:00.000Z',
      code: CODE,
      link_id: '0123456789abcdef',
    });
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ShareMealCopyDialog meal={MEAL} onOpenChange={jest.fn()} />
      </Wrapper>
    );
    expect(
      await screen.findByDisplayValue(
        `${window.location.origin}/foods/shared-meal#${CODE}`
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Making a new link stops this one/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('meal-share-hidden')).not.toBeInTheDocument();
  });

  it('says when a live link cannot be shown again', async () => {
    api.getMealShareStatus.mockResolvedValue({
      active: true,
      expires_at: '2027-01-01T00:00:00.000Z',
      code: null,
      link_id: '0123456789abcdef',
    });
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ShareMealCopyDialog meal={MEAL} onOpenChange={jest.fn()} />
      </Wrapper>
    );
    expect(await screen.findByTestId('meal-share-hidden')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('stops a live link', async () => {
    api.getMealShareStatus.mockResolvedValue({
      active: true,
      expires_at: '2027-01-01T00:00:00.000Z',
      code: CODE,
      link_id: '0123456789abcdef',
    });
    api.revokeMealShare.mockResolvedValue(undefined);
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <ShareMealCopyDialog meal={MEAL} onOpenChange={jest.fn()} />
      </Wrapper>
    );
    fireEvent.click(await screen.findByRole('button', { name: /Stop/ }));
    await waitFor(() =>
      expect(api.revokeMealShare).toHaveBeenCalledWith(
        MEAL.id,
        '0123456789abcdef'
      )
    );
  });
});

describe('OpenSharedMealDialog', () => {
  it('does not load a photo from another host', async () => {
    api.previewMealShare.mockResolvedValue({
      ...preview,
      image: 'https://tracker.example.com/pixel.gif',
    });
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <OpenSharedMealDialog
          open
          onOpenChange={jest.fn()}
          initialCode={CODE}
          onAdded={jest.fn()}
        />
      </Wrapper>
    );
    expect(
      await screen.findByTestId('shared-meal-preview')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('shared-meal-image')).not.toBeInTheDocument();
  });

  it('shows the shared meal and adds a copy', async () => {
    api.previewMealShare.mockResolvedValue(preview);
    api.redeemMealShare.mockResolvedValue({
      meal_id: 'new-meal',
      name: 'Porridge',
      already_added: false,
    });
    const onAdded = jest.fn();
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <OpenSharedMealDialog
          open
          onOpenChange={jest.fn()}
          initialCode={CODE}
          onAdded={onAdded}
        />
      </Wrapper>
    );
    expect(await screen.findByTestId('shared-meal-preview')).toHaveTextContent(
      'Oats (Brand)'
    );
    expect(screen.getByText(/300 kcal/)).toBeInTheDocument();
    const image = screen.getByTestId('shared-meal-image');
    expect(image).toHaveAttribute('src', '/uploads/meals/m1/dish.jpg');
    expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
    fireEvent.click(screen.getByRole('button', { name: 'Add to my meals' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('new-meal'));
    expect(api.redeemMealShare).toHaveBeenCalledWith(CODE);
  });

  it('shows energy in the person’s own unit', async () => {
    mockPrefs.energyUnit = 'kJ';
    try {
      api.previewMealShare.mockResolvedValue(preview);
      const Wrapper = wrapper();
      render(
        <Wrapper>
          <OpenSharedMealDialog
            open
            onOpenChange={jest.fn()}
            initialCode={CODE}
            onAdded={jest.fn()}
          />
        </Wrapper>
      );
      await screen.findByTestId('shared-meal-preview');
      expect(screen.getByText(/1255 kJ/)).toBeInTheDocument();
    } finally {
      mockPrefs.energyUnit = 'kcal';
    }
  });

  it('reads the code out of a pasted link and explains a dead one', async () => {
    api.previewMealShare.mockRejectedValue(
      new HttpApiError('gone', 404, 'MEAL_SHARE_INVALID')
    );
    const Wrapper = wrapper();
    render(
      <Wrapper>
        <OpenSharedMealDialog
          open
          onOpenChange={jest.fn()}
          onAdded={jest.fn()}
        />
      </Wrapper>
    );
    fireEvent.change(screen.getByLabelText('Link or code'), {
      target: { value: `https://fit.example/foods/shared-meal#${CODE}` },
    });
    expect(
      await screen.findByText(
        'This link is not valid any more. Ask for a new one.'
      )
    ).toBeInTheDocument();
    expect(api.previewMealShare).toHaveBeenCalledWith(CODE);
    expect(
      screen.getByRole('button', { name: 'Add to my meals' })
    ).toBeDisabled();
  });
});
