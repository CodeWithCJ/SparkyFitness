import { describe, it, expect, vi, beforeEach } from 'vitest';
import { z } from 'zod';
import { providerFetchJson } from '../integrations/foodProviders/httpClient.js';
import * as logging from '../config/logging.js';
import { PROVIDER_JSON_MAX_RESPONSE_BYTES } from '../utils/responseBodyLimit.js';

const mockSchema = z.object({
  id: z.number(),
  name: z.string(),
});

describe('foodProvider httpClient (providerFetchJson)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses successful 200 responses matching schema', async () => {
    const mockResponse = new Response(
      JSON.stringify({ id: 123, name: 'Apple' }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    const result = await providerFetchJson('https://api.example.com/item', {
      providerType: 'cooktool' as any,
      schema: mockSchema,
    });

    expect(result).toEqual({ id: 123, name: 'Apple' });
  });

  it('maps 401 and 403 to status 400 with API key rejected message', async () => {
    const mock401 = new Response('Unauthorized', { status: 401 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mock401);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'cooktool rejected the API key',
      status: 400,
    });

    const mock403 = new Response('Forbidden', { status: 403 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mock403);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'nutrientgraph' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'nutrientgraph rejected the API key',
      status: 400,
    });
  });

  it('maps 429 with Retry-After header', async () => {
    const mock429 = new Response('Rate limited', {
      status: 429,
      headers: { 'Retry-After': '30' },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mock429);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'cooktool rate limit exceeded (retry after 30s)',
      status: 429,
      retryAfter: 30,
    });
  });

  it('maps 5xx and network errors to status 502', async () => {
    const mock500 = new Response('Internal Server Error', { status: 500 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mock500);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      status: 502,
    });

    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      new Error('Connection reset')
    );

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      status: 502,
    });
  });

  it('decodes a UTF-8 BOM from a streamed success response', async () => {
    const payload = new TextEncoder().encode(
      JSON.stringify({ id: 7, name: 'Bom Food' })
    );
    const withBom = new Uint8Array(payload.byteLength + 3);
    withBom.set([0xef, 0xbb, 0xbf]);
    withBom.set(payload, 3);
    const mockResponse = new Response(withBom, { status: 200 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).resolves.toEqual({ id: 7, name: 'Bom Food' });
  });

  it('decodes a UTF-8 BOM from a response without a body stream', async () => {
    const mockResponse = {
      ok: true,
      status: 200,
      body: null,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      text: async () => '\uFEFF{"id":8,"name":"Bom Text"}',
    } as unknown as Response;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).resolves.toEqual({ id: 8, name: 'Bom Text' });
  });

  it('rejects a success response with a declared length over the limit', async () => {
    const mockResponse = new Response(JSON.stringify({ id: 1, name: 'Test' }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(PROVIDER_JSON_MAX_RESPONSE_BYTES + 1),
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'cooktool response is too large.',
      status: 502,
    });
  });

  it('counts streamed success response bytes and rejects past the limit', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    chunk.fill(32);
    const mockResponse = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let index = 0; index < 6; index += 1) {
            controller.enqueue(chunk);
          }
          controller.close();
        },
      }),
      { status: 200 }
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'cooktool response is too large.',
      status: 502,
    });
  });

  it('caps oversized error response bodies and still maps the error status', async () => {
    const mockResponse = new Response('Internal Server Error', {
      status: 500,
      headers: {
        'Content-Length': String(PROVIDER_JSON_MAX_RESPONSE_BYTES + 1),
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({ status: 502 });
  });

  it('maps schema validation failures to status 502', async () => {
    const mockInvalidShape = new Response(JSON.stringify({ wrong: 'shape' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockInvalidShape);

    await expect(
      providerFetchJson('https://api.example.com/item', {
        providerType: 'cooktool' as any,
        schema: mockSchema,
      })
    ).rejects.toMatchObject({
      message: 'Unexpected response shape from cooktool',
      status: 502,
    });
  });

  it('never logs headers or secret API keys', async () => {
    const logSpy = vi.spyOn(logging, 'log');
    const secretKey = 'ctk_super_secret_key_12345';

    const mockResponse = new Response(JSON.stringify({ id: 1, name: 'Test' }), {
      status: 200,
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(mockResponse);

    await providerFetchJson(
      'https://api.example.com/v1/ingredients?key=' + secretKey,
      {
        providerType: 'cooktool' as any,
        headers: { 'x-api-key': secretKey },
        schema: mockSchema,
      }
    );

    for (const call of logSpy.mock.calls) {
      for (const arg of call) {
        expect(JSON.stringify(arg)).not.toContain(secretKey);
      }
    }
  });
});
