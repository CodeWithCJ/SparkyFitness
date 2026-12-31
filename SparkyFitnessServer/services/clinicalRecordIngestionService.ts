import crypto from 'node:crypto';
import { v5 as uuidv5 } from 'uuid';
import { log } from '../config/logging.js';
import { describeError, publicErrorMessage } from '../utils/errors.js';
import measurementService from './measurementService.js';
import * as labResultRepository from '../models/labResultRepository.js';
import * as immunizationRepository from '../models/immunizationRepository.js';
import {
  isShotRecorded,
  type ImmunizationShot,
} from '../utils/immunizationSameShot.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import {
  parseClinicalRecordBuffer,
  type ClinicalRecordPackage,
  LOINC_TO_LAB_NAME,
  VITAL_SPECS,
} from './clinicalRecordParserService.js';
import type {
  ParsedLab,
  ClinicalImportPreviewResponse,
  ClinicalImportExecuteRequest,
  ClinicalImportExecuteResponse,
} from '@workspace/shared';
import {
  compareDays,
  findLabMarkerPreset,
  labMarkerAliasLookups,
  resolveLabMarkerAlias,
  todayInZone,
} from '@workspace/shared';

export type {
  ClinicalImportPreviewResponse,
  ClinicalImportExecuteRequest,
  ClinicalImportExecuteResponse,
};

const CLINICAL_IMPORT_UUID_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

function deriveLabsFingerprintRequestId(labs: ParsedLab[]): string {
  const canonical = labs
    .map(
      (l) =>
        `${l.markerName}|${l.entryDate}|${l.recordedAt}|${l.valueNumeric ?? ''}|${l.unit ?? ''}`
    )
    .sort()
    .join('\n');
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  return uuidv5(hash, CLINICAL_IMPORT_UUID_NAMESPACE);
}

function parseIsoOffsetMinutes(isoTimestamp: string): number | null {
  if (/Z$/i.test(isoTimestamp)) return 0;
  const m = isoTimestamp.match(/([+-])(\d{2}):(\d{2})$/);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (parseInt(m[2], 10) * 60 + parseInt(m[3], 10));
}

function buildDateGroupRequestId(
  baseRequestId: string,
  entryDate: string,
  chunkFingerprint: string
): string {
  return uuidv5(
    `${baseRequestId}_${entryDate}_${chunkFingerprint}`,
    CLINICAL_IMPORT_UUID_NAMESPACE
  );
}

/**
 * Previews the extracted contents of an uploaded C-CDA XML or Lucy .zip file.
 */
export function previewClinicalRecord(
  fileBuffer: Buffer,
  filename?: string,
  userTimezone?: string
): ClinicalImportPreviewResponse {
  const parsed: ClinicalRecordPackage = parseClinicalRecordBuffer(
    fileBuffer,
    filename,
    userTimezone
  );
  return {
    vitalsCount: parsed.vitals.length,
    labsCount: parsed.labs.length,
    immunizationsCount: parsed.immunizations.length,
    sourceDocuments: parsed.sourceDocuments,
    vitals: parsed.vitals,
    labs: parsed.labs,
    immunizations: parsed.immunizations,
  };
}

/**
 * Ingests reviewed vitals, labs and immunizations into SparkyFitness.
 */
