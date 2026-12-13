# CanvasSync — Real-Time Collaborative Whiteboard

**Live Demo:** [https://canvassync-alpha.vercel.app/](https://canvassync-alpha.vercel.app/)

A high-performance, infinite-canvas multiplayer whiteboard engineered from scratch with **HTML5 Canvas**, **TypeScript**, **WebSockets**, and **CRDTs**. Designed for low-latency collaboration, smooth 60 FPS rendering at scale, and conflict-free concurrent editing.

---

## Key Features

- **Infinite Canvas Engine:** Hardware-accelerated panning (`Space + Drag`), cursor-anchored exponential zooming, and High-DPI (`devicePixelRatio`) scaling with world-to-screen coordinate normalization.
- **Vector Drawing & Selection Tools:** Quadratic Bézier-smoothed freehand pen, rectangles, text notes, and bounding-box selection/translation.
- **Real-Time Multiplayer & Presence:** Binary WebSocket state synchronization with live linear-interpolated (`lerp`) remote cursors, user color badges, and active room presence counters.
- **Conflict-Free Concurrent Editing:** Powered by **Yjs (`Y.Map`) CRDTs** so simultaneous edits—even across concurrent bursts—merge deterministically without lock contention or data loss.
- **Per-User Undo/Redo:** Localized Command-Pattern history stack (`Ctrl/Cmd + Z` / `Ctrl/Cmd + Y`) that translates inverse operations into targeted `Y.Map` mutations without disrupting collaborators.
- **Cloud Persistence & Export:** Debounced cloud snapshots to **Neon PostgreSQL** with one-click export to **2× Retina PNG** and raw **JSON**.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, TypeScript, HTML5 Canvas 2D API, Tailwind CSS, Lucide Icons |
| **Sync & State** | Yjs (CRDT), `y-protocols`, `lib0` |
| **Backend** | Node.js, Express, `ws` (Native WebSockets) |
| **Pub/Sub & Cache** | Redis (Upstash Pub/Sub) |
| **Database** | PostgreSQL (Neon HTTP Serverless Driver) |
| **Deployment** | Vercel (Client), Render (WebSocket Server) |

---

## Architecture & Engineering Solutions

To handle thousands of vector objects and high-frequency cursor telemetry without degrading frame rates or overwhelming the database, the system decouples **rendering**, **ephemeral presence**, and **durable state**:

```text
┌───────────────────┐         WebSockets (Binary)         ┌──────────────────────┐
│   React Client    │ ◄─────────────────────────────────► │   Node.js WS Server  │
│  (HTML5 Canvas +  │                                     │     (Instance A)     │
│   Yjs Doc +       │         Ephemeral Presence          └──────────┬───────────┘
│   Quadtree Index) │ ─────── (Cursors / Selections) ───►            │
└───────────────────┘                                                ▼
                                                          ┌──────────────────────┐
                                                          │    Redis Pub/Sub     │
                                                          │  (Cross-Node Sync)   │
                                                          └──────────┬───────────┘
                                                                     │ Debounced Snapshots
                                                                     ▼
                                                          ┌──────────────────────┐
                                                          │  Neon PostgreSQL     │
                                                          │ (Durable Board State)│
                                                          └──────────────────────┘
```

### Core Optimizations

1. **Two-Bucket Render Loop & Quadtree Spatial Culling:** Separates active local drawing (`draftElementRef`) from committed shapes (`elementsRef`) to eliminate per-frame allocations, backed by a **Quadtree spatial index** ($O(\log N)$ viewport queries) that culls off-screen geometry.
2. **Ramer-Douglas-Peucker (RDP) Polyline Simplification:** Compresses raw pointer trajectories on stroke completion ($\epsilon = 1.5\text{ px}$), eliminating redundant collinear vertices before CRDT serialization.
3. **Decoupled Ephemeral Telemetry:** Streams ~30 Hz cursor coordinates over lightweight binary frames (`MSG_AWARENESS`) separate from persistent CRDT history (`MSG_SYNC`), smoothed client-side via `lerp` interpolation.
4. **Debounced Snapshots & Early-Frame Buffering:** Coalesces rapid CRDT mutations into 5-second debounced PostgreSQL snapshots (plus a final flush on room close) and buffers early WebSocket frames per socket during async room hydration to prevent dropped sync steps.

---

## Benchmark Results (20 Concurrent Peers)

Measured via `server/src/benchmark.ts` simulating 20 concurrent WebSocket clients drawing 200 curved freehand strokes (30,000 raw vertices) alongside 30 Hz cursor telemetry:

| Metric | Baseline (Unoptimized) | CanvasSync | Improvement |
| :--- | :--- | :--- | :--- |
| **Stroke Vertex Count** | 30,000 pts | 2,400 pts (RDP $\epsilon=1.5$) | **-92.0% vertices** |
| **Serialized Stroke Payload** | 1,338.3 KB | 99.4 KB | **-92.6% bandwidth** |
| **CRDT Convergence (20 peers)** | — | 200 / 200 elements | **100% conflict-free** |
| **PostgreSQL Snapshot Writes** | 200 writes | ~1–2 debounced snapshots | **~99% DB write reduction** |

---

## Local Setup

### 1. Backend (`server/`)

```bash
cd server
npm install
cp .env.example .env   # Configure DATABASE_URL (Neon) and REDIS_URL (Upstash)
npm run dev
```

### 2. Frontend (`client/`)

```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173` across multiple browser tabs sharing the same `?room=<id>` query parameter to test real-time multiplayer drawing, live cursors, per-user undo/redo, and PNG/JSON export.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `V` | Select & Move Tool |
| `P` | Freehand Pen Tool |
| `R` | Rectangle Tool |
| `T` | Text Note Tool |
| `Space + Drag` | Pan Infinite Canvas |
| `Scroll Wheel` | Cursor-Anchored Zoom |
| `Ctrl / Cmd + Z` | Per-User Undo |
| `Ctrl / Cmd + Y` | Per-User Redo |
| `Delete / Backspace` | Delete Selected Element |