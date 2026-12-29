/** Platform-neutral seams between the app and any Bluetooth scale. */

export interface GattAddress {
  readonly service: string;
  readonly characteristic: string;
}

export interface ScaleAdvertisement {
  /** Opaque id: a MAC address on Android, a per-phone UUID on iOS. */
  readonly deviceId: string;
  readonly name: string | null;
  readonly serviceUuids: readonly string[];
  readonly manufacturerData?: Uint8Array | null;
}

export interface ScaleNutritionProfile {
  readonly name: string;
  readonly calories100g: number;
  readonly protein100g: number;
  readonly fat100g: number;
  readonly saturatedFat100g: number;
  readonly transFat100g: number;
  readonly carbs100g: number;
  readonly fiber100g: number;
  readonly sugars100g: number;
  readonly cholesterolMg100g: number;
  readonly sodiumMg100g: number;
  readonly ironMg100g: number;
}

export interface ScalePreset {
  readonly slotId: number;
  readonly name: string;
  readonly referenceWeightGrams: number;
  readonly profile: ScaleNutritionProfile;
}

export interface ScaleOfflineRecord {
  readonly key: string;
  readonly recordId: number;
  readonly name: string;
  readonly grams: number;
  readonly value: number;
  readonly unit: string;
  readonly timestamp: number;
  readonly caloriesKcal: number;
  readonly proteinG: number;
  readonly fatG: number;
  readonly saturatedFatG: number;
  readonly transFatG: number;
  readonly carbsG: number;
  readonly fiberG: number;
  readonly sugarsG: number;
  readonly cholesterolMg: number;
  readonly sodiumMg: number;
  readonly ironMg: number;
}

export type ScaleDisplayUnit = 'g' | 'oz' | 'ml' | 'unknown';

export type ScaleEvent =
  | { readonly kind: 'live'; readonly grams: number }
  | { readonly kind: 'settled'; readonly grams: number }
  | { readonly kind: 'confirmed'; readonly grams: number }
  | { readonly kind: 'presetSelected'; readonly preset: ScalePreset }
  | {
      readonly kind: 'status';
      readonly tareActive: boolean;
      readonly displayUnit: ScaleDisplayUnit;
    }
  | { readonly kind: 'disconnected' };

export interface ScaleTransport {
  write(address: GattAddress, bytes: Uint8Array): Promise<void>;
  writeWithoutResponse?(address: GattAddress, bytes: Uint8Array): Promise<void>;
  subscribe(
    address: GattAddress,
    onValue: (bytes: Uint8Array) => void
  ): () => void;
  onDisconnected(handler: () => void): () => void;
}

export interface ScaleSession {
  start(onEvent: (event: ScaleEvent) => void): Promise<void>;
  setNutritionProfile?(profile: ScaleNutritionProfile | null): Promise<void>;
  queryPresets?(): Promise<ScalePreset[]>;
  setPresets?(presets: readonly ScalePreset[]): Promise<ScalePreset[]>;
  queryOfflineHistory?(sinceEpoch?: number): Promise<ScaleOfflineRecord[]>;
  stop(): Promise<void>;
}

export interface ScaleDriver {
  readonly id: string;
  readonly displayName: string;
  matches(advertisement: ScaleAdvertisement): boolean;
  extractMetadata?(
    advertisement: ScaleAdvertisement
  ): Readonly<Record<string, string>> | undefined;
  openSession(transport: ScaleTransport, paired?: PairedScale): ScaleSession;
}

export interface PairedScale {
  readonly driverId: string;
  readonly deviceId: string;
  readonly name: string;
  readonly driverMetadata?: Readonly<Record<string, string>>;
}
