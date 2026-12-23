import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseClinicalRecordBuffer,
  extractCcdaXml,
  parseHl7Timestamp,
  normalizeVitalValue,
} from '../services/clinicalRecordParserService.js';

describe('Clinical Record Parser Service', () => {
  it('rejects prototype properties and invalid units in vital normalization', () => {
    expect(normalizeVitalValue('weight', 70, 'constructor')).toBeNull();
    expect(normalizeVitalValue('weight', 70, 'toString')).toBeNull();
    expect(normalizeVitalValue('height', 175, '__proto__')).toBeNull();
    expect(normalizeVitalValue('weight', 70, 'kg')).toBe(70);
    // Strips trailing periods from unit strings
    expect(normalizeVitalValue('weight', 150, 'lbs.')).not.toBeNull();
    expect(normalizeVitalValue('weight', 150, 'lb.')).not.toBeNull();
    expect(normalizeVitalValue('height', 68, 'in.')).not.toBeNull();
  });
  it('parses HL7 timestamps correctly with and without timezone offsets', () => {
    const t1 = parseHl7Timestamp('20230514103000-0500');
    expect(t1).not.toBeNull();
    expect(t1?.isoDate).toBe('2023-05-14');
    expect(t1?.recordedAt).toBe('2023-05-14T10:30:00-05:00');

    const t2 = parseHl7Timestamp('20240101');
    expect(t2).not.toBeNull();
    expect(t2?.isoDate).toBe('2024-01-01');
    expect(t2?.recordedAt).toBe('2024-01-01T00:00:00Z');

    // Date-only with explicit offset
    const t3 = parseHl7Timestamp('20240115-0500');
    expect(t3).not.toBeNull();
    expect(t3?.isoDate).toBe('2024-01-15');
    expect(t3?.recordedAt).toBe('2024-01-15T00:00:00-05:00');

    // Invalid timestamps should be rejected
    expect(parseHl7Timestamp('2024XXXX')).toBeNull();
    expect(parseHl7Timestamp('20240115abc')).toBeNull(); // Trailing non-time characters
    expect(parseHl7Timestamp('20240115103000+99')).toBeNull(); // Malformed offset
    expect(parseHl7Timestamp('20240115250000-0500')).toBeNull(); // Hour 25
    expect(parseHl7Timestamp('20240115103000+1500')).toBeNull(); // Offset +15
    expect(parseHl7Timestamp('20241301')).toBeNull(); // Month 13
    expect(parseHl7Timestamp('20240230')).toBeNull(); // Feb 30th
    expect(parseHl7Timestamp('')).toBeNull();
    expect(parseHl7Timestamp('abc')).toBeNull();
  });

  it('extracts vitals and labs from synthetic sample XML', () => {
    const xmlPath = path.resolve(
      __dirname,
      'fixtures/sample_mychart_vitals_and_labs.xml'
    );
    const xmlContent = fs.readFileSync(xmlPath, 'utf-8');
    const result = extractCcdaXml(xmlContent);

    expect(result.vitals.length).toBeGreaterThan(0);
    expect(result.labs.length).toBeGreaterThan(0);

    // Verify BP vitals
    const systolic = result.vitals.find((v) => v.kind === 'systolic');
    expect(systolic).toBeDefined();
    expect(systolic?.value).toBe(122);
    expect(systolic?.unit).toBe('mmHg');

    const diastolic = result.vitals.find((v) => v.kind === 'diastolic');
    expect(diastolic).toBeDefined();
    expect(diastolic?.value).toBe(78);

    // Verify Weight normalization
    const weight = result.vitals.find((v) => v.kind === 'weight');
    expect(weight).toBeDefined();
    expect(weight?.unit).toBe('kg');
    // 165.5 lbs in kg is ~75.07 kg
    expect(weight?.value).toBeCloseTo(75.07, 1);

    // Verify Labs
    const glucose = result.labs.find((l) => l.markerName === 'Glucose');
    expect(glucose).toBeDefined();
    expect(glucose?.valueNumeric).toBe(92);
    expect(glucose?.refRangeLow).toBe(70);
    expect(glucose?.refRangeHigh).toBe(99);
  });

  it('extracts records from Lucy .zip archive package', () => {
    const zipPath = path.resolve(
      __dirname,
      'fixtures/sample_mychart_lucy_export.zip'
    );
    const buf = fs.readFileSync(zipPath);
    const pkg = parseClinicalRecordBuffer(
      buf,
      'sample_mychart_lucy_export.zip'
    );

    expect(pkg.sourceDocuments.length).toBeGreaterThan(0);
    expect(pkg.vitals.length).toBeGreaterThan(0);
    expect(pkg.labs.length).toBeGreaterThan(0);
  });

  it('skips negated and non-completed observations', () => {
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <templateId root="2.16.840.1.113883.10.20.22.2.4.1"/>
                <title>Vital Signs</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN" negationInd="true">
                    <templateId root="2.16.840.1.113883.10.20.22.4.27"/>
                    <code code="8867-4" displayName="Heart rate"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value unit="/min" value="80"/>
                  </observation>
                </entry>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.27"/>
                    <code code="8867-4" displayName="Heart rate"/>
                    <statusCode code="cancelled"/>
                    <effectiveTime value="20261023100000"/>
                    <value unit="/min" value="75"/>
                  </observation>
                </entry>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.27"/>
                    <code code="8867-4" displayName="Heart rate"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value unit="/min" value="72"/>
                  </observation>
                </entry>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    expect(res.vitals).toHaveLength(1);
    expect(res.vitals[0].value).toBe(72);
  });

  it('truncates long marker names to 120 characters and long values to 200 characters', () => {
    const longName = 'A'.repeat(150);
    const longValue = 'B'.repeat(300);
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <templateId root="2.16.840.1.113883.10.20.22.2.3.1"/>
                <title>Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.2"/>
                    <code displayName="${longName}"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>${longValue}</value>
                  </observation>
                </entry>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    expect(res.labs).toHaveLength(1);
    expect(res.labs[0].markerName.length).toBe(120);
    expect(res.labs[0].valueText?.length).toBe(200);
  });

  it('ignores non-lab sections like Radiology, Imaging, Pathology, or Surgical Results', () => {
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <title>Imaging Results</title>
                <code code="18748-4" displayName="Diagnostic imaging study"/>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.2"/>
                    <code displayName="Chest X-Ray"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>Clear</value>
                  </observation>
                </entry>
              </section>
            </component>
            <component>
              <section>
                <title>Pathology Results</title>
                <code code="22636-5" displayName="Pathology report"/>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.2"/>
                    <code displayName="Biopsy"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>Benign</value>
                  </observation>
                </entry>
              </section>
            </component>
            <component>
              <section>
                <title>Pathology Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <code displayName="Tissue Sample"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>Benign</value>
                  </observation>
                </entry>
              </section>
            </component>
            <component>
              <section>
                <title>Imaging Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <code displayName="MRI Brain"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>Normal</value>
                  </observation>
                </entry>
              </section>
            </component>
            <component>
              <section>
                <title>Surgical Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <code displayName="Appendectomy"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261023100000"/>
                    <value>Uncomplicated</value>
                  </observation>
                </entry>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    expect(res.labs).toHaveLength(0);
  });

  it('correctly parses elements with CDATA blocks and attributes containing raw greater-than characters', () => {
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <templateId root="2.16.840.1.113883.10.20.22.2.3.1"/>
                <code code="30954-2"/>
                <title>Laboratory Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.2"/>
                    <code originalText="val > 100">
                      <originalText><![CDATA[Glucose &amp; Ketones]]></originalText>
                    </code>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261127100000"/>
                    <value value="98" unit="mg/dL"/>
                    <text><![CDATA[Fasting glucose reading <!-- comment inside cdata --> > normal range]]></text>
                  </observation>
                </entry>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    expect(res.labs).toHaveLength(1);
    expect(res.labs[0].markerName).toBe('Glucose &amp; Ketones');
    expect(res.labs[0].valueNumeric).toBe(98);
  });

  it('stops observation traversal at nested section boundaries', () => {
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <templateId root="2.16.840.1.113883.10.20.22.2.3.1"/>
                <code code="30954-2"/>
                <title>Laboratory Results</title>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <templateId root="2.16.840.1.113883.10.20.22.4.2"/>
                    <code displayName="Glucose"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261127100000"/>
                    <value value="90" unit="mg/dL"/>
                  </observation>
                </entry>
                <component>
                  <section>
                    <title>Nested Non-Lab Section</title>
                    <entry>
                      <observation classCode="OBS" moodCode="EVN">
                        <code displayName="Nested Other Observation"/>
                        <statusCode code="completed"/>
                        <effectiveTime value="20261127100000"/>
                        <value value="50" unit="mg/dL"/>
                      </observation>
                    </entry>
                  </section>
                </component>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    // Should only have Glucose, not the observation inside the nested section
    expect(res.labs).toHaveLength(1);
    expect(res.labs[0].markerName).toBe('Glucose');
  });

  it('ignores Object.prototype code keys and non-finite numeric values', () => {
    const xml = `
      <ClinicalDocument xmlns="urn:hl7-org:v3">
        <component>
          <structuredBody>
            <component>
              <section>
                <code code="8716-3"/>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <code code="toString"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261127100000"/>
                    <value value="120" unit="mmHg"/>
                  </observation>
                </entry>
              </section>
            </component>
            <component>
              <section>
                <code code="30954-2"/>
                <entry>
                  <observation classCode="OBS" moodCode="EVN">
                    <code code="toString"/>
                    <statusCode code="completed"/>
                    <effectiveTime value="20261127100000"/>
                    <value value="Infinity" unit="mg/dL"/>
                  </observation>
                </entry>
              </section>
            </component>
          </structuredBody>
        </component>
      </ClinicalDocument>
    `;

    const res = extractCcdaXml(xml);
    expect(res.vitals).toHaveLength(0);
    expect(res.labs).toHaveLength(0);
  });

  describe('immunizations', () => {
    const activity = (inner: string, attrs = 'moodCode="EVN"') => `
      <entry>
        <substanceAdministration classCode="SBADM" ${attrs}>
          <templateId root="2.16.840.1.113883.10.20.22.4.52"/>
          <statusCode code="completed"/>
          ${inner}
        </substanceAdministration>
      </entry>`;
    const flu = `
      <effectiveTime value="20241015"/>
      <approachSiteCode code="LA" displayName="Left arm"/>
      <consumable>
        <manufacturedProduct>
          <manufacturedMaterial>
            <code code="140" codeSystem="2.16.840.1.113883.12.292" displayName="Influenza, seasonal, injectable, preservative free"/>
            <lotNumberText>U7654AA</lotNumberText>
          </manufacturedMaterial>
        </manufacturedProduct>
      </consumable>
      <performer>
        <assignedEntity>
          <representedOrganization><name>Walgreens #1234</name></representedOrganization>
        </assignedEntity>
      </performer>
      <entryRelationship typeCode="SUBJ">
        <observation classCode="OBS" moodCode="EVN">
          <code code="30973-2" displayName="Dose number"/>
          <value xsi:type="INT" value="2"/>
        </observation>
      </entryRelationship>`;
    const document = (
      entries: string,
      sectionHead = '<code code="11369-6"/>'
    ) => `<?xml version="1.0"?>
<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <effectiveTime value="20241101120000-0500"/>
  <component><structuredBody><component>
    <section>
      ${sectionHead}
      <title>Immunizations</title>
      ${entries}
    </section>
  </component></structuredBody></component>
</ClinicalDocument>`;

    it('reads vaccine names written only as pointers into the narrative table', () => {
      const entry = (ref: string, date: string, codeAttrs: string) => `
        <entry typeCode="DRIV">
          <substanceAdministration classCode="SBADM" moodCode="EVN" negationInd="false">
            <templateId root="2.16.840.1.113883.10.20.22.4.52" extension="2015-08-01"/>
            <statusCode code="completed"/>
            <effectiveTime value="${date}"/>
            <consumable><manufacturedProduct classCode="MANU">
              <templateId root="2.16.840.1.113883.10.20.22.4.54"/>
              <manufacturedMaterial>
                <code ${codeAttrs}>
                  <originalText><reference value="#${ref}"/></originalText>
                </code>
              </manufacturedMaterial>
            </manufacturedProduct></consumable>
          </substanceAdministration>
        </entry>`;
      const xml = `<?xml version="1.0"?>
<ClinicalDocument xmlns="urn:hl7-org:v3">
  <component><structuredBody><component>
    <section>
      <templateId root="2.16.840.1.113883.10.20.22.2.2.1"/>
      <code code="11369-6" codeSystem="2.16.840.1.113883.6.1"/>
      <title>Immunizations</title>
      <text><table><tbody>
        <tr><td><content ID="imm1">Tdap (Boostrix)</content></td><td>10/15/2024</td></tr>
        <tr><td><content ID="imm2">Hepatitis B vaccine</content></td><td>03/02/2023</td></tr>
      </tbody></table></text>
      ${entry('imm1', '20241015', 'nullFlavor="UNK"')}
      ${entry('imm2', '20230302', 'code="43" codeSystem="2.16.840.1.113883.12.292"')}
    </section>
  </component></structuredBody></component>
</ClinicalDocument>`;
      expect(extractCcdaXml(xml, 'America/New_York').immunizations).toEqual([
        expect.objectContaining({
          vaccineName: 'Tdap (Boostrix)',
          administeredOn: '2024-10-15',
        }),
        expect.objectContaining({
          vaccineName: 'Hepatitis B vaccine',
          vaccineCode: '43',
          administeredOn: '2023-03-02',
        }),
      ]);
    });

    it('still finds a vaccine in an unrecognised section when a recognised one has vaccines too', () => {
      const other = flu.replace('20241015', '20230301');
      const xml = `<?xml version="1.0"?>
<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <component><structuredBody>
    <component><section><code code="11369-6"/>${activity(flu)}</section></component>
    <component><section><code code="99999-9"/>${activity(other)}</section></component>
  </structuredBody></component>
</ClinicalDocument>`;
      const days = extractCcdaXml(xml, 'America/New_York').immunizations.map(
        (i) => i.administeredOn
      );
      expect(days.sort()).toEqual(['2023-03-01', '2024-10-15']);
    });

    it('reads the series number when there is no dose observation, and keeps both doses', () => {
      const bare = flu.replace(
        /<entryRelationship[\s\S]*<\/entryRelationship>/,
        ''
      );
      const seq = (n: number) =>
        bare +
        `<entryRelationship typeCode="SUBJ"><sequenceNumber value="${n}"/></entryRelationship>`;
      const xml = document(activity(seq(1)) + activity(seq(2)));
      const parsed = parseClinicalRecordBuffer(
        Buffer.from(xml),
        'doc.xml',
        'America/New_York'
      ).immunizations;
      expect(parsed.map((i) => i.doseNumber).sort()).toEqual([1, 2]);
    });

    it('prefers the dose observation over the series number', () => {
      const withSeq = flu.replace(
        '<entryRelationship typeCode="SUBJ">',
        '<entryRelationship typeCode="SUBJ"><sequenceNumber value="5"/>'
      );
      const [first] = extractCcdaXml(
        document(activity(withSeq)),
        'America/New_York'
      ).immunizations;
      expect(first?.doseNumber).toBe(2);
    });

    it('keeps two doses of one vaccine on one day and lot when their dose numbers differ', () => {
      const dose = (n: number) => flu.replace('value="2"', `value="${n}"`);
      const xml = document(activity(dose(1)) + activity(dose(2)));
      const parsed = parseClinicalRecordBuffer(
        Buffer.from(xml),
        'doc.xml',
        'America/New_York'
      ).immunizations;
      expect(parsed.map((i) => i.doseNumber).sort()).toEqual([1, 2]);
    });

    it('finds a vaccine filed under a section it does not recognise, by its own template', () => {
      const xml = document(
        activity(flu),
        '<code code="99999-9" displayName="Something else"/>'
      );
      expect(extractCcdaXml(xml, 'America/New_York').immunizations).toEqual([
        expect.objectContaining({
          vaccineName: 'Influenza, seasonal, injectable, preservative free',
          administeredOn: '2024-10-15',
        }),
      ]);
    });

    it('does not read a medication entry as a vaccine through the fallback', () => {
      const medication = `
        <entry>
          <substanceAdministration classCode="SBADM" moodCode="EVN">
            <templateId root="2.16.840.1.113883.10.20.22.4.16"/>
            <statusCode code="completed"/>
            <effectiveTime value="20241015"/>
            <consumable><manufacturedProduct><manufacturedMaterial>
              <code code="1" displayName="Metformin"/>
            </manufacturedMaterial></manufacturedProduct></consumable>
          </substanceAdministration>
        </entry>`;
      const xml = document(medication, '<code code="99999-9"/>');
      expect(extractCcdaXml(xml).immunizations).toEqual([]);
    });

    it('reads a completed vaccine with its code, lot, site, dose and who gave it', () => {
      const { immunizations, vitals, labs } = extractCcdaXml(
        document(activity(flu)),
        'America/New_York'
      );
      expect(vitals).toEqual([]);
      expect(labs).toEqual([]);
      expect(immunizations).toEqual([
        {
          vaccineName: 'Influenza, seasonal, injectable, preservative free',
          vaccineCode: '140',
          administeredOn: '2024-10-15',
          doseNumber: 2,
          lotNumber: 'U7654AA',
          administeredBy: 'Walgreens #1234',
          site: 'Left arm',
        },
      ]);
    });

    it('keeps the calendar day as written, whatever the time zone', () => {
      const xml = document(
        activity(flu.replace('value="20241015"', 'value="20241015233000-0500"'))
      );
      expect(
        extractCcdaXml(xml, 'Pacific/Auckland').immunizations[0]?.administeredOn
      ).toBe('2024-10-15');
    });

    it('skips a refused, planned or undated vaccine', () => {
      const xml = document(
        [
          activity(flu, 'moodCode="EVN" negationInd="true"'),
          activity(flu, 'moodCode="INT"'),
          activity(flu.replace('<effectiveTime value="20241015"/>', '')),
        ].join('')
      );
      expect(extractCcdaXml(xml).immunizations).toEqual([]);
    });

    it('falls back to the printed name and a person who gave it, and drops a non-CVX code', () => {
      const xml = document(
        activity(`
          <effectiveTime><low value="20230302"/></effectiveTime>
          <consumable><manufacturedProduct><manufacturedMaterial>
            <code code="99999" codeSystem="1.2.3.4"><originalText>Tdap booster</originalText></code>
          </manufacturedMaterial></manufacturedProduct></consumable>
          <performer><assignedEntity><assignedPerson>
            <name><given>Ana</given><family>Silva</family></name>
          </assignedPerson></assignedEntity></performer>`)
      );
      expect(extractCcdaXml(xml).immunizations).toEqual([
        {
          vaccineName: 'Tdap booster',
          administeredOn: '2023-03-02',
          administeredBy: 'Ana Silva',
        },
      ]);
    });

    it('finds the section by its template or title when it has no code', () => {
      const byTemplate = document(
        activity(flu),
        '<templateId root="2.16.840.1.113883.10.20.22.2.2.1"/>'
      );
      const byTitle = document(activity(flu), '');
      expect(extractCcdaXml(byTemplate).immunizations).toHaveLength(1);
      expect(extractCcdaXml(byTitle).immunizations).toHaveLength(1);
    });

    it('ignores medication activities in other sections', () => {
      const xml = document(activity(flu), '<code code="10160-0"/>').replace(
        '<title>Immunizations</title>',
        '<title>Medications</title>'
      );
      expect(extractCcdaXml(xml).immunizations).toEqual([]);
    });

    it('lists a vaccine once when the document repeats it', () => {
      const pkg = parseClinicalRecordBuffer(
        Buffer.from(document(activity(flu) + activity(flu)), 'utf-8'),
        'DOC0001.XML'
      );
      expect(pkg.immunizations).toHaveLength(1);
    });
  });

  it('stops parsing once the elements of one import are used up', () => {
    const xml = `<ClinicalDocument>${'<a/>'.repeat(20)}</ClinicalDocument>`;
    const budget = { remaining: 30 };
    expect(() => extractCcdaXml(xml, undefined, budget)).not.toThrow();
    expect(budget.remaining).toBeLessThan(30);
    expect(() => extractCcdaXml(xml, undefined, budget)).toThrow(
      /exceeds maximum element count/
    );
  });
});
