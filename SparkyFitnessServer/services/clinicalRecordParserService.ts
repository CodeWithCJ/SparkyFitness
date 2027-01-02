import { createHash } from 'node:crypto';
import { parseZipArchive } from '../utils/zipUtils.js';
import {
  parseXml,
  type XmlNode,
  type XmlElementBudget,
  findDescendantsByLocalName,
  findFirstChildByLocalName,
  findChildrenByLocalName,
  getElementText,
} from '../utils/xmlParser.js';

import {
  BLOOD_PRESSURE_CATEGORIES,
  type ParsedVital,
  type ParsedLab,
  type ParsedImmunization,
} from '@workspace/shared';

export type { ParsedVital, ParsedLab, ParsedImmunization };

export interface ClinicalRecordPackage {
  vitals: ParsedVital[];
  labs: ParsedLab[];
  immunizations: ParsedImmunization[];
  sourceDocuments: string[];
}

export const LOINC_TO_VITAL_KIND: Record<string, ParsedVital['kind']> = {
  '8480-6': 'systolic',
  '8462-4': 'diastolic',
  '8867-4': 'heart_rate',
  '29463-7': 'weight',
  '3141-9': 'weight',
  '8302-2': 'height',
  '59408-5': 'spo2',
  '2708-6': 'spo2',
  '8310-5': 'temperature',
};

export const LOINC_TO_LAB_NAME: Record<string, string> = {
  '2951-2': 'Sodium',
  '2823-3': 'Potassium',
  '2075-0': 'Chloride',
  '2028-9': 'Bicarbonate (CO2)',
  '2160-0': 'Creatinine',
  '3094-0': 'BUN',
  '17861-6': 'Calcium',
  '2345-7': 'Glucose',
  '4548-4': 'HbA1c',
  '6690-2': 'White Blood Cells',
  '789-8': 'Red Blood Cells',
  '718-7': 'Hemoglobin',
  '4544-3': 'Hematocrit',
  '787-2': 'MCV',
  '785-6': 'MCH',
  '786-4': 'MCHC',
  '788-0': 'RDW',
  '777-3': 'Platelets',
  '32623-1': 'MPV',
  '770-8': '% Neutrophils',
  '736-9': '% Lymphocytes',
  '5905-5': '% Monocytes',
  '711-2': '% Eosinophils',
  '704-7': '% Basophils',
  '751-8': 'Neutrophils',
  '731-0': 'Lymphocytes',
  '742-7': 'Monocytes',
  '713-8': 'Eosinophils',
  '706-2': 'Abs Basophils',
  '2093-3': 'Total Cholesterol',
  '2571-8': 'Triglycerides',
  '13457-7': 'LDL Cholesterol',
  '2085-9': 'HDL Cholesterol',
  '13458-5': 'VLDL Cholesterol',
  '1751-7': 'Albumin',
  '2885-2': 'Total Protein',
  '10834-0': 'Globulin',
  '1759-0': 'Albumin/Globulin Ratio',
  '1920-8': 'AST',
  '1742-6': 'ALT',
  '6768-6': 'Alkaline Phosphatase',
  '1975-2': 'Total Bilirubin',
  '1968-7': 'Direct Bilirubin',
  '3016-3': 'TSH',
  '2276-4': 'Ferritin',
  '2132-9': 'Vitamin B12',
  '1989-3': 'Vitamin D (25-OH)',
  '33914-3': 'eGFR',
  '48642-3': 'eGFR',
  '19123-9': 'Magnesium',
  '2777-1': 'Phosphorus',
  '3084-1': 'Uric Acid',
  '2324-2': 'GGT',
  '3024-7': 'Free T4',
  '3051-0': 'Free T3',
  '2498-4': 'Iron',
  '2500-7': 'TIBC',
  '2502-3': 'Transferrin Saturation',
  '2284-8': 'Folate',
  '30522-7': 'hs-CRP',
  '1988-5': 'hs-CRP',
  '4537-7': 'ESR',
  '2857-1': 'PSA',
  '77348-1': 'Tacrolimus',
  '11277-1': 'Protein, Urine',
  '2161-8': 'Creatinine, Urine',
  '33037-3': 'eCrCl (Rx) - Adults',
};

const IGNORED_LAB_NAMES = new Set([
  'units',
  'procedure only',
  'specimen receive',
  'annotation comment',
  'unsuccessful attempt',
  'lab interpretation',
  'fasting status',
  'order panel',
  'panel',
  'collection',
]);

