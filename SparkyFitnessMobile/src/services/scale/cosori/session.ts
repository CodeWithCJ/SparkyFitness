import type {
  ScaleEvent,
  ScaleNutritionProfile,
  ScaleSession,
  ScaleTransport,
} from '../ScaleDriver';
import {
  CMD_BIND,
  CMD_BUTTON_REPORT,
  CMD_KEY_NEGOTIATION,
  CMD_LIVE_MEASUREMENT,
  CMD_QUERY_BATTERY,
  CMD_QUERY_STATUS,
  CMD_SET_FOOD_CONTEXT,
  CMD_SET_SAVE_STATE,
  CMD_SET_TIME,
  CMD_UNIT_REPORT,
  CMD_WAKE_EVENT,
  COSORI_NOTIFY_ADDRESS,
  COSORI_WRITE_ADDRESS,
  FLAGS_PUSH,
  FLAGS_REQUEST,
  ZERO_IV,
  buildBindPayload,
  buildFrame,
  buildKeyNegotiationPayload,
  buildTimeSyncPayload,
  checksumOk,
  createFrameReader,
  decodeFrame,
  encodeFoodContext,
  parseButtonEvent,
  parseMacReversed,
  parseMeasurement,
  scaleNutritionForWeight,
} from './codec';
import {
  aes128CbcDecrypt,
  aes128CbcEncrypt,
  deriveK1,
  modPow,
  randomBytes,
  randomInt,
  randomPrime,
} from './crypto';

const MAX_CHUNK_SIZE = 20;
const INTER_CHUNK_DELAY_MS = 5;
const CCCD_SETTLE_DELAY_MS = 150;
const KEEPALIVE_INTERVAL_MS = 150;
const MIN_PUSH_INTERVAL_MS = 75;

