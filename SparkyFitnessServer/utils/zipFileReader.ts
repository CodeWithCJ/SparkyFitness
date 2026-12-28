import fs from 'node:fs';
import zlib from 'node:zlib';
import { Readable, Transform } from 'node:stream';

export interface ZipFileEntry {
  path: string;
  isDirectory: boolean;
  uncompressedSize: number;
  /**
   * Streams the entry's uncompressed data from the file. The compressed bytes
   * are read from disk and inflated incrementally, so the entry is never held
   * in memory whole. Throws synchronously for entries over the size cap or
   * with an unsupported compression method.
   */
  openStream: () => Readable;
}

/**
 * Parses the central directory of a ZIP archive stored in a file and provides
 * a streaming reader per entry. The file-based counterpart of
 * utils/zipUtils.ts#parseZipArchive (which needs the whole archive in a
 * buffer): only the tail of the file (End of Central Directory search) and
 * the central directory itself are read up front — both small — and entry
 * data is streamed from disk through `zlib.createInflateRaw()` on demand, so
 * arbitrarily large archives and entries parse with bounded memory. Used by
 * the BLS bulk import, whose main XLSX entry inflates to ~100 MB.
 *
 * Same validation as the buffer variant: End of Central Directory lookup,
 * central-directory bounds, duplicate local header offsets, local header and
 * compressed-data bounds, a cap on any single uncompressed entry (512 MB
 * here vs 100 MB in the buffer variant, which holds entries in memory)
 * enforced both on the declared size and on the actual inflated byte count,
 * and support for stored (0) and deflated (8) entries only. ZIP64 is not
 * supported, mirroring the buffer variant.
 */