export const VITAL_SPECS = {
  systolic: {
    sparkyType: BLOOD_PRESSURE_CATEGORIES.systolic,
    unit: 'mmHg',
    min: 40,
    max: 300,
    decimals: 0,
  },
  diastolic: {
    sparkyType: BLOOD_PRESSURE_CATEGORIES.diastolic,
    unit: 'mmHg',
    min: 20,
    max: 200,
    decimals: 0,
  },
  heart_rate: {
    sparkyType: 'heart_rate',
    unit: 'bpm',
    min: 20,
    max: 300,
    decimals: 0,
  },
  weight: { sparkyType: 'weight', unit: 'kg', min: 0.5, max: 500, decimals: 2 },
  height: { sparkyType: 'height', unit: 'cm', min: 20, max: 275, decimals: 1 },
  spo2: {
    sparkyType: 'blood_oxygen_saturation',
    unit: '%',
    min: 50,
    max: 100,
    decimals: 0,
  },
  temperature: {
    sparkyType: 'body_temperature',
    unit: 'celsius',
    min: 25,
    max: 45,
    decimals: 1,
  },
} as const;

const WEIGHT_FACTORS: Record<string, number> = {
  kg: 1.0,
  kgs: 1.0,
  kilogram: 1.0,
  kilograms: 1.0,
  g: 0.001,
  gram: 0.001,
  grams: 0.001,
  '[lb_av]': 0.45359237,
  '[lb]': 0.45359237,
  lb: 0.45359237,
  lbs: 0.45359237,
  pound: 0.45359237,
  pounds: 0.45359237,
  '[oz_av]': 0.028349523125,
  oz: 0.028349523125,
  ounce: 0.028349523125,
  ounces: 0.028349523125,
};

const HEIGHT_FACTORS: Record<string, number> = {
  cm: 1.0,
  centimeter: 1.0,
  centimeters: 1.0,
  m: 100.0,
  meter: 100.0,
  meters: 100.0,
  mm: 0.1,
  '[in_i]': 2.54,
  '[in_us]': 2.54,
  in: 2.54,
  inch: 2.54,
  inches: 2.54,
  '[ft_i]': 30.48,
  ft: 30.48,
  feet: 30.48,
};

export function normalizeVitalValue(
  kind: ParsedVital['kind'],
  value: number,
  unit?: string
): number | null {
  const normUnit = (unit || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace('°', 'deg')
    .replace(/\.+$/, '');
  let canon: number = value;

  switch (kind) {
    case 'weight': {
      if (!normUnit || !Object.hasOwn(WEIGHT_FACTORS, normUnit)) {
        return null;
      }
      const factor = WEIGHT_FACTORS[normUnit];
      canon = value * factor;
      break;
    }
    case 'height': {
      if (!normUnit || !Object.hasOwn(HEIGHT_FACTORS, normUnit)) {
        return null;
      }
      const factor = HEIGHT_FACTORS[normUnit];
      canon = value * factor;
      break;
    }
    case 'temperature': {
      if (
        ['[degf]', 'degf', 'f', 'fahrenheit'].includes(normUnit) ||
        (!normUnit && value > 55)
      ) {
        canon = ((value - 32) * 5) / 9;
      }
      break;
    }
    case 'systolic':
    case 'diastolic':
    case 'heart_rate':
    case 'spo2':
    default:
      canon = value;
      break;
  }

  const spec = VITAL_SPECS[kind];
  if (!Number.isFinite(canon) || canon < spec.min || canon > spec.max) {
    return null;
  }
  return Number(canon.toFixed(spec.decimals));
}

function getIsoOffsetForDate(date: Date, tz: string): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'longOffset',
    });
    const parts = formatter.formatToParts(date);
    const tzPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    if (tzPart === 'GMT') return '+00:00';
    if (tzPart) {
      const m = tzPart.match(/GMT([+-]\d{2}):?(\d{2})/);
      if (m) return `${m[1]}:${m[2]}`;
    }
  } catch {
    // Fall back to Z
  }
  return 'Z';
}

