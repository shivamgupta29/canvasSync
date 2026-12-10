import type { BoundingBox, Camera, Point } from '../types/board';

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 5.0;

/**
 * Convert mouse event pixel coordinates -> infinite canvas world coordinates
 */
export function screenToWorld(screen: Point, camera: Camera): Point {
  return {
    x: (screen.x - camera.x) / camera.zoom,
    y: (screen.y - camera.y) / camera.zoom,
  };
}

/**
 * Convert infinite canvas world coordinates -> screen pixels
 */
export function worldToScreen(world: Point, camera: Camera): Point {
  return {
    x: world.x * camera.zoom + camera.x,
    y: world.y * camera.zoom + camera.y,
  };
}

/**
 * Zoom centered on the cursor position so the point under the mouse stays fixed
 */
export function zoomAtPoint(
  camera: Camera,
  screenCursor: Point,
  zoomFactor: number
): Camera {
  const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom * zoomFactor));
  const worldBefore = screenToWorld(screenCursor, camera);

  return {
    zoom: newZoom,
    x: screenCursor.x - worldBefore.x * newZoom,
    y: screenCursor.y - worldBefore.y * newZoom,
  };
}

/**
 * Get the visible world rectangle (used later by Quadtree for viewport culling)
 */
export function getViewportBounds(
  camera: Camera,
  viewportWidth: number,
  viewportHeight: number
): BoundingBox {
  const topLeft = screenToWorld({ x: 0, y: 0 }, camera);
  const bottomRight = screenToWorld(
    { x: viewportWidth, y: viewportHeight },
    camera
  );

  return {
    minX: topLeft.x,
    minY: topLeft.y,
    maxX: bottomRight.x,
    maxY: bottomRight.y,
  };
}