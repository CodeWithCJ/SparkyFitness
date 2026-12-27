import { z } from 'zod/v4';

// Huawei's responses, parsed loosely: only the fields read here are named, and
// everything else is kept so the stored raw record stays complete.

const fieldValueSchema = z.looseObject({
  fieldName: z.string(),
  integerValue: z.coerce.number().nullish(),
  floatValue: z.coerce.number().nullish(),
});

export const samplePointSchema = z.looseObject({
  // Nanoseconds in sample sets, milliseconds in lap lists.
  startTime: z.coerce.number().nullish(),
  endTime: z.coerce.number().nullish(),
  dataTypeName: z.string().nullish(),
  value: z.array(fieldValueSchema).nullish(),
});

export const dailyGroupSchema = z.looseObject({
  startTime: z.coerce.number(),
  sampleSet: z
    .array(z.looseObject({ samplePoints: z.array(z.unknown()).nullish() }))
    .nullish(),
});

export const sectionSchema = z.looseObject({
  startTime: z.coerce.number(),
  endTime: z.coerce.number(),
  sectionDataList: z.array(z.unknown()).nullish(),
});

export const activityRecordSchema = z.looseObject({
  id: z.coerce.string().min(1),
  activityType: z.coerce.number().int(),
  startTime: z.coerce.number().positive(),
  endTime: z.coerce.number().nullish(),
  activeTime: z.coerce.number().nullish(),
  duplicate: z.coerce.number().nullish(),
  abnormal: z.coerce.number().nullish(),
  activitySummary: z
    .looseObject({
      dataSummary: z.array(z.unknown()).nullish(),
      sectionSummary: z.array(z.unknown()).nullish(),
      performanceSummary: z.looseObject({}).nullish(),
    })
    .nullish(),
  details: z.array(z.unknown()).nullish(),
});

export type HuaweiSamplePoint = z.infer<typeof samplePointSchema>;
export type HuaweiActivityRecord = z.infer<typeof activityRecordSchema>;

/** The number a sample point carries under `fieldName`, if it has one. */
export function fieldNumber(
  point: HuaweiSamplePoint | undefined,
  fieldName: string
): number | null {
  const field = point?.value?.find((item) => item.fieldName === fieldName);
  const value = field?.floatValue ?? field?.integerValue;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
