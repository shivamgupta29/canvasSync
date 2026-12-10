export type ToolType = 'select' | 'pen' | 'rect' | 'text';

export interface Point {
  x: number;
  y: number;
}

export interface Camera {
  x: number;    // World X offset
  y: number;    // World Y offset
  zoom: number; // Scale factor (1 = 100%)
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface BaseElement {
  id: string;
  type: 'stroke' | 'rect' | 'text';
  color: string;
  strokeWidth: number;
  createdBy: string;
  updatedAt: number;
}

export interface StrokeElement extends BaseElement {
  type: 'stroke';
  points: Point[];
}

export interface RectElement extends BaseElement {
  type: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextElement extends BaseElement {
  type: 'text';
  x: number;
  y: number;
  text: string;
  fontSize: number;
}

export type BoardElement = StrokeElement | RectElement | TextElement;