export function parseHl7Timestamp(
  raw?: string,
  defaultTzOrOffset?: string
): { isoDate: string; recordedAt: string } | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  // Anchored HL7 timestamp: YYYYMMDD[HH[MM[SS[.S+]]]][Z|[+-]HH[:]?MM]
  const hl7Match = cleaned.match(
    /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(?:(\d{2})(?:(\d{2})(?:\.\d+)?)?)?)?(?:(Z)|([+-]\d{2}):?(\d{2}))?$/i
  );
  if (!hl7Match) return null;

  const year = parseInt(hl7Match[1], 10);
  const month = parseInt(hl7Match[2], 10);
  const day = parseInt(hl7Match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Validate real calendar date
  const testDate = new Date(Date.UTC(year, month - 1, day));
  if (
    testDate.getUTCFullYear() !== year ||
    testDate.getUTCMonth() !== month - 1 ||
    testDate.getUTCDate() !== day
  ) {
    return null;
  }

  const isoDate = `${hl7Match[1]}-${hl7Match[2]}-${hl7Match[3]}`;

  let hours = '00';
  let minutes = '00';
  let seconds = '00';

  if (hl7Match[4]) {
    const h = parseInt(hl7Match[4], 10);
    const m = hl7Match[5] ? parseInt(hl7Match[5], 10) : 0;
    const s = hl7Match[6] ? parseInt(hl7Match[6], 10) : 0;
    // Explicitly provided time components must be within valid bounds
    if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) {
      return null;
    }
    hours = hl7Match[4];
    minutes = hl7Match[5] || '00';
    seconds = hl7Match[6] || '00';
  }

  let recordedAt: string;
  if (hl7Match[7]) {
    recordedAt = `${isoDate}T${hours}:${minutes}:${seconds}Z`;
  } else if (hl7Match[8] && hl7Match[9]) {
    const offH = parseInt(hl7Match[8].slice(1), 10);
    const offM = parseInt(hl7Match[9], 10);
    if (offH > 14 || offM > 59) {
      return null;
    }
    const sign = hl7Match[8].startsWith('+') ? '+' : '-';
    const offHours = hl7Match[8].slice(1);
    const offMins = hl7Match[9];
    recordedAt = `${isoDate}T${hours}:${minutes}:${seconds}${sign}${offHours}:${offMins}`;
  } else if (defaultTzOrOffset) {
    if (/^[+-]\d{2}:?\d{2}$/.test(defaultTzOrOffset)) {
      const sign = defaultTzOrOffset.startsWith('+') ? '+' : '-';
      const cleanOffset = defaultTzOrOffset.replace(':', '');
      recordedAt = `${isoDate}T${hours}:${minutes}:${seconds}${sign}${cleanOffset.slice(1, 3)}:${cleanOffset.slice(3, 5)}`;
    } else {
      const offset = getIsoOffsetForDate(
        new Date(
          Date.UTC(
            year,
            month - 1,
            day,
            parseInt(hours, 10),
            parseInt(minutes, 10)
          )
        ),
        defaultTzOrOffset
      );
      recordedAt = `${isoDate}T${hours}:${minutes}:${seconds}${offset}`;
    }
  } else {
    recordedAt = `${isoDate}T${hours}:${minutes}:${seconds}Z`;
  }

  // Verify that recordedAt is a parseable, valid ISO date
  const parsedInstant = Date.parse(recordedAt);
  if (isNaN(parsedInstant)) {
    return null;
  }

  return { isoDate, recordedAt };
}

function findSectionObservations(
  sectionNode: XmlNode
): Array<{ obs: XmlNode; fallbackTimeVal: string }> {
  const result: Array<{ obs: XmlNode; fallbackTimeVal: string }> = [];
  function walk(curr: XmlNode, inheritedTimeVal: string) {
    for (const child of curr.children) {
      const local = child.localName.toLowerCase();
      if (local === 'section') continue;
      let nextTimeVal = inheritedTimeVal;
      if (local === 'organizer') {
        const orgEffTime = findFirstChildByLocalName(child, 'effectiveTime');
        const orgVal =
          orgEffTime?.attributes['value'] ||
          findFirstChildByLocalName(orgEffTime || child, 'low')?.attributes[
            'value'
          ] ||
          '';
        if (orgVal) nextTimeVal = orgVal;
      }
      if (local === 'observation') {
        result.push({ obs: child, fallbackTimeVal: nextTimeVal });
      }
      walk(child, nextTimeVal);
    }
  }
  walk(sectionNode, '');
  return result;
}

const CVX_CODE_SYSTEM = '2.16.840.1.113883.12.292';
/** C-CDA template for one Immunization Activity entry. */
const IMMUNIZATION_ACTIVITY_TEMPLATE = '2.16.840.1.113883.10.20.22.4.52';
/** LOINC "Dose number" observation inside an immunization activity. */
const DOSE_NUMBER_LOINC = '30973-2';

/**
 * The nodes of one local name inside a section, not looking into a nested
 * section and not into a node already found (an immunization activity's own
 * entry relationships are read from the node itself).
 */
