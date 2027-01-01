/** Turns an image source into a File, or null when it cannot be read. */
export async function imageSourceToFile(
  src: string,
  index: number
): Promise<File | null> {
  try {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return null;
    const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
    return new File([blob], `photo-estimate-${index + 1}.${ext}`, {
      type: blob.type,
    });
  } catch {
    return null;
  }
}
