import {
  CMD_BIND,
  CMD_BUTTON_REPORT,
  CMD_KEY_NEGOTIATION,
  CMD_LIVE_MEASUREMENT,
  CMD_QUERY_BATTERY,
  CMD_QUERY_OFFLINE_HISTORY,
  CMD_QUERY_PRESETS,
  CMD_QUERY_STATUS,
  CMD_SET_FOOD_CONTEXT,
  CMD_SET_PRESETS,
  CMD_SET_SAVE_STATE,
  CMD_SET_TIME,
  FLAGS_PUSH,
  FLAGS_RESPONSE,
  buildFrame,
  createFrameReader,
  decodeFoodContext,
  decodeFrame,
  encodePresetsPage,
  parseMacReversed,
  parsePresetsPage,
} from '../../../../src/services/scale/cosori/codec';
import {
  aes128CbcDecrypt,
  aes128CbcEncrypt,
  deriveK1,
  modPow,
} from '../../../../src/services/scale/cosori/crypto';
import { cosoriDriver } from '../../../../src/services/scale/cosori/driver';
import { createCosoriSession } from '../../../../src/services/scale/cosori/session';
import type {
  GattAddress,
  ScaleEvent,
  ScalePreset,
  ScaleTransport,
} from '../../../../src/services/scale/ScaleDriver';

const MAC = 'AA:BB:CC:DD:EE:FF';
const MAC_REV = parseMacReversed(MAC);

