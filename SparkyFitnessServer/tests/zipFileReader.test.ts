import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Readable } from 'node:stream';
import { openZipFile } from '../utils/zipFileReader.js';

interface MockFile {
  name: string;
  content: string;
  compress?: boolean;
  /** Overrides the compression method written into the headers. */
  method?: number;
  /** Overrides the uncompressed size written into the headers. */
  uncompressedSizeOverride?: number;
  /** Overrides the CRC-32 written into the headers. */
  crc32Override?: number;
  /** Flips bytes of the stored body after the headers are written. */
  corruptBody?: boolean;
}

function createMockZip(files: MockFile[]): Buffer {
  const localHeaders: Buffer[] = [];
  const centralHeaders: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8');
    const rawContent = Buffer.from(file.content, 'utf8');
    const compress = file.compress ?? true;
    const method = file.method ?? (compress ? 8 : 0);
    const body = Buffer.from(
      compress ? zlib.deflateRawSync(rawContent) : rawContent
    );
    if (file.corruptBody) {
      for (let i = 0; i < Math.min(body.length, 8); i++) body[i] ^= 0xff;
    }
    const crc32 = file.crc32Override ?? zlib.crc32(rawContent);
    const uncompressedSize = file.uncompressedSizeOverride ?? rawContent.length;

    // Local Header
    const local = Buffer.alloc(30 + nameBytes.length + body.length);
    local.writeUInt32LE(0x04034b50, 0); // signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(method, 8); // method
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(crc32, 14); // crc32
    local.writeUInt32LE(body.length, 18); // compressed size
    local.writeUInt32LE(uncompressedSize, 22); // uncompressed size
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28); // extra length
    nameBytes.copy(local, 30);
    body.copy(local, 30 + nameBytes.length);
    localHeaders.push(local);

    // Central Directory Header
    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0); // signature
    cd.writeUInt16LE(20, 4); // version made by
    cd.writeUInt16LE(20, 6); // version needed
    cd.writeUInt16LE(0, 8); // flags
    cd.writeUInt16LE(method, 10); // method
    cd.writeUInt16LE(0, 12); // time
    cd.writeUInt16LE(0, 14); // date
    cd.writeUInt32LE(crc32, 16); // crc32
    cd.writeUInt32LE(body.length, 20); // compressed size
    cd.writeUInt32LE(uncompressedSize, 24); // uncompressed size
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt16LE(0, 30); // extra len
    cd.writeUInt16LE(0, 32); // comment len
    cd.writeUInt16LE(0, 34); // disk start
    cd.writeUInt16LE(0, 36); // internal attrs
    cd.writeUInt32LE(0, 38); // external attrs
    cd.writeUInt32LE(offset, 42); // local header offset
    nameBytes.copy(cd, 46);
    centralHeaders.push(cd);

    offset += local.length;
  }

  const cdTotalSize = centralHeaders.reduce((acc, h) => acc + h.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(files.length, 8); // total records on disk
  eocd.writeUInt16LE(files.length, 10); // total records
  eocd.writeUInt32LE(cdTotalSize, 12); // size of CD
  eocd.writeUInt32LE(offset, 16); // offset of CD
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localHeaders, ...centralHeaders, eocd]);
}

