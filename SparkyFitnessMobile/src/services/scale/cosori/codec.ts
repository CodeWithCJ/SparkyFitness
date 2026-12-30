import type {
  GattAddress,
  ScaleNutritionProfile,
  ScaleOfflineRecord,
  ScalePreset,
} from '../ScaleDriver';

// ---------------------------------------------------------------------------
// GATT UUIDs & Constants (VeSync VSV3 protocol)
// ---------------------------------------------------------------------------
export const COSORI_SERVICE_UUID = '0000fff0-0000-1000-8000-00805f9b34fb';
export const COSORI_NOTIFY_UUID = '0000fff1-0000-1000-8000-00805f9b34fb';
export const COSORI_WRITE_UUID = '0000fff2-0000-1000-8000-00805f9b34fb';
export const COSORI_NOTIFY_ADDRESS: GattAddress = {
  service: COSORI_SERVICE_UUID,
  characteristic: COSORI_NOTIFY_UUID,
};
export const COSORI_WRITE_ADDRESS: GattAddress = {
  service: COSORI_SERVICE_UUID,
  characteristic: COSORI_WRITE_UUID,
};

export const VESYNC_MANUFACTURER_ID = 0x06d0;

export const FRAME_MAGIC = 0xa5;
export const FLAGS_REQUEST = 0x23;
export const FLAGS_RESPONSE = 0x13;
export const FLAGS_PUSH = 0x03;
export const CMD_VERSION = 0x01;
export const MIN_FRAME_LEN = 11;
export const MAX_FRAME_LEN = 8192;
export const MAX_FOOD_NAME_BYTES = 20;

export const CMD_KEY_NEGOTIATION = 0x4201;
export const CMD_BIND = 0x4202;
export const CMD_SET_PRESETS = 0x4440;
export const CMD_QUERY_PRESETS = 0x4443;
export const CMD_SET_FOOD_CONTEXT = 0x4444;
export const CMD_QUERY_OFFLINE_HISTORY = 0x4446;
export const CMD_BUTTON_REPORT = 0x444a;
export const CMD_SET_SAVE_STATE = 0x444c;
export const CMD_SET_TIME = 0xa081;
export const CMD_QUERY_BATTERY = 0xa100;
export const CMD_WAKE_EVENT = 0xa178;
export const CMD_UNIT_REPORT = 0xa182;
export const CMD_LIVE_MEASUREMENT = 0xa187;
export const CMD_QUERY_STATUS = 0xa188;

const OZ_TO_G = 28.349523125;
const FL_OZ_TO_G = 29.5735295625;

const WEIGHT_UNIT_CODES: Readonly<Record<number, string>> = {
  0x0000: 'oz',
  0x0001: 'lb:oz',
  0x0002: 'g',
  0x0103: 'mL water',
  0x0203: 'mL milk',
  0x0104: 'fl oz water',
  0x0204: 'fl oz milk',
};

export const ZERO_IV = new Uint8Array(16);

// ---------------------------------------------------------------------------
// Framing
// ---------------------------------------------------------------------------
export interface Vsv3Frame {
  readonly flags: number;
  readonly sequence: number;
  readonly command: number;
  readonly keyType: number;
  readonly payload: Uint8Array;
  readonly raw: Uint8Array;
  readonly commandVersion: number;
  readonly subIndex: number;
  readonly isResponse: boolean;
}

export function checksumByte(frameWithZeroChecksum: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < frameWithZeroChecksum.length; i += 1) {
    sum = (sum + frameWithZeroChecksum[i]) & 0xff;
  }
  return (0xff - sum) & 0xff;
}

export function checksumOk(frame: Uint8Array): boolean {
  if (frame.length < MIN_FRAME_LEN || frame[0] !== FRAME_MAGIC) return false;
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) {
    sum = (sum + frame[i]) & 0xff;
  }
  return sum === 0xff;
}

