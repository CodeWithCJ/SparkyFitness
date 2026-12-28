import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/imageDownloader.js', () => ({
  downloadImage: vi.fn(),
  MAX_IMAGE_BYTES: 10 * 1024 * 1024,
}));

const m = vi.hoisted(() => ({ openProviderImage: vi.fn() }));
vi.mock('../services/foodProviderImageService.js', () => ({
  openProviderImage: m.openProviderImage,
}));
vi.mock('../db/poolManager.js', () => ({
  signedInUserIdOr: (fallback: string) => `signed-in-for-${fallback}`,
}));

// savedCopiesPresent reads the uploads root when the module loads.
const TMP_UPLOADS = path.join(
  os.tmpdir(),
  `sparky-localizer-test-${process.pid}`
);
const priorUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;
process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = TMP_UPLOADS;

const { downloadImage } = await import('../utils/imageDownloader.js');
const {
  localizeImages,
  toImageArray,
  isRemoteImage,
  resolveImageInput,
  savedCopiesPresent,
} = await import('../utils/imageLocalizer.js');

if (priorUploadsDir === undefined) {
  delete process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;
} else {
  process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = priorUploadsDir;
}

afterAll(async () => {
  await fsp.rm(TMP_UPLOADS, { recursive: true, force: true });
});

const mockDownloadImage = vi.mocked(downloadImage);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('toImageArray', () => {
  it('keeps only non-empty strings', () => {
    expect(toImageArray(['a', '', 'b', null, 3, undefined])).toEqual([
      'a',
      'b',
    ]);
  });

  it('returns an empty array for non-array input', () => {
    expect(toImageArray(null)).toEqual([]);
    expect(toImageArray('a')).toEqual([]);
  });
});

describe('isRemoteImage', () => {
  it('recognizes http(s) URLs only', () => {
    expect(isRemoteImage('https://cdn.example.com/a.png')).toBe(true);
    expect(isRemoteImage('http://cdn.example.com/a.png')).toBe(true);
    expect(isRemoteImage('/uploads/foods/1/a.png')).toBe(false);
  });
});

describe('resolveImageInput', () => {
  it('prefers an explicit images array', () => {
    expect(
      resolveImageInput({
        images: ['/uploads/foods/1/a.png'],
        image_url: 'https://cdn.example.com/b.png',
      })
    ).toEqual(['/uploads/foods/1/a.png']);
  });

  it('archives the full-size image_source_url over the thumbnail', () => {
    // Mealie hotlinks min-original.webp for search results but only
    // original.webp is guaranteed to exist, so that is what we store.
    expect(
      resolveImageInput({
        image_url:
          'https://mealie.test/api/media/recipes/r1/images/min-original.webp',
        image_source_url:
          'https://mealie.test/api/media/recipes/r1/images/original.webp',
      })
    ).toEqual([
      'https://mealie.test/api/media/recipes/r1/images/original.webp',
    ]);
  });

  it("falls back to a provider's single image_url", () => {
    expect(
      resolveImageInput({ image_url: 'https://cdn.example.com/b.png' })
    ).toEqual(['https://cdn.example.com/b.png']);
  });

  it('returns an empty array when neither is present', () => {
    expect(resolveImageInput({})).toEqual([]);
  });
});