async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** Writes the buffer to a temp file, runs fn with its path, removes the file. */
async function withZipFile(
  buffer: Buffer,
  fn: (filePath: string) => Promise<void> | void
): Promise<void> {
  const tempDir = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), 'zip-file-reader-test-')
  );
  try {
    const filePath = path.join(tempDir, 'archive.zip');
    await fs.promises.writeFile(filePath, buffer);
    await fn(filePath);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

describe('zipFileReader', () => {
  it('streams stored and deflated zip entries correctly', async () => {
    const zipBuf = createMockZip([
      {
        name: 'FOOD NAME.csv',
        content: 'FoodID,FoodDescription\n1,Apple',
        compress: true,
      },
      {
        name: 'readme.txt',
        content: 'Health Canada CNF Archive',
        compress: false,
      },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const entries = openZipFile(filePath);
      expect(entries).toHaveLength(2);
      expect(entries[0].path).toBe('FOOD NAME.csv');
      expect(entries[0].uncompressedSize).toBe(30);
      expect((await readStream(entries[0].openStream())).toString('utf8')).toBe(
        'FoodID,FoodDescription\n1,Apple'
      );
      expect(entries[1].path).toBe('readme.txt');
      expect((await readStream(entries[1].openStream())).toString('utf8')).toBe(
        'Health Canada CNF Archive'
      );
    });
  });

  it('streams directory and empty entries as empty streams', async () => {
    const zipBuf = createMockZip([
      { name: 'folder/', content: '', compress: false },
      { name: 'empty.txt', content: '', compress: true },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const entries = openZipFile(filePath);
      expect(entries).toHaveLength(2);
      expect(entries[0].isDirectory).toBe(true);
      expect((await readStream(entries[0].openStream())).length).toBe(0);
      expect((await readStream(entries[1].openStream())).length).toBe(0);
    });
  });

  it('throws an error if EOCD signature is missing', async () => {
    await withZipFile(Buffer.from('not a zip file'), (filePath) => {
      expect(() => openZipFile(filePath)).toThrow('Invalid ZIP archive');
    });
  });

  it('throws an error if the central directory exceeds the file bounds', async () => {
    const validZip = createMockZip([
      { name: 'test.csv', content: 'hello world' },
    ]);
    // Truncate the file so the central directory offsets exceed its length.
    const truncatedBuf = validZip.subarray(0, validZip.length - 15);
    await withZipFile(truncatedBuf, (filePath) => {
      expect(() => openZipFile(filePath)).toThrow('Invalid ZIP archive');
    });
  });

  it('refuses to stream an entry over the 512 MB uncompressed cap', async () => {
    const zipBuf = createMockZip([
      {
        name: 'huge.xlsx',
        content: 'tiny',
        uncompressedSizeOverride: 513 * 1024 * 1024,
      },
    ]);

    await withZipFile(zipBuf, (filePath) => {
      const entries = openZipFile(filePath);
      expect(entries).toHaveLength(1);
      expect(() => entries[0].openStream()).toThrow(
        'exceeds maximum safe uncompressed size limit'
      );
    });
  });

  it('refuses to stream an entry with an unsupported compression method', async () => {
    const zipBuf = createMockZip([
      { name: 'odd.bin', content: 'data', method: 99 },
    ]);

    await withZipFile(zipBuf, (filePath) => {
      const entries = openZipFile(filePath);
      expect(() => entries[0].openStream()).toThrow(
        'Unsupported ZIP compression method: 99'
      );
    });
  });

  it('rejects entries declaring no compressed data but a non-zero size', async () => {
    const zipBuf = createMockZip([
      {
        name: 'bomb.xlsx',
        content: '',
        compress: false,
        uncompressedSizeOverride: 100,
      },
    ]);

    await withZipFile(zipBuf, (filePath) => {
      expect(() => openZipFile(filePath)).toThrow(
        'declares no compressed data but a non-zero uncompressed size'
      );
    });
  });

  it('fails a stored entry whose bytes do not match its CRC-32', async () => {
    const zipBuf = createMockZip([
      {
        name: 'sheet.xml',
        content: '<row><c><v>1</v></c></row>',
        compress: false,
        corruptBody: true,
      },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const [entry] = openZipFile(filePath);
      await expect(readStream(entry.openStream())).rejects.toThrow(
        'CRC-32 mismatch'
      );
    });
  });

  it('fails a deflated entry that inflates to a different size than declared', async () => {
    const content = 'x'.repeat(10_000);
    const zipBuf = createMockZip([
      { name: 'sheet.xml', content, uncompressedSizeOverride: 10 },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const [entry] = openZipFile(filePath);
      await expect(readStream(entry.openStream())).rejects.toThrow(
        'holds 10000 bytes, but its header declares 10'
      );
    });
  });

  it('fails an entry declaring 0 bytes that carries data, instead of reading it as empty', async () => {
    const zipBuf = createMockZip([
      { name: 'sheet.xml', content: 'real data', uncompressedSizeOverride: 0 },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const [entry] = openZipFile(filePath);
      await expect(readStream(entry.openStream())).rejects.toThrow(
        'but its header declares 0'
      );
    });
  });

  it('fails a deflated entry with a wrong CRC-32 even when the size matches', async () => {
    const zipBuf = createMockZip([
      { name: 'sheet.xml', content: 'hello world', crc32Override: 12345 },
    ]);

    await withZipFile(zipBuf, async (filePath) => {
      const [entry] = openZipFile(filePath);
      await expect(readStream(entry.openStream())).rejects.toThrow(
        'CRC-32 mismatch'
      );
    });
  });
});