function findSectionNodes(sectionNode: XmlNode, localName: string): XmlNode[] {
  const wanted = localName.toLowerCase();
  const result: XmlNode[] = [];
  function walk(curr: XmlNode) {
    for (const child of curr.children) {
      const local = child.localName.toLowerCase();
      if (local === 'section') continue;
      if (local === wanted) {
        result.push(child);
        continue;
      }
      walk(child);
    }
  }
  walk(sectionNode);
  return result;
}

/**
 * The text of every narrative element that carries an ID (`<content ID="x">`),
 * which an entry's `<reference value="#x"/>` points to. A document may write a
 * vaccine's name only as such a pointer, with no display name on its code.
 */
function narrativeTextById(root: XmlNode): Map<string, string> {
  const byId = new Map<string, string>();
  const stack: XmlNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as XmlNode;
    const id = node.attributes['ID'] || node.attributes['id'];
    if (id && node.localName.toLowerCase() !== 'id') {
      const text = getElementText(node).replace(/\s+/g, ' ').trim();
      if (text !== '' && !byId.has(id)) byId.set(id, text);
    }
    for (const child of node.children) stack.push(child);
  }
  return byId;
}

/** The text an `originalText` holds, or the narrative it points to. */
function originalTextOf(
  node: XmlNode | undefined,
  narrative: ReadonlyMap<string, string>
): string {
  const original = node && findFirstChildByLocalName(node, 'originalText');
  if (!original) return '';
  const direct = getElementText(original).replace(/\s+/g, ' ').trim();
  if (direct !== '') return direct;
  const pointer = findFirstChildByLocalName(original, 'reference')?.attributes[
    'value'
  ];
  return pointer?.startsWith('#')
    ? (narrative.get(pointer.slice(1)) ?? '')
    : '';
}

const trimmedText = (node?: XmlNode): string =>
  node ? getElementText(node).replace(/\s+/g, ' ').trim() : '';

const clip = (value: string, max: number): string | undefined => {
  const text = value.trim().slice(0, max).trim();
  return text === '' ? undefined : text;
};

function personName(nameNode?: XmlNode): string {
  if (!nameNode) return '';
  const parts = [
    ...findChildrenByLocalName(nameNode, 'prefix'),
    ...findChildrenByLocalName(nameNode, 'given'),
    ...findChildrenByLocalName(nameNode, 'family'),
  ].map((part) => trimmedText(part));
  const joined = parts.filter(Boolean).join(' ');
  return joined !== '' ? joined : trimmedText(nameNode);
}

/**
 * One C-CDA Immunization Activity (a completed substanceAdministration) as a
 * vaccine record. Returns null for one that was refused or never given, has no
 * readable name, or has no usable date. The date is the calendar day as
 * written, so no time zone moves it.
 */
