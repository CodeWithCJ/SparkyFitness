jest.mock('@kingstinct/react-native-healthkit', () => ({
  queryMedications: jest.fn(),
  queryMedicationEvents: jest.fn(),
  requestPerObjectReadAuthorization: jest.fn(),
}));

jest.mock('../../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

jest.mock('../../../src/utils/iosVersion', () => ({
  iosMajorVersion: jest.fn(() => 26),
  MEDICATION_SYNC_MIN_IOS_MAJOR: 26,
}));

import {
  queryMedicationEvents,
  queryMedications,
  requestPerObjectReadAuthorization,
} from '@kingstinct/react-native-healthkit';
import { iosMajorVersion } from '../../../src/utils/iosVersion';
import { addLocalDays } from '../../../src/utils/syncUtils';
import {
  probeEarliestMedicationDose,
  readMedicationSyncRecords,
  requestMedicationReadAuthorization,
  supportsMedicationSync,
} from '../../../src/services/healthkit/medications';

const mockQueryMedications = queryMedications as jest.Mock;
const mockQueryEvents = queryMedicationEvents as jest.Mock;
const mockRequestPerObject = requestPerObjectReadAuthorization as jest.Mock;
const mockIosMajor = iosMajorVersion as jest.Mock;

const start = new Date('2026-12-13T00:00:00.000Z');
const end = new Date('2026-12-14T00:00:00.000Z');

beforeEach(() => {
  jest.clearAllMocks();
  mockIosMajor.mockReturnValue(26);
  mockQueryMedications.mockResolvedValue([]);
  mockQueryEvents.mockResolvedValue([]);
  mockRequestPerObject.mockResolvedValue(undefined);
});

describe('supportsMedicationSync', () => {
  it('needs iOS 26', () => {
    mockIosMajor.mockReturnValue(25);
    expect(supportsMedicationSync()).toBe(false);
    mockIosMajor.mockReturnValue(26);
    expect(supportsMedicationSync()).toBe(true);
  });

  it('reads nothing on an older iOS', async () => {
    mockIosMajor.mockReturnValue(25);
    await expect(readMedicationSyncRecords(start, end)).resolves.toEqual([]);
    expect(mockQueryMedications).not.toHaveBeenCalled();
  });
});

describe('readMedicationSyncRecords', () => {
  it('maps an Apple medication with its RxNorm code and archive state', async () => {
    mockQueryMedications.mockResolvedValue([
      {
        isArchived: false,
        hasSchedule: true,
        nickname: 'Metformin',
        medication: {
          identifier: 'concept-1',
          displayText: 'Metformin 500 MG Oral Tablet',
          generalForm: 'tablet',
          relatedCodings: [
            {
              system: 'http://www.nlm.nih.gov/research/umls/rxnorm',
              code: '861007',
            },
          ],
        },
      },
    ]);

    const [record] = await readMedicationSyncRecords(start, end);

    expect(record).toEqual({
      kind: 'medication',
      source_id: 'concept-1',
      name: 'Metformin 500 MG Oral Tablet',
      nickname: 'Metformin',
      general_form: 'tablet',
      rxnorm_rxcui: '861007',
      has_schedule: true,
      is_archived: false,
    });
  });

  it('drops a medication without a concept id or display text', async () => {
    mockQueryMedications.mockResolvedValue([
      { medication: { identifier: 'concept-1' } },
      { medication: { displayText: 'No id' } },
    ]);

    await expect(readMedicationSyncRecords(start, end)).resolves.toEqual([]);
  });

  it('maps a taken scheduled dose with its scheduled day and timezone', async () => {
    mockQueryEvents.mockResolvedValue([
      {
        uuid: 'dose-1',
        medicationConceptIdentifier: 'concept-1',
        medicationDisplayText: 'Metformin',
        scheduleType: 2,
        logStatus: 4,
        scheduledDate: new Date('2026-12-13T08:00:00.000Z'),
        doseQuantity: 1,
        unit: 'tablet',
        startDate: new Date('2026-12-13T08:03:00.000Z'),
        metadata: { HKTimeZone: 'Europe/Berlin' },
      },
    ]);

    const [record] = await readMedicationSyncRecords(start, end);

    expect(record).toEqual({
      kind: 'dose',
      source_id: 'dose-1',
      medication_source_id: 'concept-1',
      medication_name: 'Metformin',
      log_status: 'taken',
      schedule_type: 'scheduled',
      scheduled_for: '2026-12-13T08:00:00.000Z',
      taken_at: '2026-12-13T08:03:00.000Z',
      dose_quantity: 1,
      dose_unit: 'tablet',
      timestamp: '2026-12-13T08:00:00.000Z',
      record_timezone: 'Europe/Berlin',
    });
  });

  it('maps an as-needed dose and the not_logged (undone) status', async () => {
    mockQueryEvents.mockResolvedValue([
      {
        uuid: 'dose-2',
        medicationConceptIdentifier: 'concept-1',
        scheduleType: 1,
        logStatus: 6,
        startDate: new Date('2026-12-13T09:00:00.000Z'),
      },
    ]);

    const [record] = await readMedicationSyncRecords(start, end);

    expect(record).toMatchObject({
      log_status: 'not_logged',
      schedule_type: 'as_needed',
      scheduled_for: null,
      timestamp: '2026-12-13T09:00:00.000Z',
      dose_quantity: null,
    });
  });

  it('skips a dose event without an id, concept or start time', async () => {
    mockQueryEvents.mockResolvedValue([
      { medicationConceptIdentifier: 'concept-1' },
      { uuid: 'dose-1', medicationConceptIdentifier: 'concept-1' },
    ]);

    await expect(readMedicationSyncRecords(start, end)).resolves.toEqual([]);
  });
});

describe('requestMedicationReadAuthorization', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).FORCE_HEALTHKIT_ON_SIM = true;
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).FORCE_HEALTHKIT_ON_SIM;
  });

  it('asks for the medication type on its own', async () => {
    await expect(requestMedicationReadAuthorization()).resolves.toBe(true);
    expect(mockRequestPerObject).toHaveBeenCalledWith(
      'HKUserAnnotatedMedicationTypeIdentifier'
    );
  });

  it('never throws when the grant fails', async () => {
    mockRequestPerObject.mockRejectedValue(new Error('not available'));
    await expect(requestMedicationReadAuthorization()).resolves.toBe(false);
  });

  it('does not ask below iOS 26', async () => {
    mockIosMajor.mockReturnValue(25);
    await expect(requestMedicationReadAuthorization()).resolves.toBe(false);
    expect(mockRequestPerObject).not.toHaveBeenCalled();
  });
});

describe('probeEarliestMedicationDose', () => {
  it('returns the first dose event time', async () => {
    mockQueryEvents.mockResolvedValue([
      { startDate: new Date('2024-02-01T10:00:00.000Z') },
    ]);
    await expect(probeEarliestMedicationDose(end)).resolves.toEqual(
      new Date('2024-02-01T10:00:00.000Z')
    );
  });

  it('returns null with no dose events and no medications', async () => {
    await expect(probeEarliestMedicationDose(end)).resolves.toBeNull();
  });

  it('returns a floor one day back when the list has medications but no doses', async () => {
    mockQueryMedications.mockResolvedValue([
      {
        medication: {
          identifier: 'concept-1',
          displayText: 'Metformin',
          generalForm: 'tablet',
        },
      },
    ]);

    await expect(probeEarliestMedicationDose(end)).resolves.toEqual(
      addLocalDays(end, -1)
    );
  });
});
