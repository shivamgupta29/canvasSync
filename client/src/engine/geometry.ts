import type { BoardElement, BoundingBox, Point } from '../types/board';

/**
 * Perpendicular distance from point P to line segment AB
 */
function perpendicularDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  if (dx === 0 && dy === 0) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }

  const num = Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x);
  const den = Math.hypot(dx, dy);
  return num / den;
}

/**
 * Ramer-Douglas-Peucker (RDP) polyline simplification
 * Strips redundant points while keeping curve deviations within `epsilon`
 */
export function simplifyPoints(points: Point[], epsilon = 1.5): Point[] {
  if (points.length <= 2) return points;

  let maxDistance = 0;
  let index = 0;
  const end = points.length - 1;

  for (let i = 1; i < end; i++) {
    const d = perpendicularDistance(points[i], points[0], points[end]);
    if (d > maxDistance) {
      index = i;
      maxDistance = d;
    }
  }

  if (maxDistance > epsilon) {
    const left = simplifyPoints(points.slice(0, index + 1), epsilon);
    const right = simplifyPoints(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [points[0], points[end]];
}

/**
 * Compute world-space BoundingBox for any BoardElement
 */
export function getElementBounds(element: BoardElement): BoundingBox {
  const pad = element.strokeWidth / 2 + 4; // Slight padding for easier clicking

  switch (element.type) {
    case 'rect':
      return {
        minX: element.x - pad,
        minY: element.y - pad,
        maxX: element.x + element.width + pad,
        maxY: element.y + element.height + pad,
      };

    case 'stroke': {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const pt of element.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }

      return {
        minX: minX - pad,
        minY: minY - pad,
        maxX: maxX + pad,
        maxY: maxY + pad,
      };
    }

    case 'text':
      return {
        minX: element.x - pad,
        minY: element.y - element.fontSize - pad,
        maxX: element.x + element.text.length * (element.fontSize * 0.6) + pad,
        maxY: element.y + pad,
      };
  }
}

/**
 * Check if a world coordinate falls inside an element's bounding box
 */
export function isPointInElement(point: Point, element: BoardElement): boolean {
  const b = getElementBounds(element);
  return (
    point.x >= b.minX &&
    point.x <= b.maxX &&
    point.y >= b.minY &&
    point.y <= b.maxY
  );
}

/**
 * Return a translated copy of a BoardElement shifted by (dx, dy)
 */
export function translateElement(
  element: BoardElement,
  dx: number,
  dy: number
): BoardElement {
  switch (element.type) {
    case 'rect':
    case 'text':
      return {
        ...element,
        x: element.x + dx,
        y: element.y + dy,
        updatedAt: Date.now(),
      };
    case 'stroke':
      return {
        ...element,
        points: element.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })),
        updatedAt: Date.now(),
      };
  }
}