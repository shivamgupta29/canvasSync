import type { BoardElement } from '../types/board';
import { getElementBounds } from './geometry';
import { renderElement } from './renderer';

export function exportBoardAsPng(elements: BoardElement[], roomId: string): void {
  if (elements.length === 0) return;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const b = getElementBounds(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const padding = 40;
  const width = Math.ceil(maxX - minX + padding * 2);
  const height = Math.ceil(maxY - minY + padding * 2);
  const scale = 2; // 2x Retina export resolution

  const offscreen = document.createElement('canvas');
  offscreen.width = width * scale;
  offscreen.height = height * scale;

  const ctx = offscreen.getContext('2d');
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.translate(-minX + padding, -minY + padding);
  for (const el of elements) {
    renderElement(ctx, el);
  }

  const link = document.createElement('a');
  link.download = `canvassync-${roomId}.png`;
  link.href = offscreen.toDataURL('image/png');
  link.click();
}

export function exportBoardAsJson(elements: BoardElement[], roomId: string): void {
  const payload = JSON.stringify(
    {
      roomId,
      exportedAt: new Date().toISOString(),
      elementCount: elements.length,
      elements,
    },
    null,
    2
  );

  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `canvassync-${roomId}.json`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}