import React, { useEffect, useRef, useState, useCallback } from 'react';
import { nanoid } from 'nanoid';
import type {
  BoardElement,
  Camera,
  Point,
  RectElement,
  StrokeElement,
  ToolType,
} from '../types/board';
import { getViewportBounds, screenToWorld, zoomAtPoint } from '../engine/camera';
import { renderElement, renderSelectionBox } from '../engine/renderer';
import {
  getElementBounds,
  isPointInElement,
  simplifyPoints,
  translateElement,
} from '../engine/geometry';
import { Quadtree } from '../engine/quadtree';
import { HistoryManager } from '../engine/history';
import { Toolbar } from './ToolBar';

const WORLD_BOUNDS = {
  minX: -50000,
  minY: -50000,
  maxX: 50000,
  maxY: 50000,
};

export const WhiteboardCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Camera & Pan/Zoom refs
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const isPanningRef = useRef(false);
  const isSpacePressedRef = useRef(false);
  const lastPointerRef = useRef<Point>({ x: 0, y: 0 });

  // Board State, Spatial Index & Command History refs
  const elementsRef = useRef<BoardElement[]>([]);
  const quadtreeRef = useRef<Quadtree>(new Quadtree(WORLD_BOUNDS));
  const historyRef = useRef<HistoryManager>(new HistoryManager());

  // Active Interaction refs
  const draftElementRef = useRef<BoardElement | null>(null);
  const dragStartWorldRef = useRef<Point | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const isDraggingSelectionRef = useRef(false);
  const moveStartSnapshotRef = useRef<BoardElement | null>(null);
  const visibleCountRef = useRef<number>(0);

  // UI State
  const [activeTool, setActiveTool] = useState<ToolType>('pen');
  const [activeColor, setActiveColor] = useState<string>('#0f172a');
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [hudCamera, setHudCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [elementCount, setElementCount] = useState<number>(0);
  const [visibleCount, setVisibleCount] = useState<number>(0);
  const [compressionStat, setCompressionStat] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const syncUiState = useCallback(() => {
    setElementCount(elementsRef.current.length);
    setHistoryState({
      canUndo: historyRef.current.canUndo,
      canRedo: historyRef.current.canRedo,
    });
  }, []);

  const rebuildSpatialIndex = useCallback(() => {
    const qt = new Quadtree(WORLD_BOUNDS);
    for (const el of elementsRef.current) {
      qt.insert(el);
    }
    quadtreeRef.current = qt;
  }, []);

  // Undo & Redo Handlers
  const handleUndo = useCallback(() => {
    const cmd = historyRef.current.undo();
    if (!cmd) return;

    if (cmd.type === 'add') {
      elementsRef.current = elementsRef.current.filter((el) => el.id !== cmd.elementId);
      if (selectedIdRef.current === cmd.elementId) selectedIdRef.current = null;
    } else if (cmd.type === 'delete' && cmd.before) {
      elementsRef.current.push(cmd.before);
    } else if (cmd.type === 'update' && cmd.before) {
      elementsRef.current = elementsRef.current.map((el) =>
        el.id === cmd.elementId ? cmd.before! : el
      );
    }

    rebuildSpatialIndex();
    syncUiState();
  }, [rebuildSpatialIndex, syncUiState]);

  const handleRedo = useCallback(() => {
    const cmd = historyRef.current.redo();
    if (!cmd) return;

    if (cmd.type === 'add' && cmd.after) {
      elementsRef.current.push(cmd.after);
    } else if (cmd.type === 'delete') {
      elementsRef.current = elementsRef.current.filter((el) => el.id !== cmd.elementId);
      if (selectedIdRef.current === cmd.elementId) selectedIdRef.current = null;
    } else if (cmd.type === 'update' && cmd.after) {
      elementsRef.current = elementsRef.current.map((el) =>
        el.id === cmd.elementId ? cmd.after! : el
      );
    }

    rebuildSpatialIndex();
    syncUiState();
  }, [rebuildSpatialIndex, syncUiState]);

  // 1. High-DPI Resize
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleResize = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = window.innerWidth;
      const height = window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 2. Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Undo / Redo
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        isSpacePressedRef.current = true;
        if (canvasRef.current) canvasRef.current.style.cursor = 'grab';
      } else if (e.key.toLowerCase() === 'v') {
        setActiveTool('select');
      } else if (e.key.toLowerCase() === 'p') {
        selectedIdRef.current = null;
        setActiveTool('pen');
      } else if (e.key.toLowerCase() === 'r') {
        selectedIdRef.current = null;
        setActiveTool('rect');
      } else if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        selectedIdRef.current
      ) {
        const target = elementsRef.current.find((el) => el.id === selectedIdRef.current);
        if (target) {
          historyRef.current.push({
            type: 'delete',
            elementId: target.id,
            before: target,
            after: null,
          });
          elementsRef.current = elementsRef.current.filter((el) => el.id !== target.id);
          selectedIdRef.current = null;
          rebuildSpatialIndex();
          syncUiState();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        isSpacePressedRef.current = false;
        isPanningRef.current = false;
        if (canvasRef.current) canvasRef.current.style.cursor = 'crosshair';
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleUndo, handleRedo, rebuildSpatialIndex, syncUiState]);

  // 3. Infinite Dot Grid
  const drawGrid = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number, camera: Camera) => {
      const baseGridSize = 40;
      const step = camera.zoom < 0.4 ? baseGridSize * 4 : baseGridSize;

      const worldLeft = -camera.x / camera.zoom;
      const worldTop = -camera.y / camera.zoom;
      const worldRight = (width - camera.x) / camera.zoom;
      const worldBottom = (height - camera.y) / camera.zoom;

      const startX = Math.floor(worldLeft / step) * step;
      const startY = Math.floor(worldTop / step) * step;

      ctx.fillStyle = '#cbd5e1';
      const dotRadius = Math.max(1, 1.5 / camera.zoom);

      for (let x = startX; x < worldRight; x += step) {
        for (let y = startY; y < worldBottom; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
    []
  );

  // 4. 60FPS Render Loop with Quadtree Viewport Culling
  useEffect(() => {
    let animationFrameId: number;

    const render = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = window.devicePixelRatio || 1;
        const width = canvas.width / dpr;
        const height = canvas.height / dpr;
        const camera = cameraRef.current;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, width, height);

        ctx.save();
        ctx.translate(camera.x, camera.y);
        ctx.scale(camera.zoom, camera.zoom);

        drawGrid(ctx, width, height, camera);

        // Query Quadtree for ONLY elements visible inside current camera viewport
        const viewportBounds = getViewportBounds(camera, width, height);
        const visibleElements = quadtreeRef.current.query(viewportBounds);

        // Preserve original draw z-order
        const visibleSet = new Set(visibleElements.map((el) => el.id));
        let renderedCount = 0;

        for (const el of elementsRef.current) {
          if (!visibleSet.has(el.id)) continue;
          renderedCount++;
          renderElement(ctx, el);
          if (el.id === selectedIdRef.current) {
            renderSelectionBox(ctx, getElementBounds(el), camera.zoom);
          }
        }

        if (visibleCountRef.current !== renderedCount) {
          visibleCountRef.current = renderedCount;
          setVisibleCount(renderedCount);
        }

        // Render active draft on top
        if (draftElementRef.current) {
          renderElement(ctx, draftElementRef.current);
        }

        ctx.restore();
      }
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animationFrameId);
  }, [drawGrid]);

  // 5. Pointer Handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);

    if (isSpacePressedRef.current || e.button === 1) {
      isPanningRef.current = true;
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.style.cursor = 'grabbing';
      return;
    }

    if (e.button !== 0) return;

    const worldPoint = screenToWorld(
      { x: e.clientX, y: e.clientY },
      cameraRef.current
    );
    dragStartWorldRef.current = worldPoint;

    if (activeTool === 'select') {
      let hitElement: BoardElement | null = null;
      for (let i = elementsRef.current.length - 1; i >= 0; i--) {
        if (isPointInElement(worldPoint, elementsRef.current[i])) {
          hitElement = elementsRef.current[i];
          break;
        }
      }

      if (hitElement) {
        selectedIdRef.current = hitElement.id;
        isDraggingSelectionRef.current = true;
        moveStartSnapshotRef.current = structuredClone(hitElement);
      } else {
        selectedIdRef.current = null;
        isDraggingSelectionRef.current = false;
        moveStartSnapshotRef.current = null;
      }
      return;
    }

    selectedIdRef.current = null;

    if (activeTool === 'pen') {
      const newStroke: StrokeElement = {
        id: nanoid(),
        type: 'stroke',
        color: activeColor,
        strokeWidth,
        points: [worldPoint],
        createdBy: 'local-user',
        updatedAt: Date.now(),
      };
      draftElementRef.current = newStroke;
    } else if (activeTool === 'rect') {
      const newRect: RectElement = {
        id: nanoid(),
        type: 'rect',
        color: activeColor,
        strokeWidth,
        x: worldPoint.x,
        y: worldPoint.y,
        width: 0,
        height: 0,
        createdBy: 'local-user',
        updatedAt: Date.now(),
      };
      draftElementRef.current = newRect;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const currentScreen = { x: e.clientX, y: e.clientY };

    if (isPanningRef.current) {
      const dx = currentScreen.x - lastPointerRef.current.x;
      const dy = currentScreen.y - lastPointerRef.current.y;
      cameraRef.current = {
        ...cameraRef.current,
        x: cameraRef.current.x + dx,
        y: cameraRef.current.y + dy,
      };
      lastPointerRef.current = currentScreen;
      setHudCamera(cameraRef.current);
      return;
    }

    const startWorld = dragStartWorldRef.current;
    if (!startWorld) return;

    const currentWorld = screenToWorld(currentScreen, cameraRef.current);

    if (
      activeTool === 'select' &&
      isDraggingSelectionRef.current &&
      selectedIdRef.current
    ) {
      const dx = currentWorld.x - startWorld.x;
      const dy = currentWorld.y - startWorld.y;

      elementsRef.current = elementsRef.current.map((el) =>
        el.id === selectedIdRef.current ? translateElement(el, dx, dy) : el
      );
      dragStartWorldRef.current = currentWorld;
      return;
    }

    const draft = draftElementRef.current;
    if (!draft) return;

    if (draft.type === 'stroke') {
      draft.points.push(currentWorld);
    } else if (draft.type === 'rect') {
      draft.x = Math.min(startWorld.x, currentWorld.x);
      draft.y = Math.min(startWorld.y, currentWorld.y);
      draft.width = Math.abs(currentWorld.x - startWorld.x);
      draft.height = Math.abs(currentWorld.y - startWorld.y);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.releasePointerCapture(e.pointerId);

    if (isPanningRef.current) {
      isPanningRef.current = false;
      e.currentTarget.style.cursor = isSpacePressedRef.current ? 'grab' : 'crosshair';
      return;
    }

    // Finalize drag-to-move command in Undo History & Quadtree
    if (isDraggingSelectionRef.current && selectedIdRef.current && moveStartSnapshotRef.current) {
      const movedElement = elementsRef.current.find((el) => el.id === selectedIdRef.current);
      if (movedElement) {
        historyRef.current.push({
          type: 'update',
          elementId: movedElement.id,
          before: moveStartSnapshotRef.current,
          after: structuredClone(movedElement),
        });
        rebuildSpatialIndex();
        syncUiState();
      }
      isDraggingSelectionRef.current = false;
      moveStartSnapshotRef.current = null;
    }

    if (draftElementRef.current) {
      const finalized = draftElementRef.current;

      if (finalized.type === 'stroke' && finalized.points.length > 2) {
        const rawCount = finalized.points.length;
        finalized.points = simplifyPoints(finalized.points, 1.5);
        const compressedCount = finalized.points.length;
        const savedPct = Math.round((1 - compressedCount / rawCount) * 100);
        setCompressionStat(`RDP: ${rawCount} → ${compressedCount} pts (-${savedPct}%)`);
      }

      elementsRef.current.push(finalized);
      historyRef.current.push({
        type: 'add',
        elementId: finalized.id,
        before: null,
        after: structuredClone(finalized),
      });

      draftElementRef.current = null;
      rebuildSpatialIndex();
      syncUiState();
    }

    dragStartWorldRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const zoomIntensity = 0.0015;
    const zoomFactor = Math.exp(-e.deltaY * zoomIntensity);
    cameraRef.current = zoomAtPoint(
      cameraRef.current,
      { x: e.clientX, y: e.clientY },
      zoomFactor
    );
    setHudCamera(cameraRef.current);
  };

  const handleClearBoard = () => {
    elementsRef.current = [];
    draftElementRef.current = null;
    selectedIdRef.current = null;
    historyRef.current.clear();
    rebuildSpatialIndex();
    syncUiState();
    setCompressionStat(null);
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden select-none">
      <Toolbar
        activeTool={activeTool}
        setActiveTool={setActiveTool}
        activeColor={activeColor}
        setActiveColor={setActiveColor}
        strokeWidth={strokeWidth}
        setStrokeWidth={setStrokeWidth}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={historyState.canUndo}
        canRedo={historyState.canRedo}
        onClearBoard={handleClearBoard}
      />

      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        className={`block touch-none ${
          activeTool === 'select' ? 'cursor-default' : 'cursor-crosshair'
        }`}
      />

      <div className="fixed bottom-4 left-4 bg-white/90 backdrop-blur border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-600 shadow-sm flex gap-4">
        <span>Zoom: {Math.round(hudCamera.zoom * 100)}%</span>
        <span>
          Rendered: {visibleCount} / {elementCount}
        </span>
        {compressionStat && (
          <span className="text-emerald-600 font-semibold">{compressionStat}</span>
        )}
        <span className="text-slate-400">
          [V] Select • [P] Pen • [R] Rect • [Ctrl+Z] Undo
        </span>
      </div>
    </div>
  );
};