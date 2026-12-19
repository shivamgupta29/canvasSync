import type { BoardElement, BoundingBox } from '../types/board';
import { getElementBounds } from './geometry';

interface QuadItem {
  element: BoardElement;
  bounds: BoundingBox;
}

function intersects(a: BoundingBox, b: BoundingBox): boolean {
  return !(
    a.maxX < b.minX ||
    a.minX > b.maxX ||
    a.maxY < b.minY ||
    a.minY > b.maxY
  );
}

export class Quadtree {
  private boundary: BoundingBox;
  private capacity: number;
  private depth: number;
  private maxDepth: number;
  private items: QuadItem[] = [];
  private overflow: QuadItem[] = []; // Root-only list for elements outside boundary
  private divided = false;

  private nw?: Quadtree;
  private ne?: Quadtree;
  private sw?: Quadtree;
  private se?: Quadtree;

  constructor(
    boundary: BoundingBox,
    capacity = 8,
    depth = 0,
    maxDepth = 8
  ) {
    this.boundary = boundary;
    this.capacity = capacity;
    this.depth = depth;
    this.maxDepth = maxDepth;
  }

  private subdivide(): void {
    const { minX, minY, maxX, maxY } = this.boundary;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const nextDepth = this.depth + 1;

    this.nw = new Quadtree({ minX, minY, maxX: midX, maxY: midY }, this.capacity, nextDepth, this.maxDepth);
    this.ne = new Quadtree({ minX: midX, minY, maxX, maxY: midY }, this.capacity, nextDepth, this.maxDepth);
    this.sw = new Quadtree({ minX, minY: midY, maxX: midX, maxY }, this.capacity, nextDepth, this.maxDepth);
    this.se = new Quadtree({ minX: midX, minY: midY, maxX, maxY }, this.capacity, nextDepth, this.maxDepth);

    this.divided = true;
  }

  insert(element: BoardElement, precomputedBounds?: BoundingBox): boolean {
    const bounds = precomputedBounds ?? getElementBounds(element);
    if (!intersects(this.boundary, bounds)) {
      if (this.depth === 0) {
        this.overflow.push({ element, bounds });
        return true;
      }
      return false;
    }

    if (this.items.length < this.capacity || this.depth >= this.maxDepth) {
      this.items.push({ element, bounds });
      return true;
    }

    if (!this.divided) {
      this.subdivide();
    }

    // Insert into all overlapping child quadrants
    this.nw!.insert(element, bounds);
    this.ne!.insert(element, bounds);
    this.sw!.insert(element, bounds);
    this.se!.insert(element, bounds);
    return true;
  }

  query(range: BoundingBox): BoardElement[] {
    const found = new Map<string, BoardElement>();
    this.queryNode(range, found);

    // Check overflow items on the root node so out-of-bounds elements still render
    if (this.depth === 0 && this.overflow.length > 0) {
      for (const item of this.overflow) {
        if (intersects(item.bounds, range)) {
          found.set(item.element.id, item.element);
        }
      }
    }

    return Array.from(found.values());
  }

  private queryNode(range: BoundingBox, found: Map<string, BoardElement>): void {
    if (!intersects(this.boundary, range)) {
      return;
    }

    for (const item of this.items) {
      if (intersects(item.bounds, range)) {
        found.set(item.element.id, item.element);
      }
    }

    if (this.divided) {
      this.nw!.queryNode(range, found);
      this.ne!.queryNode(range, found);
      this.sw!.queryNode(range, found);
      this.se!.queryNode(range, found);
    }
  }
}