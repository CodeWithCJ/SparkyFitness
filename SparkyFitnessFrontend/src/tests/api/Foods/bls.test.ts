import { apiCall } from '@/api/api';
import {
  fetchBlsStatus,
  triggerBlsBulkImport,
  deleteBlsCatalog,
  setBlsCatalogVisibility,
} from '@/api/Foods/bls';

jest.mock('@/api/api', () => ({
  apiCall: jest.fn(),
}));

beforeEach(() => jest.resetAllMocks());

describe('fetchBlsStatus', () => {
  it('reads the catalog status through the admin status route', async () => {
    jest.mocked(apiCall).mockResolvedValue({
      import: {
        userId: 'admin-1',
        isRunning: false,
        status: 'idle',
        progress: 0,
        total: 0,
        processed: 0,
        imported: 0,
        updated: 0,
      },
      catalog: null,
    });

    const result = await fetchBlsStatus();

    expect(apiCall).toHaveBeenCalledWith('/foods/bls/status', {
      method: 'GET',
    });
    expect(result.catalog).toBeNull();
  });
});

describe('triggerBlsBulkImport', () => {
  it('posts a JSON body with the schema default language when no file is given', async () => {
    jest.mocked(apiCall).mockResolvedValue({ isRunning: true });

    await triggerBlsBulkImport({});

    expect(apiCall).toHaveBeenCalledWith('/foods/bls/bulk-import', {
      method: 'POST',
      body: { language: 'de' },
    });
  });

  it('sends the url field when provided', async () => {
    jest.mocked(apiCall).mockResolvedValue({ isRunning: true });

    await triggerBlsBulkImport({
      url: 'https://example.com/bls.zip',
    });

    expect(apiCall).toHaveBeenCalledWith('/foods/bls/bulk-import', {
      method: 'POST',
      body: {
        language: 'de',
        url: 'https://example.com/bls.zip',
      },
    });
  });

  it('appends ?wait=true when wait is set', async () => {
    jest.mocked(apiCall).mockResolvedValue({ isRunning: false });

    await triggerBlsBulkImport({ wait: true });

    expect(apiCall).toHaveBeenCalledWith('/foods/bls/bulk-import?wait=true', {
      method: 'POST',
      body: { language: 'de' },
    });
  });

  it('uploads the zip as multipart FormData when a file is given', async () => {
    let capturedUrl: string | undefined;
    let capturedOptions:
      { body?: unknown; isFormData?: boolean; method?: string } | undefined;
    jest.mocked(apiCall).mockImplementation(async (endpoint, options) => {
      capturedUrl = endpoint;
      capturedOptions = options;
      return { isRunning: true };
    });
    const file = new File(['zip-bytes'], 'bls.zip', {
      type: 'application/zip',
    });

    await triggerBlsBulkImport({ file });

    expect(capturedUrl).toBe('/foods/bls/bulk-import');
    expect(capturedOptions?.method).toBe('POST');
    expect(capturedOptions?.isFormData).toBe(true);
    const body = capturedOptions?.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('file')).toBe(file);
    expect(body.get('url')).toBeNull();
  });

  it('includes the url field in the FormData when both file and url are given', async () => {
    let capturedOptions: { body?: unknown } | undefined;
    jest.mocked(apiCall).mockImplementation(async (_endpoint, options) => {
      capturedOptions = options;
      return { isRunning: true };
    });
    const file = new File(['zip-bytes'], 'bls.zip', {
      type: 'application/zip',
    });

    await triggerBlsBulkImport({ file, url: 'https://example.com/bls.zip' });

    const body = capturedOptions?.body as FormData;
    expect(body.get('file')).toBe(file);
    expect(body.get('url')).toBe('https://example.com/bls.zip');
  });
});

describe('deleteBlsCatalog', () => {
  it('deletes the catalog source and keeps the server fields', async () => {
    jest.mocked(apiCall).mockResolvedValue({
      message: 'Deleted the BLS catalog (42 foods).',
      deletedCount: 42,
    });

    const result = await deleteBlsCatalog();

    expect(apiCall).toHaveBeenCalledWith('/foods/bls', {
      method: 'DELETE',
    });
    expect(result.deletedCount).toBe(42);
  });
});

describe('setBlsCatalogVisibility', () => {
  it.each([true, false])(
    'puts { active: %s } to the visibility route and keeps the server fields',
    async (active) => {
      jest.mocked(apiCall).mockResolvedValue({ message: 'ok', active });

      const result = await setBlsCatalogVisibility(active);

      expect(apiCall).toHaveBeenCalledWith('/foods/bls/visibility', {
        method: 'PUT',
        body: { active },
      });
      expect(result.active).toBe(active);
    }
  );
});
