import React from 'react';
import {
  Pencil,
  Square,
  Type,
  MousePointer2,
  Trash2,
  Undo2,
  Redo2,
  Download,
  FileJson,
} from 'lucide-react';
import type { ToolType } from '../types/board';

interface ToolbarProps {
  activeTool: ToolType;
  setActiveTool: (tool: ToolType) => void;
  activeColor: string;
  setActiveColor: (color: string) => void;
  strokeWidth: number;
  setStrokeWidth: (width: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onExportPng: () => void;
  onExportJson: () => void;
  onClearBoard: () => void;
}

const COLORS = ['#0f172a', '#ef4444', '#2563eb', '#16a34a', '#d97706', '#9333ea'];
const WIDTHS = [2, 4, 8];

export const Toolbar: React.FC<ToolbarProps> = ({
  activeTool,
  setActiveTool,
  activeColor,
  setActiveColor,
  strokeWidth,
  setStrokeWidth,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExportPng,
  onExportJson,
  onClearBoard,
}) => {
  return (
    <div className="fixed top-4 left-1/2 -translate-x-1/2 z-10 bg-white/95 backdrop-blur border border-slate-200 shadow-lg rounded-2xl px-3 py-2 flex items-center gap-3">
      {/* Tool Selector */}
      <div className="flex items-center gap-1 pr-3 border-r border-slate-200">
        <button
          onClick={() => setActiveTool('select')}
          title="Select (V)"
          className={`p-2 rounded-xl transition ${
            activeTool === 'select'
              ? 'bg-blue-100 text-blue-600'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <MousePointer2 size={18} />
        </button>

        <button
          onClick={() => setActiveTool('pen')}
          title="Pen (P)"
          className={`p-2 rounded-xl transition ${
            activeTool === 'pen'
              ? 'bg-blue-100 text-blue-600'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Pencil size={18} />
        </button>

        <button
          onClick={() => setActiveTool('rect')}
          title="Rectangle (R)"
          className={`p-2 rounded-xl transition ${
            activeTool === 'rect'
              ? 'bg-blue-100 text-blue-600'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Square size={18} />
        </button>

        <button
          onClick={() => setActiveTool('text')}
          title="Text (T)"
          className={`p-2 rounded-xl transition ${
            activeTool === 'text'
              ? 'bg-blue-100 text-blue-600'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Type size={18} />
        </button>
      </div>

      {/* Color Swatches */}
      <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
        {COLORS.map((color) => (
          <button
            key={color}
            onClick={() => setActiveColor(color)}
            style={{ backgroundColor: color }}
            className={`w-5 h-5 rounded-full transition-transform ${
              activeColor === color
                ? 'scale-125 ring-2 ring-offset-2 ring-blue-500'
                : 'hover:scale-110'
            }`}
          />
        ))}
      </div>

      {/* Stroke Widths */}
      <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
        {WIDTHS.map((w) => (
          <button
            key={w}
            onClick={() => setStrokeWidth(w)}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition ${
              strokeWidth === w
                ? 'bg-slate-200 text-slate-900'
                : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            <div
              className="rounded-full bg-current"
              style={{ width: w + 2, height: w + 2 }}
            />
          </button>
        ))}
      </div>

      {/* Undo / Redo */}
      <div className="flex items-center gap-1 pr-3 border-r border-slate-200">
        <button
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
          className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition"
        >
          <Undo2 size={18} />
        </button>

        <button
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Y)"
          className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none transition"
        >
          <Redo2 size={18} />
        </button>
      </div>

      {/* Export & Clear */}
      <div className="flex items-center gap-1">
        <button
          onClick={onExportPng}
          title="Export as PNG"
          className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 transition"
        >
          <Download size={18} />
        </button>

        <button
          onClick={onExportJson}
          title="Export as JSON"
          className="p-2 rounded-xl text-slate-600 hover:bg-slate-100 transition"
        >
          <FileJson size={18} />
        </button>

        <button
          onClick={onClearBoard}
          title="Clear Canvas"
          className="p-2 rounded-xl text-red-500 hover:bg-red-50 transition"
        >
          <Trash2 size={18} />
        </button>
      </div>
    </div>
  );
};