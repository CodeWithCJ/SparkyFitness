import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CustomFoodSourceSettings } from '@/components/Admin/CustomFoodSourceSettings';
import {
  getCustomFoodSourceConfig,
  saveCustomFoodSourceConfig,
  deleteCustomFoodSourceConfig,
  testCustomFoodSource,
} from '@/api/Admin/customFoodSourceService';
import type {
  CustomFoodSourceConfigResponse,
  CustomFoodSourceTestResponse,
} from '@workspace/shared';

jest.mock('@/api/Admin/customFoodSourceService');

const mockedGet = jest.mocked(getCustomFoodSourceConfig);
const mockedSave = jest.mocked(saveCustomFoodSourceConfig);
const mockedDelete = jest.mocked(deleteCustomFoodSourceConfig);
const mockedTest = jest.mocked(testCustomFoodSource);

const maskedResponse: CustomFoodSourceConfigResponse = {
  configured: true,
  config: {
    name: 'My Russian Food DB',
    searchUrlTemplate: 'https://93.184.216.34/api/foods?q={{query}}',
    method: 'GET',
    headers: { Authorization: '********' },
    resultsPath: 'data.items',
    fieldMap: { name: 'title' },
    nutritionBasis: 'perServing',
    bodyTemplate: null,
  },
  updatedAt: '2026-12-16T12:00:00.000Z',
};

const previewResponse: CustomFoodSourceTestResponse = {
  query: 'apple',
  results: [
    {
      name: 'Apple',
      brand: null,
      is_custom: false,
      provider_external_id: '1',
      provider_type: 'custom',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 52,
        protein: 0.3,
        carbs: 14,
        fat: 0.2,
        is_default: true,
      },
    },
  ],
  rawItemCount: 2,
  mappedCount: 1,
  skippedCount: 1,
  warnings: ['Item 2 skipped: name is missing.'],
};

function renderComponent() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <CustomFoodSourceSettings />
    </QueryClientProvider>
  );
  // The section starts collapsed, like the other admin sections.
  fireEvent.click(screen.getByRole('button', { name: /Custom Food Source/ }));
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedGet.mockResolvedValue(maskedResponse);
  mockedSave.mockResolvedValue(maskedResponse);
  mockedDelete.mockResolvedValue({
    configured: false,
    config: null,
    updatedAt: null,
  });
  mockedTest.mockResolvedValue(previewResponse);
});

describe('CustomFoodSourceSettings', () => {
  it('keeps unsaved edits when the section is closed and reopened', async () => {
    renderComponent();
    const name = await screen.findByDisplayValue('My Russian Food DB');
    fireEvent.change(name, { target: { value: 'Draft name' } });

    const header = screen.getByRole('button', { name: /Custom Food Source/ });
    fireEvent.click(header);
    fireEvent.click(header);

    expect(screen.getByDisplayValue('Draft name')).toBeInTheDocument();
  });

  it('loads the saved configuration and expands the response mapping', async () => {
    renderComponent();
    expect(
      await screen.findByDisplayValue('My Russian Food DB')
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue('https://93.184.216.34/api/foods?q={{query}}')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Header name')).toHaveValue('Authorization');
    expect(screen.getByLabelText('Header value')).toHaveValue('********');

    fireEvent.click(screen.getByRole('button', { name: /Response mapping/ }));
    expect(await screen.findByLabelText('Name')).toHaveValue('title');
    expect(screen.getByLabelText('Results path')).toHaveValue('data.items');
  });

  it('saves edits and keeps masked header values for the server', async () => {
    renderComponent();
    const nameInput = await screen.findByDisplayValue('My Russian Food DB');
    fireEvent.change(nameInput, { target: { value: 'New Food DB' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));

    await waitFor(() => expect(mockedSave).toHaveBeenCalledTimes(1));
    expect(mockedSave.mock.calls[0]![0]).toEqual(
      expect.objectContaining({
        name: 'New Food DB',
        searchUrlTemplate: 'https://93.184.216.34/api/foods?q={{query}}',
        method: 'GET',
        nutritionBasis: 'perServing',
        headers: { Authorization: '********' },
        fieldMap: { name: 'title' },
      })
    );
  });

  it('blocks saving until a name and query placeholder URL are present', async () => {
    renderComponent();
    const nameInput = await screen.findByDisplayValue('My Russian Food DB');
    fireEvent.change(nameInput, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /^Save$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Test Search/ })).toBeDisabled();
  });

  it('tests the current form and shows the mapped preview and diagnostics', async () => {
    renderComponent();
    await screen.findByDisplayValue('My Russian Food DB');
    fireEvent.click(screen.getByRole('button', { name: /Test Search/ }));

    await waitFor(() => expect(mockedTest).toHaveBeenCalledTimes(1));
    expect(mockedTest.mock.calls[0]![0]).toEqual({
      sampleQuery: 'apple',
      config: expect.objectContaining({
        name: 'My Russian Food DB',
        searchUrlTemplate: 'https://93.184.216.34/api/foods?q={{query}}',
      }),
    });
    expect(await screen.findByText('Apple')).toBeInTheDocument();
    expect(
      screen.getByText('2 items returned, 1 mapped, 1 skipped.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Item 2 skipped: name is missing.')
    ).toBeInTheDocument();
  });

  it('asks for confirmation before removing the source', async () => {
    renderComponent();
    await screen.findByDisplayValue('My Russian Food DB');
    fireEvent.click(screen.getByRole('button', { name: /Remove source/ }));
    expect(mockedDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Confirm remove/ }));
    await waitFor(() => expect(mockedDelete).toHaveBeenCalledTimes(1));
  });
});
