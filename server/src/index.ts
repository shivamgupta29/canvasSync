import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');

import http from 'http';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import dotenv from 'dotenv';
import { initDb, loadBoardSnapshot, saveBoardSnapshot } from './services/db.js';
import {
  INSTANCE_ID,
  publishRoomMessage,
  redisSub,
} from './services/redis.js';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const MAX_WS_PAYLOAD_BYTES = 1024 * 1024; // 1 MB hard cap

const app = express();
app.use(cors({ origin: CORS_ORIGIN }));
app.use(express.json());

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SNAPSHOT_DEBOUNCE_MS = 5000;

interface Room {
  doc: Y.Doc;
  conns: Set<WebSocket>;
  saveTimer: NodeJS.Timeout | null;
  dirty: boolean;
}

const rooms = new Map<string, Room>();
const roomInitPromises = new Map<string, Promise<Room>>();
let snapshotSaves = 0;

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    instance: INSTANCE_ID,
    activeRooms: rooms.size,
    snapshotSaves,
  });
});

function scheduleSnapshotSave(roomId: string, room: Room) {
  room.dirty = true;
  if (room.saveTimer) clearTimeout(room.saveTimer);

  room.saveTimer = setTimeout(async () => {
    try {
      const fullState = Y.encodeStateAsUpdate(room.doc);
      await saveBoardSnapshot(roomId, fullState);
      snapshotSaves += 1;
      room.dirty = false;
      room.saveTimer = null;
      console.log(`[DB] Saved snapshot for room ${roomId} (${fullState.byteLength} bytes)`);
    } catch (err) {
      console.error(`[DB] Snapshot save failed for room ${roomId}:`, err);
    }
  }, SNAPSHOT_DEBOUNCE_MS);
}

async function getOrCreateRoom(roomId: string): Promise<Room> {
  const existing = rooms.get(roomId);
  if (existing) return existing;

  // Deduplicate concurrent room initializations when multiple clients join simultaneously
  const inFlight = roomInitPromises.get(roomId);
  if (inFlight) return inFlight;

  const initPromise = (async () => {
    const doc = new Y.Doc();
    const room: Room = { doc, conns: new Set(), saveTimer: null, dirty: false };

    // 1. Hydrate from PostgreSQL FIRST (before exposing room in `rooms`)
    try {
      const savedState = await loadBoardSnapshot(roomId);
      if (savedState) {
        Y.applyUpdate(doc, savedState, 'db-load');
        console.log(`[DB] Hydrated room ${roomId} (${savedState.byteLength} bytes)`);
      }
    } catch (err) {
      console.error(`[DB] Failed to load snapshot for room ${roomId}:`, err);
    }

    // 2. Subscribe to Redis Pub/Sub channel for cross-instance sync
    await redisSub.subscribe(`room:${roomId}`);

    // 3. Attach CRDT update listener before exposing the room
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'db-load') return;

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const message = encoding.toUint8Array(encoder);

      // Send to local clients on this Node instance
      room.conns.forEach((client) => {
        if (client !== origin && client.readyState === WebSocket.OPEN) {
          client.send(message);
        }
      });

      // Forward to other Node instances via Redis (unless this update came from Redis)
      if (origin !== 'redis') {
        publishRoomMessage(roomId, message).catch(console.error);
        scheduleSnapshotSave(roomId, room);
      }
    });

    // 4. Only publish to `rooms` once fully hydrated, subscribed, and wired up
    rooms.set(roomId, room);
    return room;
  })().finally(() => {
    // Always clean up so a failed init never permanently blocks future joiners
    roomInitPromises.delete(roomId);
  });

  roomInitPromises.set(roomId, initPromise);
  return initPromise;
}

