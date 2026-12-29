import {
  CMD_SET_FOOD_CONTEXT,
  FLAGS_PUSH,
  buildFrame,
  checksumOk,
  createFrameReader,
  decodeFoodContext,
  decodeFrame,
  encodeFoodContext,
  extractMacFromManufacturerData,
  parseButtonEvent,
  parseMacReversed,
  parseMeasurement,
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
});
