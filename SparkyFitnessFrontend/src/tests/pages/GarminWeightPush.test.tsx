import { fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import { GarminWeightPush } from '@/pages/Settings/GarminWeightPush';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

let mockActingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({ isActingOnBehalf: mockActingOnBehalf }),
}));

const mockStatus = jest.fn();
const mockSet = jest.fn();
const mockRun = jest.fn();
jest.mock('@/hooks/Settings/useGarminWeightPush', () => ({
  useGarminWeightPush: () => mockStatus(),
  useSetGarminWeightPushMutation: () => ({ mutate: mockSet, isPending: false }),
  useRunGarminWeightPushMutation: () => ({
    mutate: mockRun,
    isPending: false,
    data: undefined,
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockActingOnBehalf = false;
});

it('shows nothing until the setting has loaded', () => {
  mockStatus.mockReturnValue({ data: undefined });
  const { container } = renderWithClient(<GarminWeightPush providerId="p1" />);
  expect(container).toBeEmptyDOMElement();
});

it('shows nothing while acting on behalf of someone', () => {
  mockActingOnBehalf = true;
  mockStatus.mockReturnValue({
    data: { pushWeight: true, pushedDays: 0, pushedSince: null },
  });
  const { container } = renderWithClient(<GarminWeightPush providerId="p1" />);
  expect(container).toBeEmptyDOMElement();
});

it('turns sending on', () => {
  mockStatus.mockReturnValue({
    data: { pushWeight: false, pushedDays: 0, pushedSince: null },
  });
  renderWithClient(<GarminWeightPush providerId="p1" />);
  fireEvent.click(screen.getByRole('switch'));
  expect(mockSet).toHaveBeenCalledWith(true);
  expect(screen.queryByText('Send now')).not.toBeInTheDocument();
});

it('offers Send now once it is on', () => {
  mockStatus.mockReturnValue({
    data: { pushWeight: true, pushedDays: 3, pushedSince: '2026-12-01' },
  });
  renderWithClient(<GarminWeightPush providerId="p1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
  expect(mockRun).toHaveBeenCalled();
});