function parseImmunizationActivity(
  node: XmlNode,
  defaultTzOrOffset: string | undefined,
  narrative: ReadonlyMap<string, string>
): ParsedImmunization | null {
  if (node.attributes['negationInd'] === 'true') return null;
  const mood = node.attributes['moodCode'];
  if (mood && mood.toUpperCase() !== 'EVN') return null;
  const status = findFirstChildByLocalName(node, 'statusCode')?.attributes[
    'code'
  ];
  if (status && status.toLowerCase() !== 'completed') return null;

  const effective = findFirstChildByLocalName(node, 'effectiveTime');
  const rawDate =
    effective?.attributes['value'] ||
    (effective &&
      findFirstChildByLocalName(effective, 'low')?.attributes['value']) ||
    (effective &&
      findFirstChildByLocalName(effective, 'center')?.attributes['value']) ||
    '';
  const parsedTime = parseHl7Timestamp(rawDate, defaultTzOrOffset);
  if (!parsedTime) return null;

  const material = findDescendantsByLocalName(node, 'manufacturedMaterial')[0];
  if (!material) return null;
  const codeNode = findFirstChildByLocalName(material, 'code');
  const translations = codeNode
    ? findChildrenByLocalName(codeNode, 'translation')
    : [];
  const isCvx = (n?: XmlNode) =>
    n?.attributes['codeSystem'] === CVX_CODE_SYSTEM ||
    /cvx/i.test(n?.attributes['codeSystemName'] ?? '');
  const cvxNode = [codeNode, ...translations].find(
    (n) => isCvx(n) && n?.attributes['code']
  );

  const name =
    codeNode?.attributes['displayName'] ||
    originalTextOf(codeNode, narrative) ||
    translations.find((t) => t.attributes['displayName'])?.attributes[
      'displayName'
    ] ||
    translations
      .map((t) => originalTextOf(t, narrative))
      .find((text) => text !== '') ||
    trimmedText(findFirstChildByLocalName(material, 'name'));
  const vaccineName = clip(name ?? '', 200);
  if (!vaccineName) return null;

  const asDose = (raw: string | undefined): number | undefined => {
    const value = Number(raw);
    return Number.isInteger(value) && value >= 1 && value <= 20
      ? value
      : undefined;
  };
  let doseNumber: number | undefined;
  let seriesNumber: number | undefined;
  for (const relation of findChildrenByLocalName(node, 'entryRelationship')) {
    // The administration's order in its series: entryRelationship/sequenceNumber.
    const sequence = asDose(
      findFirstChildByLocalName(relation, 'sequenceNumber')?.attributes['value']
    );
    if (sequence !== undefined) seriesNumber = sequence;
    for (const obs of findDescendantsByLocalName(relation, 'observation')) {
      if (
        findFirstChildByLocalName(obs, 'code')?.attributes['code'] !==
        DOSE_NUMBER_LOINC
      ) {
        continue;
      }
      const dose = asDose(
        findFirstChildByLocalName(obs, 'value')?.attributes['value']
      );
      if (dose !== undefined) doseNumber = dose;
    }
  }
  // The LOINC dose observation wins; the series number fills in when absent.
  doseNumber ??= seriesNumber;

  const performer = findChildrenByLocalName(node, 'performer')[0];
  const organization = performer
    ? findDescendantsByLocalName(performer, 'representedOrganization')[0]
    : undefined;
  const person = performer
    ? findDescendantsByLocalName(performer, 'assignedPerson')[0]
    : undefined;
  const administeredBy =
    trimmedText(
      organization && findFirstChildByLocalName(organization, 'name')
    ) || personName(person && findFirstChildByLocalName(person, 'name'));

  return {
    vaccineName,
    vaccineCode: clip(cvxNode?.attributes['code'] ?? '', 40),
    administeredOn: parsedTime.isoDate,
    doseNumber,
    lotNumber: clip(
      trimmedText(findDescendantsByLocalName(node, 'lotNumberText')[0]),
      80
    ),
    administeredBy: clip(administeredBy, 200),
    site: clip(
      findFirstChildByLocalName(node, 'approachSiteCode')?.attributes[
        'displayName'
      ] ?? '',
      80
    ),
  };
}

// Keep raw identifiers out of the preview and database. A qualified C-CDA
// observation ID can follow the same observation across different exports.
function sourceIdentifier(node: XmlNode) {
  // IDs can arrive in any order. Choose the smallest (root, extension)
  // pair using code unit order so the host's locale makes no difference.
  let selected: [string, string] | undefined;
  for (const { attributes } of findChildrenByLocalName(node, 'id')) {
    const root = attributes.root?.trim();
    if (!root || attributes.nullFlavor) continue;
    const extension = attributes.extension?.trim() ?? '';
    if (
      !selected ||
      root < selected[0] ||
      (root === selected[0] && extension < selected[1])
    ) {
      selected = [root, extension];
    }
  }
  return selected;
}

/**
 * Extracts vitals, labs and immunizations from a single C-CDA XML document.
 */