export function buildFrame(params: {
  command: number;
  sequence: number;
  payload?: Uint8Array;
  keyType?: number;
  flags?: number;
  commandVersion?: number;
  subIndex?: number;
}): Uint8Array {
  const payload = params.payload ?? new Uint8Array(0);
  const keyType = params.keyType ?? 1;
  const flags = params.flags ?? FLAGS_REQUEST;
  const commandVersion = params.commandVersion ?? CMD_VERSION;
  const subIndex = params.subIndex ?? 0;

  const lengthField = payload.length + 5;
  if (lengthField > 0xffff) {
    throw new Error(`VSV3 payload too large (${payload.length} bytes)`);
  }

  const frame = new Uint8Array(11 + payload.length);
  frame[0] = FRAME_MAGIC;
  frame[1] = flags & 0xff;
  frame[2] = params.sequence & 0xff;
  frame[3] = lengthField & 0xff;
  frame[4] = (lengthField >> 8) & 0xff;
  frame[5] = 0x00;
  frame[6] = commandVersion & 0xff;
  frame[7] = params.command & 0xff;
  frame[8] = (params.command >> 8) & 0xff;
  frame[9] = subIndex & 0xff;
  frame[10] = keyType & 0xff;
  frame.set(payload, 11);
  frame[5] = checksumByte(frame);
  return frame;
}

export function decodeFrame(raw: Uint8Array): Vsv3Frame {
  if (raw.length < MIN_FRAME_LEN) {
    throw new Error(`VSV3 frame too short (${raw.length} bytes)`);
  }
  if (raw[0] !== FRAME_MAGIC) {
    throw new Error(`Invalid VSV3 magic byte 0x${raw[0].toString(16)}`);
  }
  const lengthField = raw[3] | (raw[4] << 8);
  const expected = lengthField + 6;
  if (raw.length !== expected) {
    throw new Error(
      `VSV3 length mismatch: got ${raw.length}, expected ${expected}`
    );
  }
  const flags = raw[1];
  return {
    flags,
    sequence: raw[2],
    command: raw[7] | (raw[8] << 8),
    keyType: raw[10],
    payload: raw.slice(11),
    raw: raw.slice(),
    commandVersion: raw[6],
    subIndex: raw[9],
    isResponse: (flags & 0x10) !== 0,
  };
}

export function createFrameReader(): (chunk: Uint8Array) => Uint8Array[] {
  let buffer = new Uint8Array(0);
  return (chunk: Uint8Array): Uint8Array[] => {
    const merged = new Uint8Array(buffer.length + chunk.length);
    merged.set(buffer);
    merged.set(chunk, buffer.length);
    buffer = merged;

    const frames: Uint8Array[] = [];
    while (buffer.length > 0) {
      const start = buffer.indexOf(FRAME_MAGIC);
      if (start < 0) {
        buffer = new Uint8Array(0);
        break;
      }
      if (start > 0) {
        buffer = buffer.slice(start);
      }
      if (buffer.length < 5) break;

      const lengthField = buffer[3] | (buffer[4] << 8);
      const total = lengthField + 6;
      if (total < MIN_FRAME_LEN || total > MAX_FRAME_LEN) {
        buffer = buffer.slice(1);
        continue;
      }
      if (buffer.length < total) break;

      frames.push(buffer.slice(0, total));
      buffer = buffer.slice(total);
    }
    return frames;
  };
}

// ---------------------------------------------------------------------------
// MAC & Manufacturer Data Helpers
// ---------------------------------------------------------------------------
export function isMacAddress(value: string): boolean {
  const clean = value.replace(/[:-]/g, '').trim();
  return clean.length === 12 && /^[0-9a-fA-F]{12}$/.test(clean);
}

