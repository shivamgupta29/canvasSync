import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { nanoid } from 'nanoid';
import type { BoardElement, Point } from '../types/board';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

const USER_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777'];
const ADJECTIVES = ['Swift', 'Clever', 'Cosmic', 'Bold', 'Bright', 'Silent'];
const ANIMALS = ['Falcon', 'Otter', 'Lynx', 'Fox', 'Panda', 'Wolf'];

export interface RemotePeer {
  clientId: string;
  name: string;
  color: string;
  cursor: Point | null;
  targetCursor: Point | null; // Used for smooth lerp interpolation
  selectedId: string | null;
  lastSeen: number;
}

export function useYjsBoard(
  roomId: string,
  onElementsChange: (elements: BoardElement[]) => void
) {
  const docRef = useRef<Y.Doc>(new Y.Doc());
  const yMapRef = useRef<Y.Map<BoardElement>>(docRef.current.getMap('elements'));
  const wsRef = useRef<WebSocket | null>(null);
  const peersRef = useRef(new Map());

  // Assign random session identity
  const localUserRef = useRef({
    clientId: nanoid(8),
    name: `${ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)]} ${
      ANIMALS[Math.floor(Math.random() * ANIMALS.length)]
    }`,
    color: USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)],
  });

  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [peerCount, setPeerCount] = useState(0);

  // Sync Y.Map changes -> local canvas array
  useEffect(() => {
    const yMap = yMapRef.current;

    const handleMapUpdate = () => {
      const allElements = Array.from(yMap.values()).sort(
        (a, b) => a.updatedAt - b.updatedAt
      );
      onElementsChange(allElements);
    };

    yMap.observe(handleMapUpdate);
    return () => yMap.unobserve(handleMapUpdate);
  }, [onElementsChange]);

  // Manage WebSocket connection & Yjs binary sync
  useEffect(() => {
    const doc = docRef.current;
    const wsUrl = `${import.meta.env.VITE_WS_URL || 'ws://localhost:8080'}/ws/${roomId}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      setConnectionStatus('connected');
      // Send initial Sync Step 1
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeSyncStep1(encoder, doc);
      ws.send(encoding.toUint8Array(encoder));
    };

    ws.onclose = () => setConnectionStatus('disconnected');

    ws.onmessage = (event: MessageEvent) => {
      const uint8 = new Uint8Array(event.data);
      const decoder = decoding.createDecoder(uint8);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MSG_SYNC) {
        const replyEncoder = encoding.createEncoder();
        encoding.writeVarUint(replyEncoder, MSG_SYNC);
        syncProtocol.readSyncMessage(decoder, replyEncoder, doc, 'remote');

        if (encoding.length(replyEncoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(replyEncoder));
        }
      } else if (messageType === MSG_AWARENESS) {
        const rawJson = decoding.readVarString(decoder);
        const payload = JSON.parse(rawJson);
        if (payload.clientId === localUserRef.current.clientId) return;

        const existing = peersRef.current.get(payload.clientId);
        peersRef.current.set(payload.clientId, {
          clientId: payload.clientId,
          name: payload.name,
          color: payload.color,
          cursor: existing?.cursor ?? payload.cursor,
          targetCursor: payload.cursor,
          selectedId: payload.selectedId ?? null,
          lastSeen: Date.now(),
        });
        setPeerCount(peersRef.current.size);
      }
    };

    // Broadcast local Yjs updates over WebSocket
    const handleDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote') return;
      if (ws.readyState === WebSocket.OPEN) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.writeUpdate(encoder, update);
        ws.send(encoding.toUint8Array(encoder));
      }
    };

    doc.on('update', handleDocUpdate);

    // Prune stale cursors every 5 seconds
    const cleanupInterval = setInterval(() => {
      const now = Date.now();
      let changed = false;
      peersRef.current.forEach((peer, id) => {
        if (now - peer.lastSeen > 8000) {
          peersRef.current.delete(id);
          changed = true;
        }
      });
      if (changed) setPeerCount(peersRef.current.size);
    }, 5000);

    return () => {
      doc.off('update', handleDocUpdate);
      clearInterval(cleanupInterval);
      ws.close();
    };
  }, [roomId]);

  // Helper to broadcast cursor position & active selection
  const broadcastPresence = (cursor: Point | null, selectedId: string | null) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_AWARENESS);
    encoding.writeVarString(
      encoder,
      JSON.stringify({
        ...localUserRef.current,
        cursor,
        selectedId,
      })
    );
    ws.send(encoding.toUint8Array(encoder));
  };

  return {
    doc: docRef.current,
    yElements: yMapRef.current,
    localUser: localUserRef.current,
    peersRef,
    connectionStatus,
    peerCount,
    broadcastPresence,
  };
}