export function openZipFile(filePath: string): ZipFileEntry[] {
  // Entries are streamed from disk, never buffered, so this cap only guards
  // against pathological archives; it must stay above the largest real part
  // (the official BLS main worksheet XML inflates to ~95 MB).
  const MAX_UNCOMPRESSED_ENTRY_SIZE = 512 * 1024 * 1024; // 512 MB max per entry
  const EOCD_SIGNATURE = 0x06054b50;
  const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
  const MIN_EOCD_SIZE = 22;
  const MAX_EOCD_SEARCH = 65536 + MIN_EOCD_SIZE;

  const fileSize = fs.statSync(filePath).size;
  const fd = fs.openSync(filePath, 'r');
  try {
    // The End of Central Directory record sits in the last ~64 KB of the file.
    const tailLength = Math.min(fileSize, MAX_EOCD_SEARCH);
    const tailOffset = fileSize - tailLength;
    const tail = Buffer.alloc(tailLength);
    fs.readSync(fd, tail, 0, tailLength, tailOffset);

    let eocdIndex = -1;
    for (let i = tailLength - MIN_EOCD_SIZE; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        eocdIndex = i;
        break;
      }
    }
    if (eocdIndex === -1) {
      throw new Error(
        'Invalid ZIP archive: End of Central Directory not found'
      );
    }

    const totalEntries = tail.readUInt16LE(eocdIndex + 10);
    const cdSize = tail.readUInt32LE(eocdIndex + 12);
    const cdOffset = tail.readUInt32LE(eocdIndex + 16);

    if (cdOffset + cdSize > fileSize) {
      throw new Error(
        'Invalid ZIP archive: Central directory exceeds file bounds'
      );
    }

    const cd = Buffer.alloc(cdSize);
    fs.readSync(fd, cd, 0, cdSize, cdOffset);

    const entries: ZipFileEntry[] = [];
    const seenLocalHeaderOffsets = new Set<number>();
    let currentOffset = 0;

    for (let i = 0; i < totalEntries && currentOffset < cdSize; i++) {
      if (currentOffset + 46 > cdSize) {
        throw new Error(
          'Invalid ZIP archive: Central directory header exceeds bounds'
        );
      }
      if (cd.readUInt32LE(currentOffset) !== CENTRAL_HEADER_SIGNATURE) {
        break;
      }

      const compressionMethod = cd.readUInt16LE(currentOffset + 10);
      const expectedCrc32 = cd.readUInt32LE(currentOffset + 16);
      const compressedSize = cd.readUInt32LE(currentOffset + 20);
      const uncompressedSize = cd.readUInt32LE(currentOffset + 24);
      const fileNameLength = cd.readUInt16LE(currentOffset + 28);
      const extraFieldLength = cd.readUInt16LE(currentOffset + 30);
      const fileCommentLength = cd.readUInt16LE(currentOffset + 32);
      const localHeaderOffset = cd.readUInt32LE(currentOffset + 42);

      if (seenLocalHeaderOffsets.has(localHeaderOffset)) {
        throw new Error(
          'Invalid ZIP archive: Duplicate local header offset detected'
        );
      }
      seenLocalHeaderOffsets.add(localHeaderOffset);

      const totalHeaderLength =
        46 + fileNameLength + extraFieldLength + fileCommentLength;
      if (currentOffset + totalHeaderLength > cdSize) {
        throw new Error(
          'Invalid ZIP archive: Central directory record exceeds bounds'
        );
      }

      const fileName = cd
        .subarray(currentOffset + 46, currentOffset + 46 + fileNameLength)
        .toString('utf8');

      if (localHeaderOffset + 30 > fileSize) {
        throw new Error(
          'Invalid ZIP archive: Local header offset exceeds file bounds'
        );
      }
      const local = Buffer.alloc(30);
      fs.readSync(fd, local, 0, 30, localHeaderOffset);
      const localFileNameLen = local.readUInt16LE(26);
      const localExtraLen = local.readUInt16LE(28);
      const dataOffset =
        localHeaderOffset + 30 + localFileNameLen + localExtraLen;

      if (dataOffset + compressedSize > fileSize) {
        throw new Error(
          'Invalid ZIP archive: Compressed data exceeds file bounds'
        );
      }

      const isDirectory = fileName.endsWith('/');
      if (!isDirectory && compressedSize === 0 && uncompressedSize > 0) {
        throw new Error(
          `Invalid ZIP archive: entry "${fileName}" declares no compressed data but a non-zero uncompressed size`
        );
      }

      entries.push({
        path: fileName,
        isDirectory,
        uncompressedSize,
        openStream: () => {
          // An entry declaring 0 bytes but carrying data is read and then
          // fails the size check below, instead of silently reading as empty.
          if (isDirectory || (uncompressedSize === 0 && compressedSize === 0)) {
            return Readable.from([]);
          }
          if (uncompressedSize > MAX_UNCOMPRESSED_ENTRY_SIZE) {
            throw new Error(
              `ZIP entry exceeds maximum safe uncompressed size limit (${MAX_UNCOMPRESSED_ENTRY_SIZE} bytes): ${fileName}`
            );
          }
          const raw = fs.createReadStream(filePath, {
            start: dataOffset,
            end: dataOffset + compressedSize - 1,
          });
          if (compressionMethod !== 0 && compressionMethod !== 8) {
            raw.destroy();
            throw new Error(
              `Unsupported ZIP compression method: ${compressionMethod}`
            );
          }
          // The central directory's declared size can lie (zip bomb), so cap
          // the actual bytes, not just the declared size. The bytes are also
          // checked against the central directory's size and CRC-32 (which
          // hold the real values even for entries written with a data
          // descriptor), so a corrupted or tampered entry fails loudly
          // instead of yielding wrong cell values.
          let produced = 0;
          let crc = 0;
          const guard = new Transform({
            transform(chunk: Buffer, _encoding, callback) {
              produced += chunk.length;
              if (produced > MAX_UNCOMPRESSED_ENTRY_SIZE) {
                callback(
                  new Error(
                    `ZIP entry exceeds maximum safe uncompressed size limit (${MAX_UNCOMPRESSED_ENTRY_SIZE} bytes): ${fileName}`
                  )
                );
                return;
              }
              crc = zlib.crc32(chunk, crc);
              callback(null, chunk);
            },
            flush(callback) {
              if (produced !== uncompressedSize) {
                callback(
                  new Error(
                    `Invalid ZIP archive: entry "${fileName}" holds ${produced} bytes, but its header declares ${uncompressedSize}`
                  )
                );
                return;
              }
              if (crc >>> 0 !== expectedCrc32) {
                callback(
                  new Error(
                    `Invalid ZIP archive: entry "${fileName}" is corrupted (CRC-32 mismatch)`
                  )
                );
                return;
              }
              callback();
            },
          });
          // Stop reading from disk when the consumer closes the stream early.
          guard.on('close', () => raw.destroy());
          if (compressionMethod === 0) {
            raw.on('error', (error) => guard.destroy(error));
            raw.pipe(guard);
            return guard;
          }
          const inflate = zlib.createInflateRaw();
          // Forward source errors to the consumer, and stop inflating when
          // the consumer closes the stream early.
          raw.on('error', (error) => inflate.destroy(error));
          inflate.on('close', () => raw.destroy());
          raw.pipe(inflate);
          inflate.on('error', (error) => guard.destroy(error));
          guard.on('close', () => inflate.destroy());
          inflate.pipe(guard);
          return guard;
        },
      });

      currentOffset += totalHeaderLength;
    }

    return entries;
  } finally {
    fs.closeSync(fd);
  }
}