export function parseMacReversed(macAddress: string): Uint8Array {
  const clean = macAddress.replace(/[:-]/g, '').trim();
  if (!isMacAddress(clean)) {
    throw new Error(`Invalid Bluetooth MAC address: ${macAddress}`);
  }
  const reversed = new Uint8Array(6);
  for (let i = 0; i < 6; i += 1) {
    reversed[5 - i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return reversed;
}

function formatMac(macBytes: Uint8Array): string | null {
  let allZero = true;
  let allFf = true;
  for (let i = 0; i < 6; i += 1) {
    if (macBytes[i] !== 0x00) allZero = false;
    if (macBytes[i] !== 0xff) allFf = false;
  }
  if (allZero || allFf) return null;
  return Array.from(macBytes, (b) => b.toString(16).padStart(2, '0'))
    .join(':')
    .toUpperCase();
}

/**
 * Extracts the scale's real 6-byte MAC from VeSync BLE manufacturer data.
 *
 * `react-native-ble-plx` includes the 2-byte little-endian company ID prefix
 * (`0xD0 0x06` for `0x06D0`), followed by `0x32` and the 6-byte reversed MAC.
 * Also accepts payloads without the 2-byte company ID prefix (`0x32` + MAC).
 */
export function extractMacFromManufacturerData(
  raw: Uint8Array | null | undefined
): string | null {
  if (!raw) return null;
  let macReversed: Uint8Array | null = null;
  if (
    raw.length >= 9 &&
    raw[0] === (VESYNC_MANUFACTURER_ID & 0xff) &&
    raw[1] === ((VESYNC_MANUFACTURER_ID >> 8) & 0xff) &&
    raw[2] === 0x32
  ) {
    macReversed = raw.subarray(3, 9);
  } else if (raw.length >= 7 && raw[0] === 0x32) {
    macReversed = raw.subarray(1, 7);
  }
  if (!macReversed) return null;
  const macBytes = new Uint8Array(6);
  for (let i = 0; i < 6; i += 1) {
    macBytes[i] = macReversed[5 - i];
  }
  return formatMac(macBytes);
}

// ---------------------------------------------------------------------------
// Handshake & Time Payloads
// ---------------------------------------------------------------------------
function localTimezoneByte(): number {
  const offsetHours = Math.trunc(-new Date().getTimezoneOffset() / 60);
  return offsetHours & 0xff;
}

export function buildKeyNegotiationPayload(
  reversedMac: Uint8Array,
  prime: number,
  base: number,
  clientPublic: number,
  epochSeconds?: number,
  tzByte?: number
): Uint8Array {
  const ts = (epochSeconds ?? Math.floor(Date.now() / 1000)) >>> 0;
  const tz = (tzByte ?? localTimezoneByte()) & 0xff;
  const out = new Uint8Array(6 + reversedMac.length + 5);
  const view = new DataView(out.buffer);
  view.setUint32(0, ts, true);
  out[4] = tz;
  out[5] = reversedMac.length;
  out.set(reversedMac, 6);
  const pos = 6 + reversedMac.length;
  view.setUint16(pos, prime & 0xffff, true);
  out[pos + 2] = base & 0xff;
  view.setUint16(pos + 3, clientPublic & 0xffff, true);
  return out;
}

export function buildBindPayload(
  reversedMac: Uint8Array,
  sessionIv: Uint8Array
): Uint8Array {
  if (sessionIv.length !== 16) {
    throw new Error(`sessionIv must be 16 bytes (got ${sessionIv.length})`);
  }
  const out = new Uint8Array(1 + reversedMac.length + 1 + sessionIv.length);
  out[0] = reversedMac.length;
  out.set(reversedMac, 1);
  out[1 + reversedMac.length] = sessionIv.length;
  out.set(sessionIv, 2 + reversedMac.length);
  return out;
}

export function buildTimeSyncPayload(
  epochSeconds?: number,
  tzByte?: number
): Uint8Array {
  const out = new Uint8Array(5);
  const view = new DataView(out.buffer);
  view.setUint32(
    0,
    (epochSeconds ?? Math.floor(Date.now() / 1000)) >>> 0,
    true
  );
  out[4] = (tzByte ?? localTimezoneByte()) & 0xff;
  return out;
}

// ---------------------------------------------------------------------------
// Nutrition, Measurement & Button Codecs
// ---------------------------------------------------------------------------
export interface NutritionValues {
  readonly caloriesKcal: number;
  readonly proteinG: number;
  readonly totalFatG: number;
  readonly saturatedFatG: number;
  readonly transFatG: number;
  readonly totalCarbsG: number;
  readonly dietaryFiberG: number;
  readonly sugarsG: number;
  readonly cholesterolMg: number;
  readonly sodiumMg: number;
  readonly ironMg: number;
}

function readU24Le(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16);
}

function writeU24Le(out: Uint8Array, offset: number, value: number): void {
  const clamped = Math.max(0, Math.min(0xffffff, value | 0));
  out[offset] = clamped & 0xff;
  out[offset + 1] = (clamped >> 8) & 0xff;
  out[offset + 2] = (clamped >> 16) & 0xff;
}

function toTenths(value: number): number {
  const num = Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.round(num * 10));
}

