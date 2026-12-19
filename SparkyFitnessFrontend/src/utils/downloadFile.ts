/** Hands `content` to the browser as a file download. */
export function downloadTextFile(
  filename: string,
  content: string,
  mimeType: string = 'text/csv;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** A file name stem from free text: lower case words joined by hyphens, never empty. */
export function fileNameStem(
  text: string,
  fallback: string = 'report'
): string {
  const stem = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return stem || fallback;
}