function createFakeCosoriTransport(
  options: { dropFirstKeyReq?: boolean; dropFoodAcks?: boolean } = {}
) {
  const rxReader = createFrameReader();
  let notifyHandler: ((bytes: Uint8Array) => void) | null = null;
  let disconnectHandler: (() => void) | null = null;
  let k1: Uint8Array | null = null;
  let iv: Uint8Array | null = null;
  let keyAttempts = 0;
  const maxChunkSeen: number[] = [];
  const commandsSeen: number[] = [];
  const foodPushes: { name: string; calories: number }[] = [];
  const setPresetPages: { page: number; totalPages: number; count: number }[] =
    [];
  let storedPresets: ScalePreset[] = [];
  let historyPayload: Uint8Array = new Uint8Array([1, 1]);

  const emitFromScale = (bytes: Uint8Array): void => {
    setTimeout(() => notifyHandler?.(bytes), 0);
  };

  const handleOutbound = (bytes: Uint8Array): void => {
    maxChunkSeen.push(bytes.length);
    for (const raw of rxReader(bytes)) {
      const frame = decodeFrame(raw);
      commandsSeen.push(frame.command);

      if (frame.command === CMD_KEY_NEGOTIATION) {
        keyAttempts += 1;
        if (options.dropFirstKeyReq && keyAttempts === 1) return;
        const pos = 6 + frame.payload[5];
        const prime = frame.payload[pos] | (frame.payload[pos + 1] << 8);
        const base = frame.payload[pos + 2];
        const clientPub =
          frame.payload[pos + 3] | (frame.payload[pos + 4] << 8);
        const devPriv = 7;
        const devPub = modPow(base, devPriv, prime);
        const shared = modPow(clientPub, devPriv, prime);
        k1 = deriveK1(shared, MAC_REV);
        const respPayload = new Uint8Array(2 + MAC_REV.length + 2);
        respPayload[0] = 0;
        respPayload[1] = MAC_REV.length;
        respPayload.set(MAC_REV, 2);
        respPayload[2 + MAC_REV.length] = devPub & 0xff;
        respPayload[3 + MAC_REV.length] = (devPub >> 8) & 0xff;
        emitFromScale(
          buildFrame({
            command: CMD_KEY_NEGOTIATION,
            sequence: frame.sequence,
            payload: respPayload,
            keyType: 0,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (frame.command === CMD_BIND && k1) {
        const pt = aes128CbcDecrypt(k1, new Uint8Array(16), frame.payload);
        const macLen = pt[0];
        const ivLen = pt[1 + macLen];
        iv = pt.slice(2 + macLen, 2 + macLen + ivLen);
        emitFromScale(
          buildFrame({
            command: CMD_BIND,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, new Uint8Array([0])),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (!k1 || !iv) continue;

      if (frame.command === CMD_SET_FOOD_CONTEXT) {
        const pt = aes128CbcDecrypt(k1, iv, frame.payload);
        const decoded = decodeFoodContext(pt);
        foodPushes.push({
          name: decoded.name,
          calories: decoded.nutrition.caloriesKcal,
        });
        if (options.dropFoodAcks) continue;
        emitFromScale(
          buildFrame({
            command: CMD_SET_FOOD_CONTEXT,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, new Uint8Array([0])),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (frame.command === CMD_QUERY_PRESETS) {
        const reply = encodePresetsPage(storedPresets, 1, 1);
        emitFromScale(
          buildFrame({
            command: CMD_QUERY_PRESETS,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, reply),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (frame.command === CMD_SET_PRESETS) {
        const pt = aes128CbcDecrypt(k1, iv, frame.payload);
        const parsed = parsePresetsPage(pt);
        setPresetPages.push({
          page: parsed.page,
          totalPages: parsed.totalPages,
          count: parsed.presets.length,
        });
        if (parsed.page === 1) storedPresets = [];
        storedPresets = [...storedPresets, ...parsed.presets];
        emitFromScale(
          buildFrame({
            command: CMD_SET_PRESETS,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, new Uint8Array([0])),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (frame.command === CMD_QUERY_OFFLINE_HISTORY) {
        emitFromScale(
          buildFrame({
            command: CMD_QUERY_OFFLINE_HISTORY,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, historyPayload),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
        continue;
      }

      if (
        frame.command === CMD_QUERY_STATUS ||
        frame.command === CMD_SET_TIME ||
        frame.command === CMD_QUERY_BATTERY ||
        frame.command === CMD_SET_SAVE_STATE
      ) {
        const reply =
          frame.command === CMD_QUERY_STATUS
            ? new Uint8Array([0, 0, 0, 0, 2, 0, 1])
            : frame.command === CMD_QUERY_BATTERY
              ? new Uint8Array([72])
              : new Uint8Array([0]);
        emitFromScale(
          buildFrame({
            command: frame.command,
            sequence: frame.sequence,
            payload: aes128CbcEncrypt(k1, iv, reply),
            keyType: 1,
            flags: FLAGS_RESPONSE,
          })
        );
      }
    }
  };

  const transport: ScaleTransport = {
    async write(_addr: GattAddress, bytes: Uint8Array) {
      handleOutbound(bytes);
    },
    async writeWithoutResponse(_addr: GattAddress, bytes: Uint8Array) {
      handleOutbound(bytes);
    },
    subscribe(_addr: GattAddress, onValue: (bytes: Uint8Array) => void) {
      notifyHandler = onValue;
      return () => {
        notifyHandler = null;
      };
    },
    onDisconnected(handler: () => void) {
      disconnectHandler = handler;
      return () => {
        disconnectHandler = null;
      };
    },
  };

  return {
    transport,
    maxChunkSeen,
    commandsSeen,
    foodPushes,
    setPresetPages,
    setStoredPresets: (items: ScalePreset[]) => {
      storedPresets = items;
    },
    setHistoryPayload: (payload: Uint8Array) => {
      historyPayload = payload;
    },
    getKeyAttempts: () => keyAttempts,
    sendWeight: (grams: number, stable: boolean) => {
      if (!k1 || !iv) return;
      const raw = Math.round(Math.abs(grams) * 10);
      const pt = new Uint8Array([
        grams < 0 ? 1 : 0,
        raw & 0xff,
        (raw >> 8) & 0xff,
        (raw >> 16) & 0xff,
        0x02,
        0x00,
        stable ? 1 : 0,
      ]);
      notifyHandler?.(
        buildFrame({
          command: CMD_LIVE_MEASUREMENT,
          sequence: 9,
          payload: aes128CbcEncrypt(k1, iv, pt),
          keyType: 1,
          flags: FLAGS_PUSH,
        })
      );
    },
    sendTick: () => {
      if (!k1 || !iv) return;
      notifyHandler?.(
        buildFrame({
          command: CMD_BUTTON_REPORT,
          sequence: 10,
          payload: aes128CbcEncrypt(k1, iv, new Uint8Array([1, 0, 0])),
          keyType: 1,
          flags: FLAGS_PUSH,
        })
      );
    },
    sendArrow: (direction: 'left' | 'right') => {
      if (!k1 || !iv) return;
      const body =
        direction === 'left'
          ? new Uint8Array([0, 1, 0])
          : new Uint8Array([0, 0, 1]);
      notifyHandler?.(
        buildFrame({
          command: CMD_BUTTON_REPORT,
          sequence: 11,
          payload: aes128CbcEncrypt(k1, iv, body),
          keyType: 1,
          flags: FLAGS_PUSH,
        })
      );
    },
    triggerDisconnect: () => disconnectHandler?.(),
  };
}

describe('cosoriDriver matching and metadata', () => {
  it('matches Cosori ads and extracts MAC from manufacturer data', () => {
    const mfg = new Uint8Array([
      0xd0, 0x06, 0x32, 0xff, 0xee, 0xdd, 0xcc, 0xbb, 0xaa, 0x00,
    ]);
    const ad = {
      deviceId: '11111111-2222-3333-4444-555555555555',
      name: 'COSORI Nutrition Scale',
      serviceUuids: ['0000fff0-0000-1000-8000-00805f9b34fb'],
      manufacturerData: mfg,
    };
    expect(cosoriDriver.matches(ad)).toBe(true);
    expect(cosoriDriver.extractMetadata?.(ad)).toEqual({ macAddress: MAC });
    expect(
      cosoriDriver.matches({
        deviceId: 'AA:BB:CC:DD:EE:00',
        name: 'R-MSK03',
        serviceUuids: ['00001a10-0000-1000-8000-00805f9b34fb'],
      })
    ).toBe(false);
  });
});

describe('createCosoriSession', () => {
  it('chunks writes to 20B, retries lost 0x4201, pushes macros, and confirms on tick', async () => {
    const fake = createFakeCosoriTransport({ dropFirstKeyReq: true });
    const events: ScaleEvent[] = [];
    const session = createCosoriSession(fake.transport, { macAddress: MAC });

    await session.start((ev) => events.push(ev));
    expect(fake.getKeyAttempts()).toBe(2);
    expect(fake.maxChunkSeen.every((len) => len <= 20)).toBe(true);

    fake.sendWeight(50, true);
    expect(events).toContainEqual({ kind: 'live', grams: 50 });
    expect(events).toContainEqual({ kind: 'settled', grams: 50 });

    await session.setNutritionProfile?.({
      name: 'Oat Drink',
      calories100g: 60,
      protein100g: 1,
      fat100g: 3,
      saturatedFat100g: 0.4,
      transFat100g: 0,
      carbs100g: 7,
      fiber100g: 0.7,
      sugars100g: 3.3,
      cholesterolMg100g: 0,
      sodiumMg100g: 36,
      ironMg100g: 0,
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(fake.foodPushes.length).toBeGreaterThanOrEqual(1);
    expect(fake.foodPushes[0].name).toBe('Oat Drink');
    expect(fake.foodPushes[0].calories).toBeCloseTo(30, 1);

    fake.sendTick();
    expect(events).toContainEqual({ kind: 'confirmed', grams: 50 });

    await session.stop();
  });

  it('streams 0x4444 on constant 0g without blocking on dropped ACKs', async () => {
    const fake = createFakeCosoriTransport({ dropFoodAcks: true });
    const session = createCosoriSession(fake.transport, { macAddress: MAC });

    await session.start(() => undefined);
    await session.setNutritionProfile?.({
      name: 'Cheesecake',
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
    });

    // Send 4 constant 0g measurements spaced ~85ms apart; none should stall 1000ms
    for (let i = 0; i < 4; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 85));
      fake.sendWeight(0, true);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(fake.foodPushes.length).toBeGreaterThanOrEqual(4);
    expect(fake.maxChunkSeen.every((len) => len <= 20)).toBe(true);

    await session.stop();
  });

  it('paginates setPresets, queries presets/history, and cycles presets via arrows', async () => {
    const fake = createFakeCosoriTransport();
    const events: ScaleEvent[] = [];
    const session = createCosoriSession(fake.transport, { macAddress: MAC });
    const makePreset = (n: number): ScalePreset => ({
      slotId: n,
      name: `Preset ${n}`,
      referenceWeightGrams: 100,
      profile: {
        name: `Preset ${n}`,
        calories100g: 100 + n,
        protein100g: 5,
        fat100g: 2,
        saturatedFat100g: 0.5,
        transFat100g: 0,
        carbs100g: 15,
        fiber100g: 1,
        sugars100g: 3,
        cholesterolMg100g: 0,
        sodiumMg100g: 20,
        ironMg100g: 0.2,
      },
    });

    await session.start((ev) => events.push(ev));

    // 7 presets should paginate into 2 pages: 6 + 1
    const seven = Array.from({ length: 7 }, (_, i) => makePreset(i + 1));
    const saved = await session.setPresets?.(seven);
    expect(saved).toHaveLength(7);
    expect(fake.setPresetPages).toEqual([
      { page: 1, totalPages: 2, count: 6 },
      { page: 2, totalPages: 2, count: 1 },
    ]);

    const fetched = await session.queryPresets?.();
    expect(fetched?.map((p) => p.name)).toEqual(seven.map((p) => p.name));

    // Physical Right -> slot 1, Right -> slot 2, Left -> slot 1
    fake.sendArrow('right');
    fake.sendArrow('right');
    fake.sendArrow('left');
    const selected = events
      .filter(
        (e): e is Extract<ScaleEvent, { kind: 'presetSelected' }> =>
          e.kind === 'presetSelected'
      )
      .map((e) => e.preset.name);
    expect(selected).toEqual(['Preset 1', 'Preset 2', 'Preset 1']);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(fake.foodPushes.length).toBeGreaterThanOrEqual(1);

    // Offline history (0x4446)
    const nameBytes = Array.from('Banana', (c) => c.charCodeAt(0));
    const hist = new Uint8Array(2 + 6 + nameBytes.length + 33 + 6);
    const view = new DataView(hist.buffer);
    hist[0] = 1;
    hist[1] = 1;
    view.setUint16(2, 9, true);
    hist[4] = 1000 & 0xff;
    hist[5] = (1000 >> 8) & 0xff;
    hist[6] = 0;
    hist[7] = nameBytes.length;
    hist.set(nameBytes, 8);
    const nutOff = 8 + nameBytes.length;
    hist[nutOff] = 890 & 0xff;
    hist[nutOff + 1] = (890 >> 8) & 0xff;
    view.setUint32(nutOff + 33, 1700000500, true);
    view.setUint16(nutOff + 37, 0x0002, true);
    fake.setHistoryPayload(hist);

    const records = await session.queryOfflineHistory?.(0);
    expect(records).toHaveLength(1);
    expect(records?.[0].name).toBe('Banana');
    expect(records?.[0].grams).toBeCloseTo(100, 1);
    expect(records?.[0].caloriesKcal).toBeCloseTo(89, 1);

    await session.stop();
  });

  it('keeps external nutrition profile across ticks and lets arrows cycle after preset save', async () => {
    const fake = createFakeCosoriTransport();
    const events: ScaleEvent[] = [];
    const session = createCosoriSession(fake.transport, { macAddress: MAC });
    const profile = {
      name: 'Greek Yogurt',
      calories100g: 97,
      protein100g: 9,
      fat100g: 5,
      saturatedFat100g: 3,
      transFat100g: 0,
      carbs100g: 4,
      fiber100g: 0,
      sugars100g: 4,
      cholesterolMg100g: 15,
      sodiumMg100g: 36,
      ironMg100g: 0,
    };

    await session.start((ev) => events.push(ev));
    await session.setNutritionProfile?.(profile);
    fake.sendWeight(100, true);
    const beforeTick = fake.foodPushes.length;
    fake.sendTick();
    expect(events).toContainEqual({ kind: 'confirmed', grams: 100 });

    // External profile stays active so a validation failure keeps streaming macros.
    await new Promise((resolve) => setTimeout(resolve, 90));
    fake.sendWeight(120, true);
    await new Promise((resolve) => setTimeout(resolve, 90));
    expect(fake.foodPushes.length).toBeGreaterThan(beforeTick);

    // Clear external profile, select a preset, replace presets, then verify arrow cycling still works.
    await session.setNutritionProfile?.(null);
    const p1: ScalePreset = {
      slotId: 1,
      name: 'Alpha',
      referenceWeightGrams: 100,
      profile,
    };
    const p2: ScalePreset = {
      slotId: 2,
      name: 'Beta',
      referenceWeightGrams: 100,
      profile,
    };
    await session.setPresets?.([p1, p2]);
    fake.sendArrow('right');
    await session.setPresets?.([p2, p1]);
    fake.sendArrow('right');
    const selected = events
      .filter(
        (e): e is Extract<ScaleEvent, { kind: 'presetSelected' }> =>
          e.kind === 'presetSelected'
      )
      .map((e) => e.preset.name);
    expect(selected).toEqual(['Alpha', 'Beta']);

    await session.stop();
  });

  it('cleans up pending timer when a request write rejects', async () => {
    const fake = createFakeCosoriTransport();
    let failNext = false;
    const flakyTransport: ScaleTransport = {
      ...fake.transport,
      async writeWithoutResponse(addr, bytes) {
        if (failNext) {
          failNext = false;
          throw new Error('BLE write failed');
        }
        return fake.transport.writeWithoutResponse(addr, bytes);
      },
      async write(addr, bytes) {
        if (failNext) {
          failNext = false;
          throw new Error('BLE write failed');
        }
        return fake.transport.write(addr, bytes);
      },
    };
    const session = createCosoriSession(flakyTransport, { macAddress: MAC });
    await session.start(() => undefined);

    failNext = true;
    await expect(session.queryPresets?.()).rejects.toThrow('BLE write failed');

    await session.stop();
  });
});
