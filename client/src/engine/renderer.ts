import type { BoundingBox, BoardElement, RectElement, StrokeElement } from '../types/board';
import type { RemotePeer } from '../sync/useYjsBoard';

export function renderElement(
  ctx: CanvasRenderingContext2D,
  element: BoardElement
) {
  ctx.save();
  ctx.strokeStyle = element.color;
  ctx.fillStyle = element.color;
  ctx.lineWidth = element.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (element.type) {
    case 'stroke':
      drawFreehandStroke(ctx, element);
      break;
    case 'rect':
      drawRectangle(ctx, element);
      break;
    case 'text':
      // We will wire up interactive text in the next step
      ctx.font = `${element.fontSize}px sans-serif`;
      ctx.fillText(element.text, element.x, element.y);
      break;
  }

  ctx.restore();
}

function drawFreehandStroke(
  ctx: CanvasRenderingContext2D,
  stroke: StrokeElement
) {
  const { points } = stroke;
  if (points.length === 0) return;

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 1) {
    // Single dot click
    ctx.arc(points[0].x, points[0].y, stroke.strokeWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Quadratic midpoint interpolation for smooth curves between points
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }

  // Connect to the final point
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function drawRectangle(ctx: CanvasRenderingContext2D, rect: RectElement) {
  ctx.beginPath();
  ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
}

export function renderSelectionBox(
  ctx: CanvasRenderingContext2D,
  bounds: BoundingBox,
  zoom: number
) {
  ctx.save();
  ctx.strokeStyle = '#3b82f6'; // Blue-500
  ctx.lineWidth = 1.5 / zoom;
  ctx.setLineDash([5 / zoom, 4 / zoom]);

  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  ctx.strokeRect(bounds.minX, bounds.minY, width, height);

  // Corner handles
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffffff';
  const handleSize = 7 / zoom;
  const half = handleSize / 2;

  const corners = [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.minY },
    { x: bounds.minX, y: bounds.maxY },
    { x: bounds.maxX, y: bounds.maxY },
  ];

  for (const c of corners) {
    ctx.fillRect(c.x - half, c.y - half, handleSize, handleSize);
    ctx.strokeRect(c.x - half, c.y - half, handleSize, handleSize);
  }

  ctx.restore();
}

export function renderRemoteCursors(
  ctx: CanvasRenderingContext2D,
  peers: Map<string, RemotePeer>,
  zoom: number
) {
  peers.forEach((peer) => {
    if (!peer.cursor || !peer.targetCursor) return;

    // Linear interpolation (lerp) for silky 60FPS cursor gliding
    peer.cursor.x += (peer.targetCursor.x - peer.cursor.x) * 0.35;
    peer.cursor.y += (peer.targetCursor.y - peer.cursor.y) * 0.35;

    const { x, y } = peer.cursor;
    const scale = 1 / zoom; // Keep cursor & badge constant screen size

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);

    // Draw pointer arrow
    ctx.fillStyle = peer.color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 16);
    ctx.lineTo(4.5, 12.5);
    ctx.lineTo(11, 12.5);
    ctx.closePath();
    ctx.fill();

    // Draw username pill
    ctx.font = '600 11px sans-serif';
    const textWidth = ctx.measureText(peer.name).width;
    ctx.fillStyle = peer.color;
    ctx.beginPath();
    ctx.roundRect(10, 12, textWidth + 12, 20, 6);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.fillText(peer.name, 16, 25);

    ctx.restore();
  });
}