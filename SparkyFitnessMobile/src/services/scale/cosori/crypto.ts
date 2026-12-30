import { getRandomBytes } from 'expo-crypto';

// ---------------------------------------------------------------------------
// FIPS 180-4 SHA-256 (pure TypeScript, zero native/polyfill dependencies)
// ---------------------------------------------------------------------------
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

export function sha256(data: Uint8Array): Uint8Array {
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

// ---------------------------------------------------------------------------
// FIPS 197 AES-128-CBC with PKCS#7 padding (pure TypeScript)
// ---------------------------------------------------------------------------
const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe,
  0xd7, 0xab, 0x76, 0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4,
  0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0, 0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7,
  0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15, 0x04, 0xc7, 0x23, 0xc3,
  0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75, 0x09,
  0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3,
  0x2f, 0x84, 0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe,
  0x39, 0x4a, 0x4c, 0x58, 0xcf, 0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85,
  0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8, 0x51, 0xa3, 0x40, 0x8f, 0x92,
  0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2, 0xcd, 0x0c,
  0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19,
  0x73, 0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14,
  0xde, 0x5e, 0x0b, 0xdb, 0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2,
  0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79, 0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5,
  0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08, 0xba, 0x78, 0x25,
  0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86,
  0xc1, 0x1d, 0x9e, 0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e,
  0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf, 0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42,
  0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i += 1) INV_SBOX[SBOX[i]] = i;

const RCON = new Uint8Array([
  0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36,
]);

function xtime(value: number): number {
  return ((value << 1) ^ ((value & 0x80) !== 0 ? 0x1b : 0)) & 0xff;
}

function gfMul(a: number, b: number): number {
  let result = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i += 1) {
    if ((y & 1) !== 0) result ^= x;
    x = xtime(x);
    y >>= 1;
  }
  return result;
}

function expandKey128(key: Uint8Array): Uint8Array {
  if (key.length !== 16) {
    throw new Error(`AES-128 key must be 16 bytes (got ${key.length})`);
  }
  const roundKeys = new Uint8Array(176);
  roundKeys.set(key);
  for (let i = 16; i < 176; i += 4) {
    let t0 = roundKeys[i - 4];
    let t1 = roundKeys[i - 3];
    let t2 = roundKeys[i - 2];
    let t3 = roundKeys[i - 1];
    if (i % 16 === 0) {
      const rot0 = SBOX[t1] ^ RCON[i / 16];
      const rot1 = SBOX[t2];
      const rot2 = SBOX[t3];
      const rot3 = SBOX[t0];
      t0 = rot0;
      t1 = rot1;
      t2 = rot2;
      t3 = rot3;
    }
    roundKeys[i] = roundKeys[i - 16] ^ t0;
    roundKeys[i + 1] = roundKeys[i - 15] ^ t1;
    roundKeys[i + 2] = roundKeys[i - 14] ^ t2;
    roundKeys[i + 3] = roundKeys[i - 13] ^ t3;
  }
  return roundKeys;
}

function addRoundKey(
  state: Uint8Array,
  roundKeys: Uint8Array,
  round: number
): void {
  const offset = round * 16;
  for (let i = 0; i < 16; i += 1) state[i] ^= roundKeys[offset + i];
}

function encryptBlock(
  input: Uint8Array,
  roundKeys: Uint8Array,
  out: Uint8Array,
  outOffset: number
): void {
  const s = new Uint8Array(input);
  addRoundKey(s, roundKeys, 0);

  for (let round = 1; round <= 10; round += 1) {
    for (let i = 0; i < 16; i += 1) s[i] = SBOX[s[i]];

    // ShiftRows
    let tmp = s[1];
    s[1] = s[5];
    s[5] = s[9];
    s[9] = s[13];
    s[13] = tmp;

    tmp = s[2];
    s[2] = s[10];
    s[10] = tmp;
    tmp = s[6];
    s[6] = s[14];
    s[14] = tmp;

    tmp = s[15];
    s[15] = s[11];
    s[11] = s[7];
    s[7] = s[3];
    s[3] = tmp;

    if (round < 10) {
      for (let col = 0; col < 16; col += 4) {
        const a0 = s[col];
        const a1 = s[col + 1];
        const a2 = s[col + 2];
        const a3 = s[col + 3];
        const xr = a0 ^ a1 ^ a2 ^ a3;
        s[col] ^= xr ^ xtime(a0 ^ a1);
        s[col + 1] ^= xr ^ xtime(a1 ^ a2);
        s[col + 2] ^= xr ^ xtime(a2 ^ a3);
        s[col + 3] ^= xr ^ xtime(a3 ^ a0);
      }
    }

    addRoundKey(s, roundKeys, round);
  }
  out.set(s, outOffset);
}

