import {
  CMD_SET_FOOD_CONTEXT,
  FLAGS_PUSH,
  buildFrame,
  checksumOk,
  createFrameReader,
  decodeFoodContext,
  decodeFrame,
  encodeFoodContext,
  encodeOfflineHistoryRequest,
  encodePresetsPage,
  extractMacFromManufacturerData,
  parseButtonEvent,
  parseMacReversed,
  parseMeasurement,
  parseOfflineHistoryPage,
  parsePresetsPage,
  scaleNutritionForWeight,
} from '../../../../src/services/scale/cosori/codec';
import {
  aes128CbcDecrypt,
  aes128CbcEncrypt,
  deriveK1,
  modPow,
  sha256,
} from '../../../../src/services/scale/cosori/crypto';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const SYNTHETIC_MAC = 'AA:BB:CC:DD:EE:FF';
const SYNTHETIC_K1 = hexToBytes('a163a8260b42a59f7ff3fdc36eb6e1a2');
const SYNTHETIC_IV = Uint8Array.from({ length: 16 }, (_, i) => i);
const SYNTHETIC_FOOD_PT = hexToBytes(
  '094f6174204472696e6ba50000030000080000010000000000130000020000090000000000610000000000'
);
const SYNTHETIC_FOOD_CT = hexToBytes(
  '101c54110ca32e8e2ca496f056b435d0b56b6f4d30325f671c96b6a253289425f1a2a3f07dbdbf2c4b1e9550a95612c5'
);
const SYNTHETIC_FOOD_FRAME = hexToBytes(
  'a5032935005d0144440001101c54110ca32e8e2ca496f056b435d0b56b6f4d30325f671c96b6a253289425f1a2a3f07dbdbf2c4b1e9550a95612c5'
);

