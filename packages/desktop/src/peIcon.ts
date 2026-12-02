import { app } from 'electron';

/**
 * Extracts a PNG icon from a Windows executable (.exe) using Electron's native
 * `app.getFileIcon` API, bounded by `maxBytes`. Returns `null` when extraction
 * fails or produces an image larger than `maxBytes`.
 */
export async function extractPeIcon(filePath: string, maxBytes: number): Promise<Buffer | null> {
  try {
    const img = await app.getFileIcon(filePath, { size: 'normal' });
    if (!img || img.isEmpty()) return null;
    const png = img.toPNG();
    if (!png || png.length === 0 || png.length > maxBytes) return null;
    return png;
  } catch {
    return null;
  }
}
