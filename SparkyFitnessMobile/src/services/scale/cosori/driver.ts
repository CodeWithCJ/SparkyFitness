import { addLog } from '../../LogService';
import type {
  PairedScale,
  ScaleAdvertisement,
  ScaleDriver,
} from '../ScaleDriver';
import {
  COSORI_SERVICE_UUID,
  extractMacFromManufacturerData,
  isMacAddress,
} from './codec';
import { createCosoriSession } from './session';

function resolveMacAddress(paired?: PairedScale): string | null {
  const fromMeta = paired?.driverMetadata?.macAddress;
  if (fromMeta && isMacAddress(fromMeta)) return fromMeta.toUpperCase();
  const fromId = paired?.deviceId;
  if (fromId && isMacAddress(fromId)) return fromId.toUpperCase();
  return null;
}

export const cosoriDriver: ScaleDriver = {
  id: 'cosori-vsv3',
  displayName: 'Cosori Nutrition Scale',
  matches: (advertisement: ScaleAdvertisement) => {
    const name = (advertisement.name ?? '').toLowerCase();
    const hasService = advertisement.serviceUuids.some(
      (uuid) => uuid.toLowerCase() === COSORI_SERVICE_UUID
    );
    if (name.includes('cosori') && hasService) return true;
    const mac = extractMacFromManufacturerData(advertisement.manufacturerData);
    return name.includes('cosori') && mac !== null;
  },
  extractMetadata: (advertisement: ScaleAdvertisement) => {
    const mac =
      extractMacFromManufacturerData(advertisement.manufacturerData) ??
      (isMacAddress(advertisement.deviceId)
        ? advertisement.deviceId.toUpperCase()
        : null);
    return mac ? { macAddress: mac } : undefined;
  },
  openSession: (transport, paired) => {
    const macAddress = resolveMacAddress(paired);
    if (!macAddress) {
      throw new Error(
        'Scale MAC address is missing; please re-pair the scale while it is awake.'
      );
    }
    return createCosoriSession(transport, {
      macAddress,
      onDiagnostic: (message) => {
        void addLog(`[scale] ${message}`, 'DEBUG');
      },
    });
  },
};