export function extractCcdaXml(
  xmlContent: string,
  userTimezone?: string,
  elementBudget?: XmlElementBudget
): {
  vitals: ParsedVital[];
  labs: ParsedLab[];
  immunizations: ParsedImmunization[];
} {
  const root = parseXml(xmlContent, elementBudget);
  let documentKey: string | undefined;
  function observationKey(observation: XmlNode, timestamp: string) {
    const id = sourceIdentifier(observation);
    if (!id && !documentKey) {
      const documentId = sourceIdentifier(root);
      documentKey = createHash('sha256')
        .update(documentId ? JSON.stringify(documentId) : xmlContent)
        .digest('hex');
    }
    // Use the original HL7 time, before inferring any timezone or defaulting
    // a date-only sample to midnight. The document fallback is computed once.
    const sourceTime = timestamp
      .trim()
      .replace(/([+-]\d{2}):(\d{2})$/, '$1$2')
      .replace(/Z$/i, '+0000');
    return createHash('sha256')
      .update(JSON.stringify([id ?? documentKey, sourceTime]))
      .digest('hex');
  }

  const vitals: ParsedVital[] = [];
  const labs: ParsedLab[] = [];
  const immunizations: ParsedImmunization[] = [];
  const readImmunizationSections = new Set<unknown>();

  // Look for document-level effectiveTime offset
  let docOffset: string | undefined;
  const docEffTime = findFirstChildByLocalName(root, 'effectiveTime');
  const docEffTimeVal = docEffTime?.attributes['value'];
  if (docEffTimeVal) {
    const m = docEffTimeVal.trim().match(/([+-]\d{2}):?(\d{2})$/);
    if (m) {
      const offH = parseInt(m[1].slice(1), 10);
      const offM = parseInt(m[2], 10);
      if (offH <= 14 && offM <= 59) {
        docOffset = `${m[1]}:${m[2]}`;
      }
    }
  }

  // Prefer an explicit user IANA timezone (DST-aware) over a fixed docOffset,
  // but prefer docOffset over the generic 'UTC' fallback when user timezone is unset.
  const explicitUserTz =
    userTimezone && userTimezone.toUpperCase() !== 'UTC'
      ? userTimezone
      : undefined;
  const defaultTzOrOffset = explicitUserTz || docOffset || userTimezone;

  const sections = findDescendantsByLocalName(root, 'section');
  const narrative = narrativeTextById(root);

  for (const sec of sections) {
    const titleNode = findFirstChildByLocalName(sec, 'title');
    const title = titleNode
      ? getElementText(titleNode).trim().toLowerCase()
      : '';

    const codeNode = findFirstChildByLocalName(sec, 'code');
    const sectionCode = codeNode?.attributes['code'] || '';

    // Check direct child templateIds of section only
    const templateIds = findChildrenByLocalName(sec, 'templateId').map(
      (t) => t.attributes['root'] || ''
    );

    const hasSectionCodeOrDirectTemplate =
      sectionCode !== '' || templateIds.length > 0;

    const isVitals =
      sectionCode === '8716-3' ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.4') ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.4.1') ||
      (!hasSectionCodeOrDirectTemplate && title.includes('vital'));

    const isResults =
      sectionCode === '30954-2' ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.3') ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.3.1') ||
      (!hasSectionCodeOrDirectTemplate &&
        title.includes('result') &&
        !title.includes('radiology') &&
        !title.includes('surgical') &&
        !title.includes('imaging') &&
        !title.includes('pathology'));

    const isImmunizations =
      sectionCode === '11369-6' ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.2') ||
      templateIds.includes('2.16.840.1.113883.10.20.22.2.2.1') ||
      (!hasSectionCodeOrDirectTemplate && title.includes('immuniz'));

    if (isImmunizations) {
      readImmunizationSections.add(sec);
      for (const activity of findSectionNodes(sec, 'substanceAdministration')) {
        const parsed = parseImmunizationActivity(
          activity,
          defaultTzOrOffset,
          narrative
        );
        if (parsed) immunizations.push(parsed);
      }
    }

    if (isVitals) {
      const observations = findSectionObservations(sec);
      for (const { obs, fallbackTimeVal } of observations) {
        const negation =
          obs.attributes['negationInd'] || obs.attributes['actionNegationInd'];
        if (negation === 'true') continue;

        const statusNode = findFirstChildByLocalName(obs, 'statusCode');
        const statusCode = statusNode?.attributes['code']?.toLowerCase();
        if (
          statusCode &&
          ['aborted', 'cancelled', 'nullified', 'entered-in-error'].includes(
            statusCode
          )
        ) {
          continue;
        }

        const codeNode = findFirstChildByLocalName(obs, 'code');
        const code = codeNode?.attributes['code'] || '';
        const kind = Object.hasOwn(LOINC_TO_VITAL_KIND, code)
          ? LOINC_TO_VITAL_KIND[code]
          : undefined;
        if (!kind) continue;

        const effTime = findFirstChildByLocalName(obs, 'effectiveTime');
        const timeVal =
          effTime?.attributes['value'] ||
          findFirstChildByLocalName(effTime || obs, 'low')?.attributes[
            'value'
          ] ||
          fallbackTimeVal ||
          '';
        const parsedTime = parseHl7Timestamp(timeVal, defaultTzOrOffset);
        if (!parsedTime) continue;

        const valNode = findFirstChildByLocalName(obs, 'value');
        if (!valNode) continue;
        const rawVal = parseFloat(valNode.attributes['value'] || '');
        if (!Number.isFinite(rawVal)) continue;

        const unit = valNode.attributes['unit'] || '';
        const normalized = normalizeVitalValue(kind, rawVal, unit);
        if (normalized === null) continue;

        vitals.push({
          kind,
          sparkyType: VITAL_SPECS[kind].sparkyType,
          value: normalized,
          unit: VITAL_SPECS[kind].unit,
          rawDate: timeVal,
          isoDate: parsedTime.isoDate,
          recordedAt: parsedTime.recordedAt,
        });
      }
    }

    if (isResults) {
      const observations = findSectionObservations(sec);
      for (const { obs, fallbackTimeVal } of observations) {
        const negation =
          obs.attributes['negationInd'] || obs.attributes['actionNegationInd'];
        if (negation === 'true') continue;

        const statusNode = findFirstChildByLocalName(obs, 'statusCode');
        const statusCode = statusNode?.attributes['code']?.toLowerCase();
        if (
          statusCode &&
          ['aborted', 'cancelled', 'nullified', 'entered-in-error'].includes(
            statusCode
          )
        ) {
          continue;
        }

        const effTime = findFirstChildByLocalName(obs, 'effectiveTime');
        const timeVal =
          effTime?.attributes['value'] ||
          findFirstChildByLocalName(effTime || obs, 'low')?.attributes[
            'value'
          ] ||
          fallbackTimeVal ||
          '';
        const parsedTime = parseHl7Timestamp(timeVal, defaultTzOrOffset);
        if (!parsedTime) continue;

        const codeNode = findFirstChildByLocalName(obs, 'code');
        const code = codeNode?.attributes['code'] || '';

        let markerName = Object.hasOwn(LOINC_TO_LAB_NAME, code)
          ? LOINC_TO_LAB_NAME[code]
          : undefined;
        if (!markerName) {
          const origText = findFirstChildByLocalName(
            codeNode || obs,
            'originalText'
          );
          if (origText && getElementText(origText).trim()) {
            markerName = getElementText(origText).trim();
          } else if (codeNode?.attributes['displayName']) {
            markerName = codeNode.attributes['displayName'].trim();
          }
        }
        if (!markerName) continue;
        markerName = markerName.slice(0, 120);
        if (IGNORED_LAB_NAMES.has(markerName.toLowerCase().trim())) continue;

        const valNode = findFirstChildByLocalName(obs, 'value');
        let valueNumeric: number | undefined;
        let valueText: string | undefined;
        let unit: string | undefined;

        if (valNode) {
          const rawNum = parseFloat(valNode.attributes['value'] || '');
          if (Number.isFinite(rawNum)) {
            valueNumeric = rawNum;
          } else {
            const rawText = getElementText(valNode).trim();
            valueText = rawText ? rawText.slice(0, 200) : undefined;
          }
          const rawUnit = valNode.attributes['unit'] || undefined;
          unit = rawUnit ? rawUnit.slice(0, 40) : undefined;
        }

        // Reference range
        let refRangeLow: number | undefined;
        let refRangeHigh: number | undefined;
        const refRangeNode = findFirstChildByLocalName(obs, 'referenceRange');
        if (refRangeNode) {
          const obsRange = findFirstChildByLocalName(
            refRangeNode,
            'observationRange'
          );
          if (obsRange) {
            const low = findDescendantsByLocalName(obsRange, 'low')[0];
            const high = findDescendantsByLocalName(obsRange, 'high')[0];
            if (low && low.attributes['value']) {
              const val = parseFloat(low.attributes['value']);
              if (Number.isFinite(val)) refRangeLow = val;
            }
            if (high && high.attributes['value']) {
              const val = parseFloat(high.attributes['value']);
              if (Number.isFinite(val)) refRangeHigh = val;
            }
          }
        }

        if (
          refRangeLow !== undefined &&
          refRangeHigh !== undefined &&
          refRangeLow > refRangeHigh
        ) {
          // Inverted reference ranges violate lab marker schemas and DB checks; drop them.
          refRangeLow = undefined;
          refRangeHigh = undefined;
        }

        labs.push({
          markerName,
          loinc: code || undefined,
          entryDate: parsedTime.isoDate,
          recordedAt: parsedTime.recordedAt,
          sourceObservationKey: observationKey(obs, timeVal),
          valueNumeric,
          valueText,
          unit,
          refRangeLow,
          refRangeHigh,
        });
      }
    }
  }

  // A document can file its vaccines under a section this does not recognise
  // (another code or title, or none at all). When the sections gave none, read
  // any entry that declares itself an Immunization Activity, except inside a
  // medications section, which is never a vaccine record. Sections the loop
  // above already read are skipped, so one vaccine is never added twice and a
  // vaccine in an unrecognised section is found even beside a recognised one.
  {
    for (const sec of sections) {
      if (readImmunizationSections.has(sec)) continue;
      const sectionCode =
        findFirstChildByLocalName(sec, 'code')?.attributes['code'] || '';
      const templateIds = findChildrenByLocalName(sec, 'templateId').map(
        (t) => t.attributes['root'] || ''
      );
      const isMedications =
        sectionCode === '10160-0' ||
        templateIds.includes('2.16.840.1.113883.10.20.22.2.1') ||
        templateIds.includes('2.16.840.1.113883.10.20.22.2.1.1');
      if (isMedications) continue;
      for (const activity of findSectionNodes(sec, 'substanceAdministration')) {
        const isImmunizationActivity = findChildrenByLocalName(
          activity,
          'templateId'
        ).some((t) => t.attributes['root'] === IMMUNIZATION_ACTIVITY_TEMPLATE);
        if (!isImmunizationActivity) continue;
        const parsed = parseImmunizationActivity(
          activity,
          defaultTzOrOffset,
          narrative
        );
        if (parsed) immunizations.push(parsed);
      }
    }
  }

  return { vitals, labs, immunizations };
}