export function scaleNutritionForWeight(
  profile: ScaleNutritionProfile,
  weightGrams: number
): NutritionValues {
  const factor = Math.max(0, weightGrams) / 100;
  return {
    caloriesKcal: profile.calories100g * factor,
    proteinG: profile.protein100g * factor,
    totalFatG: profile.fat100g * factor,
    saturatedFatG: profile.saturatedFat100g * factor,
    transFatG: profile.transFat100g * factor,
    totalCarbsG: profile.carbs100g * factor,
    dietaryFiberG: profile.fiber100g * factor,
    sugarsG: profile.sugars100g * factor,
    cholesterolMg: profile.cholesterolMg100g * factor,
    sodiumMg: profile.sodiumMg100g * factor,
    ironMg: profile.ironMg100g * factor,
  };
}

export function encodeNutrition(values: NutritionValues): Uint8Array {
  const out = new Uint8Array(33);
  const fields = [
    values.caloriesKcal,
    values.proteinG,
    values.totalFatG,
    values.saturatedFatG,
    values.transFatG,
    values.totalCarbsG,
    values.dietaryFiberG,
    values.sugarsG,
    values.cholesterolMg,
    values.sodiumMg,
    values.ironMg,
  ];
  for (let i = 0; i < 11; i += 1) {
    writeU24Le(out, i * 3, toTenths(fields[i]));
  }
  return out;
}

export function decodeNutrition(data: Uint8Array): NutritionValues {
  if (data.length !== 33) {
    throw new Error(`Nutrition block must be 33 bytes (got ${data.length})`);
  }
  return {
    caloriesKcal: readU24Le(data, 0) / 10,
    proteinG: readU24Le(data, 3) / 10,
    totalFatG: readU24Le(data, 6) / 10,
    saturatedFatG: readU24Le(data, 9) / 10,
    transFatG: readU24Le(data, 12) / 10,
    totalCarbsG: readU24Le(data, 15) / 10,
    dietaryFiberG: readU24Le(data, 18) / 10,
    sugarsG: readU24Le(data, 21) / 10,
    cholesterolMg: readU24Le(data, 24) / 10,
    sodiumMg: readU24Le(data, 27) / 10,
    ironMg: readU24Le(data, 30) / 10,
  };
}

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let cp = text.codePointAt(i) ?? 0;
    if (cp > 0xffff) i += 1;
    if (cp <= 0x7f) {
      bytes.push(cp);
    } else if (cp <= 0x7ff) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp <= 0xffff) {
      bytes.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const cp = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const cp =
        ((b0 & 0x0f) << 12) |
        ((bytes[i + 1] & 0x3f) << 6) |
        (bytes[i + 2] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i + 1] & 0x3f) << 12) |
        ((bytes[i + 2] & 0x3f) << 6) |
        (bytes[i + 3] & 0x3f);
      out += String.fromCodePoint(cp);
      i += 4;
    } else {
      out += '\ufffd';
      i += 1;
    }
  }
  return out;
}

export function truncateUtf8(
  text: string,
  maxBytes = MAX_FOOD_NAME_BYTES
): Uint8Array {
  const bytes: number[] = [];
  for (const ch of text) {
    const encoded = encodeUtf8(ch);
    if (bytes.length + encoded.length > maxBytes) break;
    for (let i = 0; i < encoded.length; i += 1) bytes.push(encoded[i]);
  }
  return new Uint8Array(bytes);
}

export function encodeFoodContext(
  name: string,
  nutrition: NutritionValues
): Uint8Array {
  const nameBytes = truncateUtf8(name, MAX_FOOD_NAME_BYTES);
  const block = encodeNutrition(nutrition);
  const out = new Uint8Array(1 + nameBytes.length + block.length);
  out[0] = nameBytes.length;
  out.set(nameBytes, 1);
  out.set(block, 1 + nameBytes.length);
  return out;
}

export function decodeFoodContext(data: Uint8Array): {
  name: string;
  nutrition: NutritionValues;
} {
  if (data.length === 0) throw new Error('Food context payload is empty');
  const nameLen = data[0];
  const expected = 1 + nameLen + 33;
  if (data.length !== expected) {
    throw new Error(
      `Food context length mismatch: got ${data.length}, expected ${expected}`
    );
  }
  return {
    name: decodeUtf8(data.subarray(1, 1 + nameLen)),
    nutrition: decodeNutrition(data.subarray(1 + nameLen, expected)),
  };
}