describe('cosori VSV3 crypto', () => {
  it('matches NIST SHA-256 vector for "abc"', () => {
    const input = new Uint8Array([0x61, 0x62, 0x63]);
    expect(bytesToHex(sha256(input))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('matches cross-language K1 derivation and AES-128-CBC vectors', () => {
    const macRev = parseMacReversed(SYNTHETIC_MAC);
    expect(bytesToHex(macRev)).toBe('ffeeddccbbaa');
    expect(bytesToHex(deriveK1(12345, macRev))).toBe(bytesToHex(SYNTHETIC_K1));

    const encrypted = aes128CbcEncrypt(
      SYNTHETIC_K1,
      SYNTHETIC_IV,
      SYNTHETIC_FOOD_PT
    );
    expect(bytesToHex(encrypted)).toBe(bytesToHex(SYNTHETIC_FOOD_CT));

    const decrypted = aes128CbcDecrypt(
      SYNTHETIC_K1,
      SYNTHETIC_IV,
      SYNTHETIC_FOOD_CT
    );
    expect(bytesToHex(decrypted)).toBe(bytesToHex(SYNTHETIC_FOOD_PT));
  });

  it('computes modular exponentiation accurately', () => {
    expect(modPow(23, 15, 44119)).toBe(
      Number(BigInt(23) ** BigInt(15) % BigInt(44119))
    );
  });
});

describe('cosori VSV3 codec', () => {
  it('builds, validates, fragments, and decodes VSV3 frames', () => {
    const built = buildFrame({
      command: CMD_SET_FOOD_CONTEXT,
      sequence: 41,
      payload: SYNTHETIC_FOOD_CT,
      keyType: 1,
      flags: FLAGS_PUSH,
    });
    expect(bytesToHex(built)).toBe(bytesToHex(SYNTHETIC_FOOD_FRAME));
    expect(checksumOk(built)).toBe(true);

    const corrupted = built.slice();
    corrupted[5] ^= 0xff;
    expect(checksumOk(corrupted)).toBe(false);

    const reader = createFrameReader();
    expect(reader(built.subarray(0, 17))).toEqual([]);
    const frames = reader(built.subarray(17));
    expect(frames).toHaveLength(1);
    const decoded = decodeFrame(frames[0]);
    expect(decoded.command).toBe(CMD_SET_FOOD_CONTEXT);
    expect(decoded.sequence).toBe(41);
    expect(decoded.flags).toBe(FLAGS_PUSH);
    expect(decoded.isResponse).toBe(false);
  });

  it('extracts real MAC from VeSync manufacturer data with or without company ID', () => {
    // Full react-native-ble-plx payload: company ID 0x06D0 (LE: d0 06) + 0x32 + reversed MAC
    expect(
      extractMacFromManufacturerData(hexToBytes('d00632ffeeddccbbaa009c'))
    ).toBe(SYNTHETIC_MAC);
    // Stripped payload: 0x32 + reversed MAC
    expect(
      extractMacFromManufacturerData(hexToBytes('32ffeeddccbbaa009c'))
    ).toBe(SYNTHETIC_MAC);
    expect(extractMacFromManufacturerData(null)).toBeNull();
    expect(
      extractMacFromManufacturerData(hexToBytes('341232ffeeddccbbaa'))
    ).toBeNull();
    expect(
      extractMacFromManufacturerData(hexToBytes('d00632000000000000'))
    ).toBeNull();
    expect(
      extractMacFromManufacturerData(hexToBytes('d00632ffffffffffff'))
    ).toBeNull();
  });

  it('scales, encodes, truncates UTF-8 names safely, and decodes food context', () => {
    const profile = {
      name: 'Oat Drink',
      calories100g: 61,
      protein100g: 1.1,
      fat100g: 3,
      saturatedFat100g: 0.4,
      transFat100g: 0,
      carbs100g: 7,
      fiber100g: 0.7,
      sugars100g: 3.3,
      cholesterolMg100g: 0,
      sodiumMg100g: 36,
      ironMg100g: 0,
    };
    const encoded = encodeFoodContext(
      profile.name,
      scaleNutritionForWeight(profile, 27)
    );
    expect(bytesToHex(encoded)).toBe(bytesToHex(SYNTHETIC_FOOD_PT));
    const decoded = decodeFoodContext(encoded);
    expect(decoded.name).toBe('Oat Drink');
    expect(decoded.nutrition.caloriesKcal).toBeCloseTo(16.5, 1);

    const longEncoded = encodeFoodContext(
      'Crème Brûlée Cheesecake Extra',
      scaleNutritionForWeight(profile, 100)
    );
    expect(longEncoded[0]).toBeLessThanOrEqual(20);
    expect(decodeFoodContext(longEncoded).name.length).toBeGreaterThan(0);
  });

  it('decodes measurement and button payloads', () => {
    const meas = parseMeasurement(hexToBytes('000e0100020001'));
    expect(meas.weightGrams).toBe(27);
    expect(meas.unit).toBe('g');
    expect(meas.stable).toBe(true);

    const neg = parseMeasurement(hexToBytes('01640000020000'));
    expect(neg.weightGrams).toBe(-10);
    expect(neg.stable).toBe(false);

    const btn = parseButtonEvent(hexToBytes('010000'));
    expect(btn).toEqual({ tick: true, left: false, right: false });
  });

  it('encodes and parses 0x4440/0x4443 preset pages with UTF-8 truncation', () => {
    const presets = [
      {
        slotId: 1,
        name: 'Greek Yogurt',
        referenceWeightGrams: 100,
        profile: {
          name: 'Greek Yogurt',
          calories100g: 97,
          protein100g: 9,
          fat100g: 5,
          saturatedFat100g: 3.1,
          transFat100g: 0,
          carbs100g: 3.9,
          fiber100g: 0,
          sugars100g: 3.6,
          cholesterolMg100g: 15,
          sodiumMg100g: 36,
          ironMg100g: 0.1,
        },
      },
      {
        slotId: 2,
        name: 'Crème Brûlée Cheesecake Deluxe',
        referenceWeightGrams: 50,
        profile: {
          name: 'Crème Brûlée Cheesecake Deluxe',
          calories100g: 320,
          protein100g: 6,
          fat100g: 22,
          saturatedFat100g: 13,
          transFat100g: 0,
          carbs100g: 25,
          fiber100g: 1,
          sugars100g: 18,
          cholesterolMg100g: 50,
          sodiumMg100g: 220,
          ironMg100g: 0.5,
        },
      },
    ];

    const encoded = encodePresetsPage(presets, 1, 2);
    const parsed = parsePresetsPage(encoded);
    expect(parsed.page).toBe(1);
    expect(parsed.totalPages).toBe(2);
    expect(parsed.presets).toHaveLength(2);
    expect(parsed.presets[0].slotId).toBe(1);
    expect(parsed.presets[0].name).toBe('Greek Yogurt');
    expect(parsed.presets[0].referenceWeightGrams).toBe(100);
    expect(parsed.presets[0].profile.calories100g).toBeCloseTo(97, 1);
    expect(parsed.presets[0].profile.protein100g).toBeCloseTo(9, 1);

    // UTF-8 safe truncation to <= 20 bytes and per-100g recovery from 50g ref weight
    expect(parsed.presets[1].slotId).toBe(2);
    expect(parsed.presets[1].name.length).toBeLessThan(presets[1].name.length);
    expect(parsed.presets[1].referenceWeightGrams).toBe(50);
    expect(parsed.presets[1].profile.calories100g).toBeCloseTo(320, 1);
  });

  it('encodes 0x4446 history request and parses multi-record history pages', () => {
    const req = encodeOfflineHistoryRequest(2, 1700000000);
    expect(req.length).toBe(5);
    expect(req[0]).toBe(2);
    expect(new DataView(req.buffer).getUint32(1, true)).toBe(1700000000);

    // Helper to build one synthetic 0x4446 record
    const makeRecord = (
      id: number,
      weightRaw: number,
      name: string,
      kcalTenths: number,
      ts: number,
      unitCode: number
    ): Uint8Array => {
      const nameBytes = Array.from(name, (c) => c.charCodeAt(0));
      const out = new Uint8Array(6 + nameBytes.length + 33 + 6);
      const view = new DataView(out.buffer);
      view.setUint16(0, id, true);
      out[2] = weightRaw & 0xff;
      out[3] = (weightRaw >> 8) & 0xff;
      out[4] = (weightRaw >> 16) & 0xff;
      out[5] = nameBytes.length;
      out.set(nameBytes, 6);
      const nutOff = 6 + nameBytes.length;
      out[nutOff] = kcalTenths & 0xff;
      out[nutOff + 1] = (kcalTenths >> 8) & 0xff;
      out[nutOff + 2] = (kcalTenths >> 16) & 0xff;
      view.setUint32(nutOff + 33, ts, true);
      view.setUint16(nutOff + 37, unitCode, true);
      return out;
    };

    const r1 = makeRecord(1, 1500, 'Apple', 780, 1700000100, 0x0002); // 150.0g
    const r2 = makeRecord(2, 200, 'Almonds', 1640, 1700000200, 0x0000); // 2.00 oz
    const payload = new Uint8Array(2 + r1.length + r2.length);
    payload[0] = 1;
    payload[1] = 1;
    payload.set(r1, 2);
    payload.set(r2, 2 + r1.length);

    const parsed = parseOfflineHistoryPage(payload);
    expect(parsed.page).toBe(1);
    expect(parsed.totalPages).toBe(1);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0].key).toBe('1700000100:1');
    expect(parsed.records[0].name).toBe('Apple');
    expect(parsed.records[0].grams).toBeCloseTo(150, 1);
    expect(parsed.records[0].unit).toBe('g');
    expect(parsed.records[0].caloriesKcal).toBeCloseTo(78, 1);
    expect(parsed.records[1].key).toBe('1700000200:2');
    expect(parsed.records[1].unit).toBe('oz');
    expect(parsed.records[1].value).toBeCloseTo(2, 2);
    expect(parsed.records[1].grams).toBeCloseTo(2 * 28.349523125, 2);
  });
});