/**
 * Ingests either an uncompressed XML buffer or a ZIP archive (containing DOC*.XML).
 */
export function parseClinicalRecordBuffer(
  buffer: Buffer,
  filename?: string,
  userTimezone?: string
): ClinicalRecordPackage {
  const isZip =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  const pkg: ClinicalRecordPackage = {
    vitals: [],
    labs: [],
    immunizations: [],
    sourceDocuments: [],
  };

  if (isZip) {
    const MAX_XML_ENTRIES = 32;
    const MAX_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
    const MAX_EXTRACTED_RECORDS = 50000;
    // Elements parsed across all documents of one archive.
    const elementBudget: XmlElementBudget = { remaining: 1_000_000 };

    const entries = parseZipArchive(buffer);
    let xmlEntryCount = 0;
    let totalUncompressedBytes = 0;

    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const lowerPath = entry.path.toLowerCase();
      if (!lowerPath.endsWith('.xml')) continue;

      xmlEntryCount += 1;
      if (xmlEntryCount > MAX_XML_ENTRIES) {
        throw new Error(
          `Archive contains more than ${MAX_XML_ENTRIES} XML documents`
        );
      }
      if (
        totalUncompressedBytes + entry.uncompressedSize >
        MAX_TOTAL_UNCOMPRESSED_BYTES
      ) {
        throw new Error(
          'Archive exceeds the maximum total uncompressed size for clinical records'
        );
      }

      const data = entry.getData();
      totalUncompressedBytes += data.length;
      if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error(
          'Archive exceeds the maximum total uncompressed size for clinical records'
        );
      }

      try {
        const extracted = extractCcdaXml(
          data.toString('utf-8'),
          userTimezone,
          elementBudget
        );
        pkg.vitals.push(...extracted.vitals);
        pkg.labs.push(...extracted.labs);
        pkg.immunizations.push(...extracted.immunizations);
        pkg.sourceDocuments.push(entry.path);
      } catch (err) {
        if (err instanceof Error && err.message.includes('exceeds maximum')) {
          throw err;
        }
        // Ignore non-C-CDA or metadata XML entries inside archive
      }

      if (
        pkg.vitals.length + pkg.labs.length + pkg.immunizations.length >
        MAX_EXTRACTED_RECORDS
      ) {
        throw new Error(
          `Archive contains more than ${MAX_EXTRACTED_RECORDS} clinical records`
        );
      }
    }
  } else {
    const content = buffer.toString('utf-8');
    const extracted = extractCcdaXml(content, userTimezone);
    pkg.vitals.push(...extracted.vitals);
    pkg.labs.push(...extracted.labs);
    pkg.immunizations.push(...extracted.immunizations);
    pkg.sourceDocuments.push(filename || 'document.xml');
  }

  // Deduplicate vitals
  const seenVitals = new Set<string>();
  pkg.vitals = pkg.vitals.filter((v) => {
    const key = `${v.kind}_${v.isoDate}_${v.value}_${v.unit}_${v.recordedAt}`;
    if (seenVitals.has(key)) return false;
    seenVitals.add(key);
    return true;
  });

  // Deduplicate labs
  const seenLabs = new Set<string>();
  pkg.labs = pkg.labs.filter((l) => {
    const key = JSON.stringify([
      l.markerName,
      l.loinc,
      l.entryDate,
      l.valueNumeric,
      l.valueText,
      l.unit,
      l.sourceObservationKey ?? l.recordedAt,
    ]);
    if (seenLabs.has(key)) return false;
    seenLabs.add(key);
    return true;
  });

  // Deduplicate immunizations (the same document often appears twice in an export)
  const seenImmunizations = new Set<string>();
  pkg.immunizations = pkg.immunizations.filter((i) => {
    const key = `${i.vaccineName.toLowerCase()}_${i.administeredOn}_${i.lotNumber ?? ''}_${i.doseNumber ?? ''}`;
    if (seenImmunizations.has(key)) return false;
    seenImmunizations.add(key);
    return true;
  });

  return pkg;
}
