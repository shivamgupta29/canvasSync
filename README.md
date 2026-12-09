# CanvasSync — Real-Time Collaborative Whiteboard

A high-performance, infinite-canvas multiplayer whiteboard built from scratch with **HTML5 Canvas**, **TypeScript**, **WebSockets**, and **CRDTs**. Designed for low-latency collaboration, smooth 60 FPS rendering at scale, and conflict-free concurrent editing.

---

##  Key Features

- **Infinite Canvas Engine:** Smooth hardware-accelerated panning and cursor-centered zooming with full world-to-screen coordinate normalization.
- **Rich Vector Toolset:** Freehand pressure-smoothed pen, geometric shapes (rectangles, ellipses, arrows, lines), sticky notes, and text boxes.
- **Real-Time Multiplayer & Presence:** Sub-50ms state synchronization with live remote cursors, user color badges, and active selection outlines.
- **Conflict-Free Concurrent Editing:** Powered by **Yjs (CRDT)** so simultaneous edits—even after temporary offline disconnects—merge deterministically without locking or data loss.
- **Per-User Undo/Redo:** Localized command history stack (`Ctrl+Z` / `Ctrl+Y`) that reverts only *your* operations without disrupting collaborators.
- **Export & Persistence:** Automatic cloud persistence with one-click export to **PNG**, **SVG**, and raw **JSON**.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, TypeScript, HTML5 Canvas API, Tailwind CSS |
| **Sync & State** | Yjs (CRDT), `y-protocols` (Awareness) |
| **Backend** | Node.js, Express, `ws` (Native WebSockets) |
| **Pub/Sub & Cache** | Redis (Upstash) |
| **Database** | PostgreSQL (Neon / Supabase) |
| **Deployment** | Vercel (Client), Render / Railway (WebSocket Server) |

---

## Architecture & Engineering Solutions

To handle thousands of vector objects and high-frequency cursor telemetry without degrading frame rates or overwhelming the database, the system separates **rendering**, **ephemeral presence**, and **durable state**:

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
                                                          │      PostgreSQL      │
                                                          │ (Durable Board State)│
                                                          └──────────────────────┘