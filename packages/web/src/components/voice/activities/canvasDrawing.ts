/**
 * Shared canvas drawing utilities for Call Activities (Gartic & Gartic Phone):
 * - Pressure-sensitive stroke sizing for drawing tablets / styluses (`pointerType === 'pen'`)
 * - Fast scanline flood-fill ("bucket fill") with anti-alias tolerance
 */

export function computeEffectiveBrushSize(
  baseSize: number,
  pointerType: string,
  pressure: number,
): number {
  if (pointerType === 'pen' && Number.isFinite(pressure) && pressure > 0) {
    // Non-linear pressure curve for natural drawing tablet feel (Wacom / XP-Pen / Huion / iPad)
    const curved = Math.pow(Math.min(1, Math.max(0.05, pressure)), 1.25);
    return Math.max(1, Math.round(baseSize * (0.2 + curved * 2.2) * 10) / 10);
  }
  return baseSize;
}

function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255, 255];
}

/**
 * Scanline flood fill with anti-alias color tolerance so filled regions blend cleanly
 * against stroked outlines.
 */
export function floodFillCanvas(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  hexColor: string,
  tolerance = 32,
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sx >= w || sy < 0 || sy >= h) return;

  const img = ctx.getImageData(0, 0, w, h);
  const data = img.data;
  const startIdx = (sy * w + sx) * 4;
  const sr = data[startIdx] ?? 255;
  const sg = data[startIdx + 1] ?? 255;
  const sb = data[startIdx + 2] ?? 255;
  const sa = data[startIdx + 3] ?? 255;

  const [fr, fg, fb, fa] = hexToRgba(hexColor);
  if (
    Math.abs(sr - fr) <= 4 &&
    Math.abs(sg - fg) <= 4 &&
    Math.abs(sb - fb) <= 4 &&
    Math.abs(sa - fa) <= 4
  ) {
    return;
  }

  const visited = new Uint8Array(w * h);
  const matches = (pos: number): boolean => {
    const idx = pos * 4;
    return (
      Math.abs((data[idx] ?? 0) - sr) <= tolerance &&
      Math.abs((data[idx + 1] ?? 0) - sg) <= tolerance &&
      Math.abs((data[idx + 2] ?? 0) - sb) <= tolerance &&
      Math.abs((data[idx + 3] ?? 0) - sa) <= tolerance
    );
  };

  const stack: number[] = [sx, sy];
  while (stack.length > 0) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    const rowOffset = y * w;
    while (x >= 0 && !visited[rowOffset + x] && matches(rowOffset + x)) {
      x--;
    }
    x++;
    let spanAbove = false;
    let spanBelow = false;
    while (x < w && !visited[rowOffset + x] && matches(rowOffset + x)) {
      const pos = rowOffset + x;
      visited[pos] = 1;
      const idx = pos * 4;
      data[idx] = fr;
      data[idx + 1] = fg;
      data[idx + 2] = fb;
      data[idx + 3] = fa;

      if (y > 0) {
        const upPos = pos - w;
        const upMatch = !visited[upPos] && matches(upPos);
        if (!spanAbove && upMatch) {
          stack.push(x, y - 1);
          spanAbove = true;
        } else if (spanAbove && !upMatch) {
          spanAbove = false;
        }
      }
      if (y < h - 1) {
        const downPos = pos + w;
        const downMatch = !visited[downPos] && matches(downPos);
        if (!spanBelow && downMatch) {
          stack.push(x, y + 1);
          spanBelow = true;
        } else if (spanBelow && !downMatch) {
          spanBelow = false;
        }
      }
      x++;
    }
  }

  ctx.putImageData(img, 0, 0);
}
