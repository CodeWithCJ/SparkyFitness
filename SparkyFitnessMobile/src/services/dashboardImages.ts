import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { DashboardPage } from '../utils/dashboardLayout';
import { newUuid } from '../utils/ids';

let activeImports = 0;

export async function withDashboardImageImport(run: () => Promise<void>) {
  activeImports += 1;
  try {
    await run();
  } finally {
    activeImports -= 1;
  }
}

const iconDirectory = () =>
  new Directory(Paths.document, 'sparky-dashboard-icons');
const iconFile = (id: string) => new File(iconDirectory(), id + '.jpg');

export function dashboardImageUri(id: string) {
  return iconFile(id).uri;
}

export function readDashboardImage(id: string) {
  return iconFile(id).base64();
}

export function deleteDashboardImage(id: string) {
  try {
    const file = iconFile(id);
    if (file.exists) file.delete();
  } catch {
    // Cleanup can be retried after the next launch.
  }
}

export function cleanDashboardImages(
  pages: readonly DashboardPage[],
  keep: readonly string[] = []
) {
  if (activeImports > 0) return;
  try {
    const directory = iconDirectory();
    if (!directory.exists) return;
    const ids = new Set(keep);
    for (const { icon } of pages) if (icon.type === 'image') ids.add(icon.id);
    for (const file of directory.list()) {
      if (
        file instanceof File &&
        file.name.endsWith('.jpg') &&
        !ids.has(file.name.slice(0, -4))
      )
        deleteDashboardImage(file.name.slice(0, -4));
    }
  } catch {
    // An unavailable file should fall back to the default icon.
  }
}

export async function saveDashboardImage(
  uri: string,
  width: number,
  height: number
) {
  const edge = Math.min(width, height);
  if (!Number.isFinite(edge) || edge <= 0)
    throw new Error('Invalid image dimensions');
  const context = ImageManipulator.manipulate(uri)
    .crop({
      originX: Math.floor((width - edge) / 2),
      originY: Math.floor((height - edge) / 2),
      width: edge,
      height: edge,
    })
    .resize({ width: 128, height: 128 });
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.8,
  });
  const file = new File(saved.uri);
  const id = newUuid();
  try {
    iconDirectory().create({ idempotent: true, intermediates: true });
    await file.copy(iconFile(id));
    return id;
  } catch (error) {
    deleteDashboardImage(id);
    throw error;
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      /* Temp cache. */
    }
  }
}

export async function restoreDashboardImage(data: string) {
  const temp = new File(Paths.cache, newUuid() + '.jpg');
  try {
    await temp.write(data, { encoding: 'base64' });
    // Decode before committing, including the JPEG scan data.
    return await saveDashboardImage(temp.uri, 128, 128);
  } finally {
    try {
      if (temp.exists) temp.delete();
    } catch {
      /* Temp cache. */
    }
  }
}