function decryptBlock(
  input: Uint8Array,
  roundKeys: Uint8Array,
  out: Uint8Array,
  outOffset: number
): void {
  const s = new Uint8Array(input);
  addRoundKey(s, roundKeys, 10);

  for (let round = 9; round >= 0; round -= 1) {
    // InvShiftRows
    let tmp = s[13];
    s[13] = s[9];
    s[9] = s[5];
    s[5] = s[1];
    s[1] = tmp;

    tmp = s[2];
    s[2] = s[10];
    s[10] = tmp;
    tmp = s[6];
    s[6] = s[14];
    s[14] = tmp;

    tmp = s[3];
    s[3] = s[7];
    s[7] = s[11];
    s[11] = s[15];
    s[15] = tmp;

    for (let i = 0; i < 16; i += 1) s[i] = INV_SBOX[s[i]];

    addRoundKey(s, roundKeys, round);

    if (round > 0) {
      for (let col = 0; col < 16; col += 4) {
        const a0 = s[col];
        const a1 = s[col + 1];
        const a2 = s[col + 2];
        const a3 = s[col + 3];
        s[col] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        s[col + 1] =
          gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        s[col + 2] =
          gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        s[col + 3] =
          gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
      }
    }
  }
  out.set(s, outOffset);
}

export function aes128CbcEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array
): Uint8Array {
  if (plaintext.length === 0) return new Uint8Array(0);
  if (iv.length !== 16) {
    throw new Error(`AES-128-CBC IV must be 16 bytes (got ${iv.length})`);
  }
  const roundKeys = expandKey128(key);
  const padLen = 16 - (plaintext.length % 16);
  const padded = new Uint8Array(plaintext.length + padLen);
  padded.set(plaintext);
  padded.fill(padLen, plaintext.length);

  const ciphertext = new Uint8Array(padded.length);
  const block = new Uint8Array(16);
  let prev = iv;
  for (let offset = 0; offset < padded.length; offset += 16) {
    for (let i = 0; i < 16; i += 1) {
      block[i] = padded[offset + i] ^ prev[i];
    }
    encryptBlock(block, roundKeys, ciphertext, offset);
    prev = ciphertext.subarray(offset, offset + 16);
  }
  return ciphertext;
}

export function aes128CbcDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Uint8Array {
  if (ciphertext.length === 0) return new Uint8Array(0);
  if (iv.length !== 16) {
    throw new Error(`AES-128-CBC IV must be 16 bytes (got ${iv.length})`);
  }
  if (ciphertext.length % 16 !== 0) {
    throw new Error(
      `AES-128-CBC ciphertext must be a multiple of 16 bytes (got ${ciphertext.length})`
    );
  }
  const roundKeys = expandKey128(key);
  const padded = new Uint8Array(ciphertext.length);
  const block = new Uint8Array(16);
  let prev = iv;
  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    decryptBlock(ciphertext.subarray(offset, offset + 16), roundKeys, block, 0);
    for (let i = 0; i < 16; i += 1) {
      padded[offset + i] = block[i] ^ prev[i];
    }
    prev = ciphertext.subarray(offset, offset + 16);
  }

  const padLen = padded[padded.length - 1];
  if (padLen < 1 || padLen > 16 || padLen > padded.length) {
    throw new Error('Invalid PKCS#7 padding');
  }
  for (let i = padded.length - padLen; i < padded.length; i += 1) {
    if (padded[i] !== padLen) throw new Error('Invalid PKCS#7 padding');
  }
  return padded.slice(0, padded.length - padLen);
}

// ---------------------------------------------------------------------------
// Diffie-Hellman & VSV3 Key Derivation Helpers
// ---------------------------------------------------------------------------
export function modPow(
  base: number,
  exponent: number,
  modulus: number
): number {
  let result = 1n;
  let b = BigInt(base) % BigInt(modulus);
  let e = BigInt(exponent);
  const m = BigInt(modulus);
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % m;
    e >>= 1n;
    b = (b * b) % m;
  }
  return Number(result);
}

export function isPrime(value: number): boolean {
  if (value < 2) return false;
  if (value % 2 === 0) return value === 2;
  const limit = Math.floor(Math.sqrt(value));
  for (let d = 3; d <= limit; d += 2) {
    if (value % d === 0) return false;
  }
  return true;
}

export function randomBytes(length: number): Uint8Array {
  return getRandomBytes(length);
}

export function randomInt(min: number, maxInclusive: number): number {
  const span = maxInclusive - min + 1;
  const raw = randomBytes(4);
  const value = new DataView(
    raw.buffer,
    raw.byteOffset,
    raw.byteLength
  ).getUint32(0, true);
  return min + (value % span);
}

export function randomPrime(low = 40000, high = 46340): number {
  while (true) {
    const candidate = randomInt(low, high);
    if (isPrime(candidate)) return candidate;
  }
}

export function deriveK1(
  sharedSecret: number,
  reversedRawMac: Uint8Array
): Uint8Array {
  const prefix = `${sharedSecret},`;
  const material = new Uint8Array(prefix.length + reversedRawMac.length);
  for (let i = 0; i < prefix.length; i += 1) {
    material[i] = prefix.charCodeAt(i);
  }
  material.set(reversedRawMac, prefix.length);
  return sha256(material).slice(0, 16);
}
