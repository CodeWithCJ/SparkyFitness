export interface PdfPageSpec {
  /** Drawn as normal text. */
  text?: string;
  /** Drawn invisibly, as the OCR layer of a scan is. */
  ocrText?: string;
  /** A JPEG drawn over the page, or over `imageShare` of its height. */
  jpeg?: { data: Buffer; width: number; height: number };
  imageShare?: number;
}

/** Builds a small, valid PDF, one 612 x 792 page per entry. */
export function buildPdf(pages: PdfPageSpec[]): string {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const add = (body: string): number => objects.push(body);
  const stream = (dict: string, data: string): number =>
    add(`<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`);

  const kids = pages.map(({ text, ocrText, jpeg, imageShare = 1 }) => {
    const parts: string[] = [];
    let xObject = '';
    if (jpeg) {
      const image = stream(
        `/Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} ` +
          '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
        jpeg.data.toString('latin1')
      );
      xObject = `/XObject << /Im1 ${image} 0 R >>`;
      parts.push(`q 612 0 0 ${792 * imageShare} 0 0 cm /Im1 Do Q`);
    }
    if (text) parts.push(`BT /F1 12 Tf 72 700 Td (${text}) Tj ET`);
    if (ocrText) parts.push(`BT /F1 12 Tf 3 Tr 72 700 Td (${ocrText}) Tj ET`);
    const content = stream('', parts.join('\n'));
    return add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R ` +
        `/Resources << /Font << /F1 3 0 R >> ${xObject} >> >>`
    );
  });
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1').toString('base64');
}
