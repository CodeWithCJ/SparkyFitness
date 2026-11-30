import crypto from 'node:crypto';
import { v5 as uuidv5 } from 'uuid';
import measurementService from './measurementService.js';
import * as labResultRepository from '../models/labResultRepository.js';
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
import { findLabMarkerPreset } from '@workspace/shared';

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

function buildDateGroupRequestId(
  baseRequestId: string,
  entryDate: string
): string {
  return uuidv5(
    `${baseRequestId}_${entryDate}`,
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
    sourceDocuments: parsed.sourceDocuments,
    vitals: parsed.vitals,
    labs: parsed.labs,
  };
}

/**
 * Ingests reviewed vitals and labs into SparkyFitness.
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
  let labReportId: string | undefined;

  // 1. Ingest vitals through measurementService.processHealthData
  if (data.vitals && data.vitals.length > 0) {
    const healthDataArray = data.vitals
      .filter((v) => v.kind && v.kind in VITAL_SPECS)
      .map((v) => {
        const spec = VITAL_SPECS[v.kind as keyof typeof VITAL_SPECS];
        return {
          type: spec.sparkyType,
          value: v.value,
          unit: spec.unit,
          date: v.isoDate,
          timestamp: v.recordedAt,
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
      errors.push(
        `Failed to process vitals: ${err instanceof Error ? err.message : String(err)}`
      );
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
        const loincName = lab.loinc ? LOINC_TO_LAB_NAME[lab.loinc] : undefined;
        return (
          (loincName ? findLabMarkerPreset(loincName) : undefined) ??
          findLabMarkerPreset(lab.markerName)
        );
      };
      const normUnit = (unit?: string | null) =>
        (unit ?? '').trim().toLowerCase();
      const labSignature = (lab: ParsedLab) => {
        const preset = resolvePreset(lab);
        const markerToken = preset
          ? `key:${preset.key}`
          : `name:${lab.markerName.trim().toLowerCase()}`;
        return `${markerToken}|${lab.entryDate}|${Number(lab.valueNumeric)}|${normUnit(lab.unit)}`;
      };

      const seenLabSignatures = new Set<string>();
      if (
        typeof labResultRepository.listLabResults === 'function' &&
        typeof labResultRepository.listLabMarkers === 'function'
      ) {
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
        const customNameById = new Map<string, string>(
          (existingMarkers || []).map((m) => [
            m.id,
            m.name.trim().toLowerCase(),
          ])
        );
        for (const r of existingResults || []) {
          if (r.value_numeric === null || r.value_numeric === undefined) {
            continue;
          }
          const markerToken = r.marker_key
            ? `key:${r.marker_key}`
            : r.custom_marker_id && customNameById.has(r.custom_marker_id)
              ? `name:${customNameById.get(r.custom_marker_id)}`
              : null;
          if (markerToken) {
            seenLabSignatures.add(
              `${markerToken}|${r.entry_date}|${Number(r.value_numeric)}|${normUnit(r.unit)}`
            );
          }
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
            const chunkRequestId =
              totalChunks === 1
                ? buildDateGroupRequestId(baseRequestId, entryDate)
                : buildDateGroupRequestId(
                    baseRequestId,
                    `${entryDate}_part_${chunkIdx + 1}`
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
              errors.push(
                `Failed to import lab report for ${entryDate}${totalChunks > 1 ? ` (part ${chunkIdx + 1})` : ''}: ${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
      }
    }
  }

  return {
    vitalsImported,
    vitalsSkipped,
    labsImported,
    labsSkipped,
    labsDuplicateSkipped,
    labReportId,
    errors,
  };
}