export interface CosoriSessionOptions {
  readonly macAddress: string;
  readonly onDiagnostic?: (message: string) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface PendingRequest {
  resolve: (payload: Uint8Array) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function createCosoriSession(
  transport: ScaleTransport,
  options: CosoriSessionOptions
): ScaleSession {
  const diagnostic = options.onDiagnostic ?? (() => undefined);
  const macReversed = parseMacReversed(options.macAddress);
  const readFrames = createFrameReader();

  let emit: (event: ScaleEvent) => void = () => undefined;
  let stopped = false;
  let ready = false;
  let sequence = 0;
  let k1: Uint8Array | null = null;
  let sessionIv: Uint8Array | null = null;
  let latestWeightGrams = 0;
  let activeProfile: ScaleNutritionProfile | null = null;
  let lastPushAt = 0;
  let pushTimer: ReturnType<typeof setTimeout> | undefined;
  let pushInFlight = false;
  let weightDirty = false;
  let commandQueue: Promise<void> = Promise.resolve();
  let releases: (() => void)[] = [];
  const pending = new Map<string, PendingRequest>();

  const pendingKey = (cmd: number, seq: number): string => `${cmd}:${seq}`;

  const nextSequence = (): number => {
    const seq = sequence & 0xff;
    sequence = (sequence + 1) & 0xff;
    return seq;
  };

  const cancelPending = (reason: string): void => {
    pending.forEach((req) => {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
    });
    pending.clear();
  };

  const clearPushTimer = (): void => {
    if (pushTimer !== undefined) {
      clearTimeout(pushTimer);
      pushTimer = undefined;
    }
  };

  const release = (): void => {
    clearPushTimer();
    releases.forEach((fn) => fn());
    releases = [];
  };

  const encryptPayload = (
    command: number,
    payload: Uint8Array,
    keyType: number
  ): Uint8Array => {
    if (keyType === 0 || payload.length === 0) return payload;
    if (keyType !== 1 || !k1) {
      throw new Error('VSV3 K1 key is not established');
    }
    const iv = command === CMD_BIND ? ZERO_IV : sessionIv;
    if (!iv) throw new Error('VSV3 session IV is not established');
    return aes128CbcEncrypt(k1, iv, payload);
  };

  const decryptPayload = (payload: Uint8Array, keyType: number): Uint8Array => {
    if (keyType === 0 || payload.length === 0) return payload;
    if (keyType !== 1 || !k1 || !sessionIv) {
      throw new Error('VSV3 session keys are not established');
    }
    return aes128CbcDecrypt(k1, sessionIv, payload);
  };

  const writeChunked = async (
    frame: Uint8Array,
    interChunkDelayMs: number = INTER_CHUNK_DELAY_MS
  ): Promise<void> => {
    const writer = transport.writeWithoutResponse
      ? transport.writeWithoutResponse.bind(transport)
      : transport.write.bind(transport);
    for (let offset = 0; offset < frame.length; offset += MAX_CHUNK_SIZE) {
      if (stopped) return;
      const chunk = frame.subarray(
        offset,
        Math.min(offset + MAX_CHUNK_SIZE, frame.length)
      );
      await writer(COSORI_WRITE_ADDRESS, chunk);
      if (interChunkDelayMs > 0 && offset + MAX_CHUNK_SIZE < frame.length) {
        await sleep(interChunkDelayMs);
      }
    }
  };

  const request = (
    command: number,
    payload: Uint8Array = new Uint8Array(0),
    opts: {
      keyType?: number;
      flags?: number;
      timeoutMs?: number;
      responseOptional?: boolean;
    } = {}
  ): Promise<Uint8Array> => {
    const keyType = opts.keyType ?? 1;
    const flags = opts.flags ?? FLAGS_REQUEST;
    const timeoutMs = opts.timeoutMs ?? 3000;
    const responseOptional = opts.responseOptional ?? false;

    const run = async (): Promise<Uint8Array> => {
      if (stopped) throw new Error('Cosori session is stopped');
      const seq = nextSequence();
      const encrypted = encryptPayload(command, payload, keyType);
      const frame = buildFrame({
        command,
        sequence: seq,
        payload: encrypted,
        keyType,
        flags,
      });
      const key = pendingKey(command, seq);

      const responsePromise = new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(key);
          if (responseOptional) {
            resolve(new Uint8Array(0));
          } else {
            reject(
              new Error(`Timed out waiting for 0x${command.toString(16)}`)
            );
          }
        }, timeoutMs);
        pending.set(key, { resolve, reject, timer });
      });