export async function executeClinicalImport(
  userId: string,
  data: ClinicalImportExecuteRequest,
  authenticatedUserId?: string
): Promise<ClinicalImportExecuteResponse> {
  const actor = authenticatedUserId ?? userId;
  const sourceLabel = 'clinical_import';
  const errors: string[] = [];

  let vitalsImported = 0;
  let vitalsSkipped = 0;
  let labsImported = 0;
  let labsSkipped = 0;
  let labsDuplicateSkipped = 0;
  let immunizationsImported = 0;
  let immunizationsSkipped = 0;
  let immunizationsFutureSkipped = 0;
  let labReportId: string | undefined;

  // 1. Ingest vitals through measurementService.processHealthData
  if (data.vitals && data.vitals.length > 0) {
    const sortedVitals = [...data.vitals]
      .filter((v) => v.kind && Object.hasOwn(VITAL_SPECS, v.kind))
      .sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
    const healthDataArray = sortedVitals.map((v) => {
      const spec = VITAL_SPECS[v.kind as keyof typeof VITAL_SPECS];
      const offsetMinutes = parseIsoOffsetMinutes(v.recordedAt);
      return {
        type: spec.sparkyType,
        value: v.value,
        unit: spec.unit,
        date: v.isoDate,
        timestamp: v.recordedAt,
        ...(offsetMinutes !== null
          ? { record_utc_offset_minutes: offsetMinutes }
          : {}),
        source: sourceLabel,
      };
    });

    try {
      const result = await measurementService.processHealthData(
        healthDataArray,
        userId,
        actor
      );
      if (result) {
        vitalsImported = (result.processed || []).length;
        vitalsSkipped = (result.skipped || []).length;
        if (result.errors && result.errors.length > 0) {
          for (const err of result.errors) {
            errors.push(
              typeof err === 'string' ? err : err.error || JSON.stringify(err)
            );
          }
        }
      }
    } catch (err) {
      log(
        'error',
        `Error processing vitals during clinical record import: ${describeError(err)}`
      );
      errors.push(`Failed to process vitals: ${publicErrorMessage(err)}`);
    }
  }

  // 2. Ingest labs through labResultRepository.importLabReport
  if (data.labs && data.labs.length > 0) {
    // Only ingest labs with a valid entryDate and finite numeric value
    const validDateLabs = data.labs.filter((l) => Boolean(l.entryDate));
    const numericLabs = validDateLabs.filter(
      (l) =>
        typeof l.valueNumeric === 'number' && Number.isFinite(l.valueNumeric)
    );
    labsSkipped = data.labs.length - numericLabs.length;

    if (numericLabs.length > 0) {
      const resolvePreset = (lab: ParsedLab) => {
        const loincName =
          lab.loinc && Object.hasOwn(LOINC_TO_LAB_NAME, lab.loinc)
            ? LOINC_TO_LAB_NAME[lab.loinc]
            : undefined;
        return (
          (loincName ? findLabMarkerPreset(loincName) : undefined) ??
          findLabMarkerPreset(lab.markerName)
        );
      };
      const normUnit = (unit?: string | null) =>
        (unit ?? '').trim().toLowerCase();
      // Fasting Glucose and Glucose are one marker for the duplicate check:
      // older imports stored glucose results on the fasting one.
      const keyToken = (key: string) =>
        `key:${key === 'fasting_glucose' ? 'glucose' : key}`;
      const labSignature = (lab: ParsedLab) => {
        const preset = resolvePreset(lab);
        // Where the result will land: through the user's merges and names, as
        // importLabReport resolves it.
        const alias = resolveLabMarkerAlias(
          aliasLookups,
          lab.markerName,
          preset?.key
        );
        const markerToken = alias
          ? alias.marker_key
            ? keyToken(alias.marker_key)
            : `name:${customNameById.get(alias.custom_marker_id ?? '') ?? ''}`
          : preset
            ? keyToken(preset.key)
            : `name:${lab.markerName.trim().toLowerCase()}`;
        return `${markerToken}|${lab.entryDate}|${Number(lab.valueNumeric)}|${normUnit(lab.unit)}`;
      };

      const seenLabSignatures = new Set<string>();
      const sortedDates = numericLabs
        .map((l) => l.entryDate)
        .sort((a, b) => a.localeCompare(b));
      const [existingMarkers, existingResults] = await Promise.all([
        labResultRepository.listLabMarkers(userId, actor),
        labResultRepository.listLabResults(
          userId,
          {
            startDate: sortedDates[0],
            endDate: sortedDates[sortedDates.length - 1],
            limit: 5000,
          },
          actor
        ),
      ]);
      const existingAliases = await labResultRepository.listLabMarkerAliases(
        userId,
        actor
      );
      const existingNames = await labResultRepository.listLabMarkerNames(
        userId,
        actor
      );
      const aliasLookups = labMarkerAliasLookups(
        existingAliases || [],
        existingNames || []
      );
      const customNameById = new Map<string, string>(
        (existingMarkers || []).map((m) => [m.id, m.name.trim().toLowerCase()])
      );
      for (const r of existingResults || []) {
        if (r.value_numeric === null || r.value_numeric === undefined) {
          continue;
        }
        const markerToken = r.marker_key
          ? keyToken(r.marker_key)
          : r.custom_marker_id && customNameById.has(r.custom_marker_id)
            ? `name:${customNameById.get(r.custom_marker_id)}`
            : null;
        if (markerToken) {
          seenLabSignatures.add(
            `${markerToken}|${r.entry_date}|${Number(r.value_numeric)}|${normUnit(r.unit)}`
          );
        }
      }

      const dedupedLabs: ParsedLab[] = [];
      for (const lab of numericLabs) {
        const sig = labSignature(lab);
        if (seenLabSignatures.has(sig)) {
          labsSkipped += 1;
          labsDuplicateSkipped += 1;
          continue;
        }
        seenLabSignatures.add(sig);
        dedupedLabs.push(lab);
      }

      if (dedupedLabs.length > 0) {
        // Generate or use deterministic clientRequestId for idempotency
        const baseRequestId =
          data.clientRequestId || deriveLabsFingerprintRequestId(dedupedLabs);

        // Group labs by entryDate to preserve each lab's historical date
        const labsByDate = new Map<string, ParsedLab[]>();
        for (const lab of dedupedLabs) {
          const dateKey = lab.entryDate;
          const group = labsByDate.get(dateKey) || [];
          group.push(lab);
          labsByDate.set(dateKey, group);
        }

        for (const [entryDate, group] of labsByDate.entries()) {
          const MAX_RESULTS_PER_REPORT = 200;
          const totalChunks = Math.ceil(group.length / MAX_RESULTS_PER_REPORT);

          for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
            const chunk = group.slice(
              chunkIdx * MAX_RESULTS_PER_REPORT,
              (chunkIdx + 1) * MAX_RESULTS_PER_REPORT
            );
            const chunkFingerprint = deriveLabsFingerprintRequestId(chunk);
            const chunkRequestId =
              totalChunks === 1
                ? buildDateGroupRequestId(
                    baseRequestId,
                    entryDate,
                    chunkFingerprint
                  )
                : buildDateGroupRequestId(
                    baseRequestId,
                    `${entryDate}_part_${chunkIdx + 1}`,
                    chunkFingerprint
                  );

            const reportPayload = {
              client_request_id: chunkRequestId,
              lab_name: 'Clinical Health Record Import',
              entry_date: entryDate,
              results: chunk.map((l) => {
                const preset = resolvePreset(l);
                return {
                  marker_key: preset?.key ?? null,
                  marker_name: preset ? null : l.markerName,
                  value_numeric: l.valueNumeric!,
                  unit: l.unit ?? '',
                  ref_range_low: l.refRangeLow ?? null,
                  ref_range_high: l.refRangeHigh ?? null,
                };
              }),
            };

            try {
              const reportRes = await labResultRepository.importLabReport(
                userId,
                reportPayload,
                actor
              );
              if (reportRes && reportRes.report) {
                labReportId = reportRes.report.id;
                labsImported += (reportRes.results || []).length;
              }
            } catch (err) {
              log(
                'error',
                `Error importing lab report during clinical record import: ${describeError(err)}`
              );
              errors.push(
                `Failed to import lab report for ${entryDate}${totalChunks > 1 ? ` (part ${chunkIdx + 1})` : ''}: ${publicErrorMessage(err)}`
              );
            }
          }
        }
      }
    }
  }

  // 3. Immunizations: skip a vaccine already recorded that day (same shot: name, lot and dose not
  //    conflicting) and anything dated after the person's today, then save the rest
  //    together as imported records.
  if (data.immunizations && data.immunizations.length > 0) {
    try {
      const today = todayInZone(await loadUserTimezone(userId));
      const dates = data.immunizations
        .map((i) => i.administeredOn)
        .sort((a, b) => a.localeCompare(b));
      const existing = await immunizationRepository.listImmunizations(
        userId,
        {
          startDate: dates[0],
          endDate: dates[dates.length - 1],
          limit: 5000,
        },
        actor
      );
      const seen: ImmunizationShot[] = [...existing];
      const fresh = [];
      for (const item of data.immunizations) {
        const shot: ImmunizationShot = {
          vaccine_name: item.vaccineName,
          administered_on: item.administeredOn,
          dose_number: item.doseNumber ?? null,
          lot_number: item.lotNumber ?? null,
        };
        if (compareDays(item.administeredOn, today) > 0) {
          immunizationsFutureSkipped += 1;
          continue;
        }
        if (isShotRecorded(seen, shot)) {
          immunizationsSkipped += 1;
          continue;
        }
        seen.push(shot);
        fresh.push({
          vaccine_name: item.vaccineName,
          vaccine_code: item.vaccineCode ?? null,
          administered_on: item.administeredOn,
          dose_number: item.doseNumber ?? null,
          lot_number: item.lotNumber ?? null,
          administered_by: item.administeredBy ?? null,
          site: item.site ?? null,
        });
      }
      if (fresh.length > 0) {
        immunizationsImported =
          await immunizationRepository.importImmunizations(
            userId,
            fresh,
            actor
          );
      }
    } catch (err) {
      log(
        'error',
        `Error importing immunizations during clinical record import: ${describeError(err)}`
      );
      errors.push(`Failed to import immunizations: ${publicErrorMessage(err)}`);
    }
  }

  return {
    vitalsImported,
    vitalsSkipped,
    labsImported,
    labsSkipped,
    labsDuplicateSkipped,
    immunizationsImported,
    immunizationsSkipped,
    immunizationsFutureSkipped,
    labReportId,
    errors,
  };
}