// Listen for messages published by other server instances via Redis
redisSub.on('message', (channel: string, rawMessage: string) => {
  const roomId = channel.replace(/^room:/, '');
  const room = rooms.get(roomId);
  if (!room) return;

  try {
    const { originInstance, data } = JSON.parse(rawMessage);
    if (originInstance === INSTANCE_ID) return;

    const binary = new Uint8Array(Buffer.from(data, 'base64'));
    const decoder = decoding.createDecoder(binary);
    const messageType = decoding.readVarUint(decoder);

    if (messageType === MSG_SYNC) {
      const dummyEncoder = encoding.createEncoder();
      syncProtocol.readSyncMessage(decoder, dummyEncoder, room.doc, 'redis');
    } else if (messageType === MSG_AWARENESS) {
      room.conns.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(binary);
        }
      });
    }
  } catch (err) {
    console.error('[Redis] Failed to process pub/sub message:', err);
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_WS_PAYLOAD_BYTES,
});

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '', `http://${request.headers.host}`);
  const match = url.pathname.match(/^\/ws\/([a-zA-Z0-9_-]+)$/);

  if (!match || !match[1]) {
    socket.destroy();
    return;
  }

  const roomId = match[1];
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, roomId);
  });
});

wss.on('connection', (ws: WebSocket, roomId: string) => {
  const earlyMessages: Buffer[] = [];
  let activeRoom: Room | null = null;
  let closed = false;

  const handleMessage = (data: Buffer) => {
    if (!activeRoom) {
      earlyMessages.push(data);
      return;
    }

    try {
      const uint8 = new Uint8Array(data);
      const decoder = decoding.createDecoder(uint8);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MSG_SYNC) {
        const replyEncoder = encoding.createEncoder();
        encoding.writeVarUint(replyEncoder, MSG_SYNC);
        syncProtocol.readSyncMessage(decoder, replyEncoder, activeRoom.doc, ws);

        if (encoding.length(replyEncoder) > 1) {
          ws.send(encoding.toUint8Array(replyEncoder));
        }
      } else if (messageType === MSG_AWARENESS) {
        activeRoom.conns.forEach((client) => {
          if (client !== ws && client.readyState === WebSocket.OPEN) {
            client.send(uint8);
          }
        });
        publishRoomMessage(roomId, uint8).catch(console.error);
      }
    } catch (err) {
      console.error(`[Room ${roomId}] Message parse error:`, err);
    }
  };

  ws.on('message', handleMessage);

  getOrCreateRoom(roomId)
    .then((room) => {
      // Prevent adding a ghost connection if client dropped while hydrating
      if (closed || ws.readyState !== WebSocket.OPEN) return;

      activeRoom = room;
      room.conns.add(ws);
      console.log(`[Room ${roomId}] Client joined (${room.conns.size} active)`);

      // Send Sync Step 1 (includes hydrated Postgres state)
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeSyncStep1(encoder, room.doc);
      ws.send(encoding.toUint8Array(encoder));

      // Replay any messages received while DB/Redis was initializing
      while (earlyMessages.length > 0) {
        const msg = earlyMessages.shift()!;
        handleMessage(msg);
      }
    })
    .catch((err) => {
      console.error(`[Room ${roomId}] Initialization failed:`, err);
      ws.close(1011, 'Room initialization failed');
    });

  ws.on('close', async () => {
    closed = true;
    if (!activeRoom) return;

    const room = activeRoom;
    room.conns.delete(ws);
    console.log(`[Room ${roomId}] Client left (${room.conns.size} active)`);

    if (room.conns.size === 0) {
      if (room.saveTimer) {
        clearTimeout(room.saveTimer);
        room.saveTimer = null;
      }

      if (room.dirty) {
        const fullState = Y.encodeStateAsUpdate(room.doc);
        try {
          await saveBoardSnapshot(roomId, fullState);
          snapshotSaves += 1;
          room.dirty = false;
          console.log(`[DB] Flushed final snapshot on room close: ${roomId}`);
        } catch (err) {
          console.error(`[DB] Final snapshot flush failed for room ${roomId}:`, err);
        }
      }

      // CRITICAL: re-check after awaiting DB write in case a new client joined mid-flush
      if (room.conns.size === 0) {
        rooms.delete(roomId);
        await redisSub.unsubscribe(`room:${roomId}`).catch(console.error);
        room.doc.destroy();
      }
    }
  });
});

initDb()
  .catch((err: Error) => {
    console.warn('[DB] Running without PostgreSQL persistence:', err.message);
  })
  .finally(() => {
    server.listen(PORT, () => {
      console.log(`CanvasSync server [${INSTANCE_ID}] running on port ${PORT}`);
    });
  });