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

## Architecture & Trade-offs

* **CRDT Sync (`Y.Map`):** Board elements are stored as values in a flat `Y.Map` keyed by element ID, synchronized over binary WebSockets (`ws`) using `y-protocols/sync`. Concurrent edits to **different** elements merge conflict-free; concurrent edits to the **same element** resolve as **last-writer-wins (LWW)**.
* **Ephemeral Presence:** Cursor positions and selections travel on a separate `MSG_AWARENESS` binary channel so high-frequency pointer updates never bloat the Yjs document history or trigger DB snapshots.
* **Redis Pub/Sub:** Used strictly for **cross-instance WebSocket fan-out** (tagged with `INSTANCE_ID` to prevent echo loops), not as a read cache.
* **Spatial Indexing (Quadtree):** Partitions elements inside `±50,000` world bounds for viewport culling. Out-of-bounds elements are stored in a root `overflow` list so nothing is silently dropped.
* **Persistence:** Mutations are coalesced into 5-second debounced full-state snapshots written to Neon PostgreSQL, with a final flush when the last socket leaves a room.
* **Access Model:** Rooms are currently **anyone with the link** (no accounts or authentication).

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

## Benchmarks

Run locally with `cd server && npx tsx src/benchmark.ts` (20 concurrent WebSocket clients, 10 strokes/client + 1 concurrent same-element LWW edit, **local echo excluded** from latency):

| Metric | Measured Result |
| --- | --- |
| Remote deliveries | 3,800 (20 peers) |
| All-peer convergence | 201 / 201 elements (100% match) |
| Concurrent same-element LWW | PASS (1 unique value across all peers) |
| Sync latency (p50 / p95 / p99) | **37.10 ms / 130.49 ms / 202.28 ms** |
| Session duration | 1.37 s |
| RDP simplification (`ε = 1.5px`, synthetic sine fallback) | 30,000 → 2,400 pts (**-92.0%**), 1,338.3 KB → 99.4 KB (**-92.6%**) |

## Limitations & Trade-offs

* **Last-Writer-Wins per element:** Replacing an element object in a flat `Y.Map` keeps the data model simple, but simultaneous edits to different fields of the *same* shape (e.g., color vs. position) overwrite each other.
* **Full-state snapshots:** `Y.encodeStateAsUpdate` writes the entire room snapshot every 5s when dirty; at very large board sizes, incremental update logs with periodic compaction would be needed.
* **No authentication:** Rooms are link-accessible only; no role-based permissions or ownership checks.
* **Worst-case Quadtree:** Highly clustered strokes inside a small region degrade past average-case pruning, though the `maxDepth = 8` cap prevents unbounded subdivision.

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