describe('localizeImages', () => {
  it('returns null when nothing is remote, so no write is issued', async () => {
    const result = await localizeImages(
      ['/uploads/foods/1/a.png'],
      'food-1',
      'foods'
    );

    expect(result).toBeNull();
    expect(mockDownloadImage).not.toHaveBeenCalled();
  });

  it('replaces remote URLs with downloaded local paths', async () => {
    mockDownloadImage.mockResolvedValue('/uploads/foods/food-1/b.png');

    const result = await localizeImages(
      ['/uploads/foods/food-1/a.png', 'https://cdn.example.com/b.png'],
      'food-1',
      'foods'
    );

    expect(result).toEqual([
      '/uploads/foods/food-1/a.png',
      '/uploads/foods/food-1/b.png',
    ]);
    expect(mockDownloadImage).toHaveBeenCalledWith(
      'https://cdn.example.com/b.png',
      'food-1',
      'foods',
      expect.objectContaining({
        deadlineAt: expect.any(Number),
        maxBytes: 10 * 1024 * 1024,
        onBytes: expect.any(Function),
      })
    );
  });

  it('applies a default deadline and byte budget when no options are passed', async () => {
    const seen: number[] = [];
    mockDownloadImage.mockImplementation(
      async (
        _url: string,
        _entityId: string,
        _domain?: string,
        options?: { maxBytes?: number; onBytes?: (bytes: number) => void }
      ) => {
        seen.push(options?.maxBytes ?? 0);
        options?.onBytes?.(10 * 1024 * 1024);
        return '/uploads/foods/food-1/x.png';
      }
    );

    const result = await localizeImages(
      Array.from(
        { length: 6 },
        (_, index) => `https://cdn.example.com/${index}.png`
      ),
      'food-1',
      'foods'
    );

    expect(result).toHaveLength(6);
    expect(seen).toEqual([
      10 * 1024 * 1024,
      10 * 1024 * 1024,
      10 * 1024 * 1024,
      10 * 1024 * 1024,
      10 * 1024 * 1024,
    ]);
  });

  it('keeps the remote URL when the download is rejected', async () => {
    // The downloader rejects disallowed content types, oversized files, and
    // private hosts; an import must still succeed in those cases.
    mockDownloadImage.mockRejectedValue(new Error('disallowed content-type'));

    const result = await localizeImages(
      ['https://cdn.example.com/b.png'],
      'food-1',
      'foods'
    );

    expect(result).toBeNull();
  });

  it('localizes only the images that succeeded', async () => {
    mockDownloadImage
      .mockRejectedValueOnce(new Error('too large'))
      .mockResolvedValueOnce('/uploads/foods/food-1/ok.png');

    const result = await localizeImages(
      ['https://cdn.example.com/bad.png', 'https://cdn.example.com/ok.png'],
      'food-1',
      'foods'
    );

    expect(result).toEqual([
      'https://cdn.example.com/bad.png',
      '/uploads/foods/food-1/ok.png',
    ]);
  });

  it('reserves each concurrent download from the shared byte budget', async () => {
    const budget = { remainingBytes: 15 * 1024 * 1024 };
    const seen: number[] = [];
    const resolvers: Array<() => void> = [];
    mockDownloadImage.mockImplementation(
      (
        _url: string,
        _entityId: string,
        _domain?: string,
        options?: { maxBytes?: number; onBytes?: (bytes: number) => void }
      ) => {
        seen.push(options?.maxBytes ?? 0);
        return new Promise<string>((resolve) => {
          resolvers.push(() => {
            options?.onBytes?.(1024 * 1024);
            resolve('/uploads/foods/food-1/x.png');
          });
        });
      }
    );

    const pending = localizeImages(
      ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'],
      'food-1',
      'foods',
      { budget }
    );
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    resolvers.forEach((resolve) => resolve());
    await pending;

    expect(seen).toEqual([10 * 1024 * 1024, 5 * 1024 * 1024]);
    expect(budget.remainingBytes).toBe(13 * 1024 * 1024);
  });

  it('refunds a reservation when a download fails before streaming bytes', async () => {
    const budget = { remainingBytes: 5 * 1024 * 1024 };
    mockDownloadImage.mockRejectedValue(new Error('too large'));

    await localizeImages(
      ['https://cdn.example.com/bad.png'],
      'food-1',
      'foods',
      { budget }
    );

    expect(budget.remainingBytes).toBe(5 * 1024 * 1024);
  });

  it('waits for an in-flight reservation to refund instead of skipping', async () => {
    const budget = { remainingBytes: 5 * 1024 * 1024 };
    let rejectFirst: ((error: Error) => void) | undefined;
    let calls = 0;
    mockDownloadImage.mockImplementation(
      (
        _url: string,
        _entityId: string,
        _domain?: string,
        options?: { onBytes?: (bytes: number) => void }
      ) => {
        calls += 1;
        if (calls === 1) {
          return new Promise<string>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        options?.onBytes?.(1024 * 1024);
        return Promise.resolve('/uploads/foods/food-1/second.png');
      }
    );

    const pending = localizeImages(
      [
        'https://cdn.example.com/first.png',
        'https://cdn.example.com/second.png',
      ],
      'food-1',
      'foods',
      { budget }
    );
    await vi.waitFor(() => expect(rejectFirst).toBeDefined());
    rejectFirst!(new Error('too large'));
    const result = await pending;

    expect(calls).toBe(2);
    expect(result).toEqual([
      'https://cdn.example.com/first.png',
      '/uploads/foods/food-1/second.png',
    ]);
    expect(budget.remainingBytes).toBe(4 * 1024 * 1024);
  });

  it('charges bytes already streamed when a download fails', async () => {
    const budget = { remainingBytes: 5 * 1024 * 1024 };
    mockDownloadImage.mockImplementation(
      async (
        _url: string,
        _entityId: string,
        _domain?: string,
        options?: { onBytes?: (bytes: number) => void }
      ) => {
        options?.onBytes?.(1024 * 1024);
        throw new Error('stream failed');
      }
    );

    await localizeImages(
      ['https://cdn.example.com/bad.png'],
      'food-1',
      'foods',
      { budget }
    );

    expect(budget.remainingBytes).toBe(4 * 1024 * 1024);
  });
});

describe('localizeImages - provider pictures', () => {
  const PROVIDER = '11111111-1111-4111-8111-111111111111';
  // The signature is checked inside openProviderImage (mocked here).
  const SIG = 'A'.repeat(43);
  const proxy = `/api/v2/food-provider-images/${PROVIDER}?src=${encodeURIComponent('/media/a.webp')}&sig=${SIG}`;

  it('downloads a provider picture through the provider fetch path as the signed-in person', async () => {
    const response = new Response('x');
    m.openProviderImage.mockResolvedValue({
      response,
      contentType: 'image/webp',
      contentLength: 1,
      sourceUrl: 'https://mealie.lan/media/a.webp',
    });
    mockDownloadImage.mockImplementation(async (_image, _id, _domain, opts) => {
      const signal = new AbortController().signal;
      const opened = await opts?.openResponse?.(signal, Date.now() + 1000);
      expect(opened).toBe(response);
      expect(opts?.nameUrl?.()).toBe('https://mealie.lan/media/a.webp');
      return '/uploads/foods/food-1/a_12345678.webp';
    });

    const result = await localizeImages([proxy], 'food-1', 'foods', {
      userId: 'owner',
    });

    expect(result).toEqual(['/uploads/foods/food-1/a_12345678.webp']);
    expect(m.openProviderImage).toHaveBeenCalledWith(
      'signed-in-for-owner',
      PROVIDER,
      '/media/a.webp',
      SIG,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it('keeps the route path when the download fails', async () => {
    mockDownloadImage.mockRejectedValue(new Error('provider_not_found'));
    const result = await localizeImages([proxy], 'food-1', 'foods', {
      userId: 'owner',
    });
    expect(result).toBeNull();
  });

  it('leaves a provider picture alone without a user', async () => {
    const result = await localizeImages([proxy], 'food-1', 'foods');
    expect(result).toBeNull();
    expect(mockDownloadImage).not.toHaveBeenCalled();
  });

  it('counts provider pictures in the remote download cap', async () => {
    mockDownloadImage.mockResolvedValue('/uploads/foods/food-1/x.webp');
    const many = Array.from(
      { length: 12 },
      (_v, i) =>
        `/api/v2/food-provider-images/${PROVIDER}?src=${encodeURIComponent(`/m/${i}.webp`)}&sig=${SIG}`
    );
    await localizeImages(many, 'food-1', 'foods', { userId: 'owner' });
    expect(mockDownloadImage).toHaveBeenCalledTimes(10);
  });
});

describe('isDownloadableImage', () => {
  it('accepts remote URLs and provider route paths only', async () => {
    const { isDownloadableImage } = await import('../utils/imageLocalizer.js');
    expect(isDownloadableImage('https://cdn.example.com/a.png')).toBe(true);
    expect(
      isDownloadableImage(
        `/api/v2/food-provider-images/11111111-1111-4111-8111-111111111111?src=%2Fa.png&sig=${'A'.repeat(43)}`
      )
    ).toBe(true);
    // Without the server's signature it is not a provider route path.
    expect(
      isDownloadableImage(
        '/api/v2/food-provider-images/11111111-1111-4111-8111-111111111111?src=%2Fa.png'
      )
    ).toBe(false);
    expect(isDownloadableImage('/uploads/foods/1/a.png')).toBe(false);
  });
});

describe('savedCopiesPresent', () => {
  const ROUTE = `/api/v2/food-provider-images/p?src=%2Fa.png&sig=${'A'.repeat(43)}`;

  it('is true when every newly saved copy is on disk', async () => {
    await fsp.mkdir(path.join(TMP_UPLOADS, 'foods', 'f1'), { recursive: true });
    await fsp.writeFile(path.join(TMP_UPLOADS, 'foods', 'f1', 'a.png'), 'img');

    await expect(
      savedCopiesPresent(
        [ROUTE, '/uploads/foods/f1/kept.png', 'https://cdn.example.com/b.png'],
        [
          '/uploads/foods/f1/a.png',
          // Already held before the download: not this save's copy.
          '/uploads/foods/f1/kept.png',
          // A download that failed keeps the remote address.
          'https://cdn.example.com/b.png',
        ]
      )
    ).resolves.toBe(true);
  });

  it('is false once a saved copy was removed', async () => {
    await expect(
      savedCopiesPresent([ROUTE], ['/uploads/foods/f1/gone.png'])
    ).resolves.toBe(false);
  });

  it('is false for a path that leaves the uploads folder', async () => {
    await expect(
      savedCopiesPresent([ROUTE], ['/uploads/../../etc/passwd'])
    ).resolves.toBe(false);
  });
});