      await writeChunked(frame);
      return responsePromise;
    };

    const next = commandQueue.then(run, run);
    commandQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const push = (
    command: number,
    payload: Uint8Array = new Uint8Array(0),
    opts: {
      keyType?: number;
      flags?: number;
      interChunkDelayMs?: number;
    } = {}
  ): Promise<void> => {
    const keyType = opts.keyType ?? 1;
    const flags = opts.flags ?? FLAGS_PUSH;
    const interChunkDelayMs = opts.interChunkDelayMs ?? 0;

    const run = async (): Promise<void> => {
      if (stopped) return;
      const seq = nextSequence();
      const encrypted = encryptPayload(command, payload, keyType);
      const frame = buildFrame({
        command,
        sequence: seq,
        payload: encrypted,
        keyType,
        flags,
      });
      await writeChunked(frame, interChunkDelayMs);
    };

    const next = commandQueue.then(run, run);
    commandQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const scheduleNextPush = (delayMs: number): void => {
    clearPushTimer();
    if (stopped || !ready || !activeProfile) return;
    pushTimer = setTimeout(
      () => {
        pushTimer = undefined;
        void pumpFoodContext();
      },
      Math.max(0, delayMs)
    );
  };

  const pumpFoodContext = async (): Promise<void> => {
    if (stopped || !ready || !activeProfile || pushInFlight) return;
    const elapsed = Date.now() - lastPushAt;
    if (elapsed < MIN_PUSH_INTERVAL_MS) {
      scheduleNextPush(MIN_PUSH_INTERVAL_MS - elapsed);
      return;
    }

    pushInFlight = true;
    weightDirty = false;
    const profile = activeProfile;
    const weight = latestWeightGrams;
    try {
      const scaled = scaleNutritionForWeight(profile, weight);
      const payload = encodeFoodContext(profile.name, scaled);
      await push(CMD_SET_FOOD_CONTEXT, payload, {
        keyType: 1,
        flags: FLAGS_PUSH,
        interChunkDelayMs: 0,
      });
      lastPushAt = Date.now();
    } catch (error) {
      diagnostic(`food push failed: ${String(error)}`);
    } finally {
      pushInFlight = false;
      if (stopped || !ready || !activeProfile) return;
      scheduleNextPush(
        weightDirty ? MIN_PUSH_INTERVAL_MS : KEEPALIVE_INTERVAL_MS
      );
    }
  };

  const applyMeasurement = (payload: Uint8Array): void => {
    const meas = parseMeasurement(payload);
    latestWeightGrams = meas.weightGrams;
    emit({ kind: 'live', grams: meas.weightGrams });
    if (meas.stable) {
      emit({ kind: 'settled', grams: meas.weightGrams });
    }
    if (activeProfile) {
      weightDirty = true;
      if (!pushInFlight) {
        const wait = Math.max(
          0,
          MIN_PUSH_INTERVAL_MS - (Date.now() - lastPushAt)
        );
        scheduleNextPush(wait);
      }
    }
  };

  const handleFrame = (raw: Uint8Array): void => {
    if (!checksumOk(raw)) {
      diagnostic('dropped VSV3 frame with bad checksum');
      return;
    }
    const frame = decodeFrame(raw);
    const payload = decryptPayload(frame.payload, frame.keyType);

    if (frame.isResponse) {
      const key = pendingKey(frame.command, frame.sequence);
      const req = pending.get(key);
      if (req) {
        clearTimeout(req.timer);
        pending.delete(key);
        req.resolve(payload);
      }
      return;
    }

    switch (frame.command) {
      case CMD_LIVE_MEASUREMENT:
        applyMeasurement(payload);
        break;
      case CMD_BUTTON_REPORT: {
        const event = parseButtonEvent(payload);
        if (event.tick) {
          const confirmedGrams = latestWeightGrams;
          if (activeProfile) {
            activeProfile = null;
            clearPushTimer();
            void request(CMD_SET_SAVE_STATE, new Uint8Array([0x00]), {
              timeoutMs: 1500,
              responseOptional: true,
            }).catch(() => undefined);
          }
          emit({ kind: 'confirmed', grams: confirmedGrams });
        }
        break;
      }
      case CMD_UNIT_REPORT:
      case CMD_WAKE_EVENT:
        break;
      default:
        diagnostic(
          `ignored VSV3 command 0x${frame.command.toString(16).padStart(4, '0')}`
        );
        break;
    }
  };

  const runHandshake = async (): Promise<void> => {
    const prime = randomPrime();
    const base = randomInt(10, 100);
    const priv = randomInt(5, 20);
    const clientPublic = modPow(base, priv, prime);
    const keyPayload = buildKeyNegotiationPayload(
      macReversed,
      prime,
      base,
      clientPublic
    );

    let keyResp: Uint8Array | null = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        keyResp = await request(CMD_KEY_NEGOTIATION, keyPayload, {
          keyType: 0,
          timeoutMs: 2500,
        });
        break;
      } catch (error) {
        if (attempt >= 3 || stopped) throw error;
        diagnostic(`0x4201 attempt ${attempt} failed; retrying`);
        await sleep(200);
      }
    }
    if (!keyResp || keyResp.length < 4 || keyResp[0] !== 0) {
      throw new Error('VSV3 key negotiation failed');
    }
    const macLen = keyResp[1];
    if (keyResp.length < 2 + macLen + 2) {
      throw new Error('Malformed VSV3 0x4201 response');
    }
    for (let i = 0; i < macLen; i += 1) {
      if (keyResp[2 + i] !== macReversed[i]) {
        throw new Error('VSV3 0x4201 MAC mismatch');
      }
    }
    const devicePublic = keyResp[2 + macLen] | (keyResp[3 + macLen] << 8);
    const shared = modPow(devicePublic, priv, prime);
    k1 = deriveK1(shared, macReversed);
    sessionIv = randomBytes(16);

    const bindPayload = buildBindPayload(macReversed, sessionIv);
    let bindResp: Uint8Array | null = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        bindResp = await request(CMD_BIND, bindPayload, {
          keyType: 1,
          timeoutMs: 3000,
        });
        break;
      } catch (error) {
        if (attempt >= 2 || stopped) throw error;
        diagnostic(`0x4202 attempt ${attempt} failed; retrying`);
        await sleep(200);
      }
    }
    if (!bindResp || bindResp.length === 0 || bindResp[0] !== 0) {
      throw new Error('VSV3 bind failed');
    }
  };

  const postConnectInit = async (): Promise<void> => {
    try {
      const status = await request(CMD_QUERY_STATUS, new Uint8Array(0), {
        timeoutMs: 1500,
        responseOptional: true,
      });
      if (status.length >= 7) applyMeasurement(status.subarray(0, 7));
    } catch {
      // Non-fatal on wake
    }

    try {
      await request(CMD_SET_TIME, buildTimeSyncPayload(), {
        timeoutMs: 1500,
        responseOptional: true,
      });
    } catch {
      // Non-fatal on wake
    }

    try {
      await request(CMD_QUERY_BATTERY, new Uint8Array(0), {
        timeoutMs: 1500,
        responseOptional: true,
      });
    } catch {
      // Non-fatal on wake
    }
  };

  return {
    async start(onEvent) {
      emit = onEvent;
      stopped = false;
      ready = false;
      sequence = 0;
      k1 = null;
      sessionIv = null;

      releases = [
        transport.subscribe(COSORI_NOTIFY_ADDRESS, (bytes) => {
          if (stopped) return;
          for (const frame of readFrames(bytes)) {
            try {
              handleFrame(frame);
            } catch (error) {
              diagnostic(`frame error: ${String(error)}`);
            }
          }
        }),
        transport.onDisconnected(() => {
          if (stopped) return;
          stopped = true;
          ready = false;
          activeProfile = null;
          cancelPending('Scale disconnected');
          release();
          emit({ kind: 'disconnected' });
        }),
      ];

      await sleep(CCCD_SETTLE_DELAY_MS);
      await runHandshake();
      ready = true;
      await postConnectInit();
    },

    async setNutritionProfile(profile) {
      if (stopped || !ready) return;
      if (!profile) {
        activeProfile = null;
        clearPushTimer();
        await request(CMD_SET_SAVE_STATE, new Uint8Array([0x00]), {
          timeoutMs: 1500,
          responseOptional: true,
        }).catch(() => undefined);
        return;
      }
      const wasActive = activeProfile !== null;
      activeProfile = profile;
      if (!wasActive) {
        await request(CMD_SET_SAVE_STATE, new Uint8Array([0x01]), {
          timeoutMs: 1000,
          responseOptional: true,
        }).catch(() => undefined);
      }
      weightDirty = true;
      void pumpFoodContext();
    },

    async stop() {
      if (stopped) return;
      if (activeProfile && ready) {
        activeProfile = null;
        clearPushTimer();
        await request(CMD_SET_SAVE_STATE, new Uint8Array([0x00]), {
          timeoutMs: 800,
          responseOptional: true,
        }).catch(() => undefined);
      }
      stopped = true;
      ready = false;
      activeProfile = null;
      cancelPending('Cosori session stopped');
      release();
    },
  };
}
