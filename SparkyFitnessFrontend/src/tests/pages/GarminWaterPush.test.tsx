import { fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { renderWithClient } from '@/tests/test-utils';
import { GarminWaterPush } from '@/pages/Settings/GarminWaterPush';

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
jest.mock('@/hooks/Settings/useGarminWaterPush', () => ({
  useGarminWaterPush: () => mockStatus(),
  useSetGarminWaterPushMutation: () => ({ mutate: mockSet, isPending: false }),
  useRunGarminWaterPushMutation: () => ({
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
  const { container } = renderWithClient(<GarminWaterPush providerId="p1" />);
  expect(container).toBeEmptyDOMElement();
});

it('shows nothing while acting on behalf of someone', () => {
  mockActingOnBehalf = true;
  mockStatus.mockReturnValue({
    data: { pushWater: true, pushedDays: 0, pushedSince: null },
  });
  const { container } = renderWithClient(<GarminWaterPush providerId="p1" />);
  expect(container).toBeEmptyDOMElement();
});

it('turns sending on', () => {
  mockStatus.mockReturnValue({
    data: { pushWater: false, pushedDays: 0, pushedSince: null },
  });
  renderWithClient(<GarminWaterPush providerId="p1" />);
  fireEvent.click(screen.getByRole('switch'));
  expect(mockSet).toHaveBeenCalledWith(true);
  expect(screen.queryByText('Send water now')).not.toBeInTheDocument();
});

it('offers Send water now once it is on', () => {
  mockStatus.mockReturnValue({
    data: { pushWater: true, pushedDays: 3, pushedSince: '2026-12-01' },
  });
  renderWithClient(<GarminWaterPush providerId="p1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Send water now' }));
  expect(mockRun).toHaveBeenCalled();
});
