import React, { useEffect, useRef, useState, useCallback } from 'react';
import { nanoid } from 'nanoid';
import type {
  BoardElement,
  Camera,
  Point,
  RectElement,
  StrokeElement,
  TextElement,
  ToolType,
} from '../types/board';
import { getViewportBounds, screenToWorld, zoomAtPoint } from '../engine/camera';
import {
  renderElement,
  renderRemoteCursors,
  renderSelectionBox,
} from '../engine/renderer';
import {
  getElementBounds,
  isPointInElement,
  simplifyPoints,
  translateElement,
} from '../engine/geometry';
import { Quadtree } from '../engine/quadtree';
import { HistoryManager } from '../engine/history';
import { exportBoardAsPng, exportBoardAsJson } from '../engine/export';
import { useYjsBoard } from '../sync/useYjsBoard';
import { Toolbar } from './ToolBar';

const WORLD_BOUNDS = {
  minX: -50000,
  minY: -50000,
  maxX: 50000,
  maxY: 50000,
};

function getRoomIdFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  let room = params.get('room');
  if (!room) {
    room = nanoid(8);
    params.set('room', room);
    window.history.replaceState({}, '', `?${params.toString()}`);
  }
  return room;
}

export const WhiteboardCanvas: React.FC = () => {
  const [roomId] = useState(getRoomIdFromUrl);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Camera & Pan/Zoom refs
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const isPanningRef = useRef(false);
  const isSpacePressedRef = useRef(false);
  const lastPointerRef = useRef<Point>({ x: 0, y: 0 });
  const lastCursorSentRef = useRef<number>(0);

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

  const rebuildSpatialIndex = useCallback(() => {
    const qt = new Quadtree(WORLD_BOUNDS);
    for (const el of elementsRef.current) {
      qt.insert(el);
    }
    quadtreeRef.current = qt;
  }, []);

  // Callback triggered whenever local OR remote Yjs updates arrive
  const handleRemoteOrLocalElements = useCallback(
    (updatedElements: BoardElement[]) => {
      elementsRef.current = updatedElements;
      rebuildSpatialIndex();
      setElementCount(updatedElements.length);
    },
    [rebuildSpatialIndex]
  );

  const {
    doc,
    yElements,
    localUser,
    peersRef,
    connectionStatus,
    peerCount,
    broadcastPresence,
  } = useYjsBoard(roomId, handleRemoteOrLocalElements);

  const syncHistoryUi = useCallback(() => {
    setHistoryState({
      canUndo: historyRef.current.canUndo,
      canRedo: historyRef.current.canRedo,
    });
  }, []);

  // Per-User Multiplayer Undo & Redo via Y.Map mutations
  const handleUndo = useCallback(() => {
    const cmd = historyRef.current.undo();
    if (!cmd) return;

    doc.transact(() => {
      if (cmd.type === 'add') {
        yElements.delete(cmd.elementId);
        if (selectedIdRef.current === cmd.elementId) selectedIdRef.current = null;
      } else if (cmd.type === 'delete' && cmd.before) {
        yElements.set(cmd.elementId, cmd.before);
      } else if (cmd.type === 'update' && cmd.before) {
        yElements.set(cmd.elementId, cmd.before);
      }
    });

    syncHistoryUi();
  }, [doc, yElements, syncHistoryUi]);

  const handleRedo = useCallback(() => {
    const cmd = historyRef.current.redo();
    if (!cmd) return;

    doc.transact(() => {
      if (cmd.type === 'add' && cmd.after) {
        yElements.set(cmd.elementId, cmd.after);
      } else if (cmd.type === 'delete') {
        yElements.delete(cmd.elementId);
        if (selectedIdRef.current === cmd.elementId) selectedIdRef.current = null;
      } else if (cmd.type === 'update' && cmd.after) {
        yElements.set(cmd.elementId, cmd.after);
      }
    });

    syncHistoryUi();
  }, [doc, yElements, syncHistoryUi]);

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
      } else if (e.key.toLowerCase() === 't') {
        selectedIdRef.current = null;
        setActiveTool('text');
      } else if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        selectedIdRef.current
      ) {
        const target = yElements.get(selectedIdRef.current);
        if (target) {
          historyRef.current.push({
            type: 'delete',
            elementId: target.id,
            before: structuredClone(target),
            after: null,
          });
          yElements.delete(target.id);
          selectedIdRef.current = null;
          syncHistoryUi();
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
  }, [handleUndo, handleRedo, yElements, syncHistoryUi]);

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

  // 4. 60FPS Render Loop (Quadtree Culling + Remote Cursors)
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

        const viewportBounds = getViewportBounds(camera, width, height);
        const visibleElements = quadtreeRef.current.query(viewportBounds);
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

        if (draftElementRef.current) {
          renderElement(ctx, draftElementRef.current);
        }

        // Render live multiplayer cursors on top
        renderRemoteCursors(ctx, peersRef.current, camera.zoom);

        ctx.restore();
      }
      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animationFrameId);
  }, [drawGrid, peersRef]);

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
      broadcastPresence(worldPoint, selectedIdRef.current);
      return;
    }

    selectedIdRef.current = null;

    if (activeTool === 'pen') {
      draftElementRef.current = {
        id: nanoid(),
        type: 'stroke',
        color: activeColor,
        strokeWidth,
        points: [worldPoint],
        createdBy: localUser.clientId,
        updatedAt: Date.now(),
      } satisfies StrokeElement;
    } else if (activeTool === 'rect') {
      draftElementRef.current = {
        id: nanoid(),
        type: 'rect',
        color: activeColor,
        strokeWidth,
        x: worldPoint.x,
        y: worldPoint.y,
        width: 0,
        height: 0,
        createdBy: localUser.clientId,
        updatedAt: Date.now(),
      } satisfies RectElement;
    } else if (activeTool === 'text') {
      const text = window.prompt('Enter text:');
      if (text && text.trim()) {
        const newText: TextElement = {
          id: nanoid(),
          type: 'text',
          color: activeColor,
          strokeWidth,
          x: worldPoint.x,
          y: worldPoint.y,
          text: text.trim(),
          fontSize: 20,
          createdBy: localUser.clientId,
          updatedAt: Date.now(),
        };
        yElements.set(newText.id, newText);
        historyRef.current.push({
          type: 'add',
          elementId: newText.id,
          before: null,
          after: structuredClone(newText),
        });
        syncHistoryUi();
      }
      setActiveTool('select');
      dragStartWorldRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const currentScreen = { x: e.clientX, y: e.clientY };
    const currentWorld = screenToWorld(currentScreen, cameraRef.current);

    // Throttle cursor telemetry to ~30Hz (every 33ms)
    const now = performance.now();
    if (now - lastCursorSentRef.current > 33) {
      broadcastPresence(currentWorld, selectedIdRef.current);
      lastCursorSentRef.current = now;
    }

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

    if (
      activeTool === 'select' &&
      isDraggingSelectionRef.current &&
      selectedIdRef.current
    ) {
      const dx = currentWorld.x - startWorld.x;
      const dy = currentWorld.y - startWorld.y;

      const currentEl = yElements.get(selectedIdRef.current);
      if (currentEl) {
        yElements.set(selectedIdRef.current, translateElement(currentEl, dx, dy));
      }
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

    if (isDraggingSelectionRef.current && selectedIdRef.current && moveStartSnapshotRef.current) {
      const movedElement = yElements.get(selectedIdRef.current);
      if (movedElement) {
        historyRef.current.push({
          type: 'update',
          elementId: movedElement.id,
          before: moveStartSnapshotRef.current,
          after: structuredClone(movedElement),
        });
        syncHistoryUi();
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

      // Commit to shared Yjs CRDT Map
      yElements.set(finalized.id, finalized);
      historyRef.current.push({
        type: 'add',
        elementId: finalized.id,
        before: null,
        after: structuredClone(finalized),
      });

      draftElementRef.current = null;
      syncHistoryUi();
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
    doc.transact(() => {
      yElements.clear();
    });
    draftElementRef.current = null;
    selectedIdRef.current = null;
    historyRef.current.clear();
    syncHistoryUi();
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
        onExportPng={() => exportBoardAsPng(elementsRef.current, roomId)}
        onExportJson={() => exportBoardAsJson(elementsRef.current, roomId)}
        onClearBoard={handleClearBoard}
      />

      {/* Room & Multiplayer Status Pill */}
      <div className="fixed top-4 right-4 z-10 bg-white/95 backdrop-blur border border-slate-200 shadow-sm rounded-xl px-3 py-2 text-xs flex items-center gap-3">
        <span className="flex items-center gap-1.5 font-medium text-slate-700">
          <span
            className={`w-2 h-2 rounded-full ${
              connectionStatus === 'connected'
                ? 'bg-emerald-500'
                : connectionStatus === 'connecting'
                ? 'bg-amber-400'
                : 'bg-red-500'
            }`}
          />
          Room: <code className="font-mono font-bold">{roomId}</code>
        </span>
        <span className="text-slate-300">|</span>
        <span className="text-slate-600">
          {peerCount + 1} online ({localUser.name})
        </span>
      </div>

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
      </div>
    </div>
  );
};