export interface CosoriMeasurement {
  readonly value: number;
  readonly unit: string;
  readonly weightGrams: number;
  readonly stable: boolean;
  readonly rawUnitCode: number;
}

export function parseMeasurement(payload: Uint8Array): CosoriMeasurement {
  if (payload.length < 7) {
    throw new Error(`Measurement payload too short (${payload.length} bytes)`);
  }
  const raw = readU24Le(payload, 1);
  const code = payload[4] | (payload[5] << 8);
  const unit = WEIGHT_UNIT_CODES[code] ?? `0x${code.toString(16)}`;
  const divisor =
    unit === 'g' || unit === 'mL water' || unit === 'mL milk' ? 10 : 100;
  let value = raw / divisor;
  if (payload[0] === 1) value = -value;

  let weightGrams = value;
  if (unit === 'oz') {
    weightGrams = value * OZ_TO_G;
  } else if (unit === 'fl oz water' || unit === 'fl oz milk') {
    weightGrams = value * FL_OZ_TO_G;
  }

  return {
    value,
    unit,
    weightGrams,
    stable: payload[6] === 1,
    rawUnitCode: code,
  };
}

export interface CosoriButtonEvent {
  readonly tick: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export function parseButtonEvent(payload: Uint8Array): CosoriButtonEvent {
  if (payload.length < 3) {
    throw new Error(`Button payload too short (${payload.length} bytes)`);
  }
  return {
    tick: payload[0] === 1,
    left: payload[1] === 1,
    right: payload[2] === 1,
  };
}

// ---------------------------------------------------------------------------
// Built-in / Saved Presets (0x4443 / 0x4440) & Offline History (0x4446)
// ---------------------------------------------------------------------------
function readU16Le(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function readU32Le(data: Uint8Array, offset: number): number {
  return (
    (data[offset] |
      (data[offset + 1] << 8) |
      (data[offset + 2] << 16) |
      (data[offset + 3] << 24)) >>>
    0
  );
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function nutritionToProfile100g(
  name: string,
  nutrition: NutritionValues,
  referenceWeightGrams: number
): ScaleNutritionProfile {
  const factor = referenceWeightGrams > 0 ? 100 / referenceWeightGrams : 0;
  return {
    name,
    calories100g: round1(nutrition.caloriesKcal * factor),
    protein100g: round1(nutrition.proteinG * factor),
    fat100g: round1(nutrition.totalFatG * factor),
    saturatedFat100g: round1(nutrition.saturatedFatG * factor),
    transFat100g: round1(nutrition.transFatG * factor),
    carbs100g: round1(nutrition.totalCarbsG * factor),
    fiber100g: round1(nutrition.dietaryFiberG * factor),
    sugars100g: round1(nutrition.sugarsG * factor),
    cholesterolMg100g: round1(nutrition.cholesterolMg * factor),
    sodiumMg100g: round1(nutrition.sodiumMg * factor),
    ironMg100g: round1(nutrition.ironMg * factor),
  };
}

export interface ParsedPresetsPage {
  readonly page: number;
  readonly totalPages: number;
  readonly presets: ScalePreset[];
}

export function parsePresetsPage(payload: Uint8Array): ParsedPresetsPage {
  if (payload.length < 3) {
    throw new Error(
      `0x4443 preset payload too short (${payload.length} bytes)`
    );
  }
  const page = payload[0];
  const totalPages = payload[1];
  const count = payload[2];
  let pos = 3;
  const presets: ScalePreset[] = [];

  for (let i = 0; i < count; i += 1) {
    if (pos + 2 > payload.length) {
      throw new Error('Truncated 0x4443 preset entry header');
    }
    const slotId = payload[pos];
    const nameLen = payload[pos + 1];
    pos += 2;
    if (pos + nameLen + 3 + 33 > payload.length) {
      throw new Error('Truncated 0x4443 preset entry body');
    }
    const name = decodeUtf8(payload.subarray(pos, pos + nameLen));
    pos += nameLen;
    const referenceWeightGrams = readU24Le(payload, pos) / 10;
    pos += 3;
    const nutrition = decodeNutrition(payload.subarray(pos, pos + 33));
    pos += 33;
    presets.push({
      slotId,
      name,
      referenceWeightGrams,
      profile: nutritionToProfile100g(name, nutrition, referenceWeightGrams),
    });
  }
  return { page, totalPages, presets };
}

export function encodePresetsPage(
  presets: readonly ScalePreset[],
  page = 1,
  totalPages = 1
): Uint8Array {
  const parts: Uint8Array[] = [
    new Uint8Array([page & 0xff, totalPages & 0xff, presets.length & 0xff]),
  ];
  let totalLen = 3;

  for (const preset of presets) {
    const nameBytes = truncateUtf8(preset.name, MAX_FOOD_NAME_BYTES);
    const header = new Uint8Array(2 + nameBytes.length + 3);
    header[0] = preset.slotId & 0xff;
    header[1] = nameBytes.length;
    header.set(nameBytes, 2);
    const refTenths = Math.max(0, Math.round(preset.referenceWeightGrams * 10));
    writeU24Le(header, 2 + nameBytes.length, refTenths);

    const nutritionBlock = encodeNutrition(
      scaleNutritionForWeight(preset.profile, preset.referenceWeightGrams)
    );
    parts.push(header, nutritionBlock);
    totalLen += header.length + nutritionBlock.length;
  }

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function encodeOfflineHistoryRequest(
  page = 1,
  sinceEpoch = 0
): Uint8Array {
  const out = new Uint8Array(5);
  out[0] = page & 0xff;
  const view = new DataView(out.buffer);
  view.setUint32(1, Math.max(0, Math.trunc(sinceEpoch)) >>> 0, true);
  return out;
}

export interface ParsedOfflineHistoryPage {
  readonly page: number;
  readonly totalPages: number;
  readonly records: ScaleOfflineRecord[];
}

export function parseOfflineHistoryPage(
  payload: Uint8Array
): ParsedOfflineHistoryPage {
  if (payload.length < 2) {
    throw new Error(
      `0x4446 offline history payload too short (${payload.length} bytes)`
    );
  }
  const page = payload[0];
  const totalPages = payload[1];
  let pos = 2;
  const records: ScaleOfflineRecord[] = [];

  while (pos < payload.length) {
    if (pos + 6 > payload.length) {
      throw new Error('Truncated 0x4446 offline history record header');
    }
    const recordId = readU16Le(payload, pos);
    const weightRaw = readU24Le(payload, pos + 2);
    const nameLen = payload[pos + 5];
    pos += 6;
    if (pos + nameLen + 33 + 6 > payload.length) {
      throw new Error('Truncated 0x4446 offline history record body');
    }
    const name = decodeUtf8(payload.subarray(pos, pos + nameLen));
    pos += nameLen;
    const nutrition = decodeNutrition(payload.subarray(pos, pos + 33));
    pos += 33;
    const timestamp = readU32Le(payload, pos);
    const unitCode = readU16Le(payload, pos + 4);
    pos += 6;

    const unit = WEIGHT_UNIT_CODES[unitCode] ?? `0x${unitCode.toString(16)}`;
    const divisor =
      unit === 'g' || unit === 'mL water' || unit === 'mL milk' ? 10 : 100;
    const value = weightRaw / divisor;
    let grams = value;
    if (unit === 'oz') {
      grams = value * OZ_TO_G;
    } else if (unit === 'fl oz water' || unit === 'fl oz milk') {
      grams = value * FL_OZ_TO_G;
    }

    records.push({
      key: `${timestamp}:${recordId}`,
      recordId,
      name,
      grams,
      value,
      unit,
      timestamp,
      caloriesKcal: nutrition.caloriesKcal,
      proteinG: nutrition.proteinG,
      fatG: nutrition.totalFatG,
      saturatedFatG: nutrition.saturatedFatG,
      transFatG: nutrition.transFatG,
      carbsG: nutrition.totalCarbsG,
      fiberG: nutrition.dietaryFiberG,
      sugarsG: nutrition.sugarsG,
      cholesterolMg: nutrition.cholesterolMg,
      sodiumMg: nutrition.sodiumMg,
      ironMg: nutrition.ironMg,
    });
  }

  return { page, totalPages, records };
}
