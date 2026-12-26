export interface ExtractedZipTextFile {
  path: string;
  content: string;
}

const MAX_ENTRY_BYTES = 15 * 1024 * 1024; // 15 MB per text entry

async function inflateRawBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Your browser does not support native ZIP decompression (DecompressionStream).'
    );
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  const writePromise = writer.write(copy).then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ENTRY_BYTES) {
      await reader.cancel();
      throw new Error('ZIP entry exceeds maximum safe text size (15 MB).');
    }
    chunks.push(value);
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Reads a ZIP File in the browser without external dependencies and extracts
 * only entries whose path matches `shouldInclude(path)` as UTF-8 text.
 */
export async function extractMatchingTextFilesFromZip(
  file: File,
  shouldInclude: (path: string) => boolean,
  onProgress?: (processed: number, total: number) => void,
  onOversized?: (fileName: string, sizeBytes: number) => void
): Promise<ExtractedZipTextFile[]> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  const minEocd = 22;
  const searchStart = Math.max(0, bytes.length - (65536 + minEocd));
  let eocdOffset = -1;
  for (let i = bytes.length - minEocd; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: End of Central Directory not found.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw new Error('Invalid ZIP archive: Central directory out of bounds.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const results: ExtractedZipTextFile[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries && cursor < cdOffset + cdSize; i++) {
    if (cursor + 46 > bytes.length) break;
    if (view.getUint32(cursor, true) !== 0x02014b50) break;

    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const fileName = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen)
    );
    cursor += 46 + nameLen + extraLen + commentLen;

    if (onProgress && i % 25 === 0) {
      onProgress(i + 1, totalEntries);
    }

    if (
      fileName.endsWith('/') ||
      uncompressedSize === 0 ||
      !shouldInclude(fileName)
    ) {
      continue;
    }
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      onOversized?.(fileName, uncompressedSize);
      continue;
    }

    if (localHeaderOffset + 30 > bytes.length) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > bytes.length) continue;

    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    if (method === 0) {
      results.push({ path: fileName, content: decoder.decode(compressed) });
    } else if (method === 8) {
      const raw = await inflateRawBytes(compressed);
      results.push({ path: fileName, content: decoder.decode(raw) });
    }
  }

  onProgress?.(totalEntries, totalEntries);
  return results;
}
