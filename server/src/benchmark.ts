import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { performance } from 'perf_hooks';

const WS_BASE = process.env.WS_URL || 'ws://localhost:3000';
const HTTP_BASE = WS_BASE.replace(/^ws(s?):\/\//, 'http$1://');
const ROOM_ID = `bench-${Date.now()}`;
const CLIENT_COUNT = 20;
const STROKES_PER_CLIENT = 10; // 200 total strokes

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

interface Point {
  x: number;
  y: number;
}

// Mirrors client/src/engine/geometry.ts RDP implementation
function perpendicularDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const magSq = dx * dx + dy * dy;
  if (magSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / magSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function simplifyPoints(points: Point[], epsilon = 1.5): Point[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let index = 0;
  const first = points[0]!;
  const last = points[points.length - 1]!;

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, index + 1), epsilon);
    const right = simplifyPoints(points.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function generateCurvedStroke(seed: number, rawPointCount = 150): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < rawPointCount; i++) {
    const t = i / rawPointCount;
    pts.push({
      x: seed * 50 + t * 300 + Math.sin(t * Math.PI * 3) * 18,
      y: seed * 30 + Math.cos(t * Math.PI * 2) * 45,
    });
  }
  return pts;
}

function loadStrokes(count: number): { strokes: Point[][]; source: string } {
  const fixturePath = path.resolve(process.cwd(), 'fixtures/strokes.json');
  if (fs.existsSync(fixturePath)) {
    const parsed = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as Point[][];
    if (Array.isArray(parsed) && parsed.length > 0) {
      const strokes = Array.from({ length: count }, (_, i) => parsed[i % parsed.length]!);
      return { strokes, source: `real fixture (${fixturePath})` };
    }
  }
  console.warn('WARNING: fixtures/strokes.json not found; falling back to synthetic sine strokes.');
  const strokes = Array.from({ length: count }, (_, i) => generateCurvedStroke(i, 150));
  return { strokes, source: 'synthetic sine fallback' };
}

async function fetchSnapshotCount(): Promise<number | null> {
  try {
    const res = await fetch(`${HTTP_BASE}/health`);
    if (!res.ok) return null;
    const data = (await res.json()) as { snapshotSaves?: number };
    return typeof data.snapshotSaves === 'number' ? data.snapshotSaves : null;
  } catch {
    return null;
  }
}

async function runBenchmark() {
  console.log(`\n=== CanvasSync Load & Compression Benchmark ===`);
  console.log(`Target: ${WS_BASE}/ws/${ROOM_ID} | Clients: ${CLIENT_COUNT}\n`);

  // 1. Measure RDP Compression across 200 strokes
  const { strokes: rawStrokes, source } = loadStrokes(CLIENT_COUNT * STROKES_PER_CLIENT);
  let totalRawPts = 0;
  let totalSimplifiedPts = 0;
  let totalRawBytes = 0;
  let totalSimplifiedBytes = 0;
  const compressedStrokes: Point[][] = [];

  for (const raw of rawStrokes) {
    const simplified = simplifyPoints(raw, 1.5);
    totalRawPts += raw.length;
    totalSimplifiedPts += simplified.length;
    totalRawBytes += Buffer.byteLength(JSON.stringify(raw));
    totalSimplifiedBytes += Buffer.byteLength(JSON.stringify(simplified));
    compressedStrokes.push(simplified);
  }

  const pointReduction = ((1 - totalSimplifiedPts / totalRawPts) * 100).toFixed(1);
  const byteReduction = ((1 - totalSimplifiedBytes / totalRawBytes) * 100).toFixed(1);

  console.log(`[1] RDP Polyline Simplification (${rawStrokes.length} strokes, epsilon=1.5px, source: ${source}):`);
  console.log(`    Raw points:        ${totalRawPts.toLocaleString()} (${(totalRawBytes / 1024).toFixed(1)} KB)`);
  console.log(`    Compressed points: ${totalSimplifiedPts.toLocaleString()} (${(totalSimplifiedBytes / 1024).toFixed(1)} KB)`);
  console.log(`    Reduction:         -${pointReduction}% points | -${byteReduction}% payload size\n`);

  const savesBefore = await fetchSnapshotCount();

  // 2. Connect 20 concurrent WebSocket Yjs clients & measure remote-only sync latency
  const sentTimestamps = new Map<string, number>();
  const latenciesMs: number[] = [];

  const clients = await Promise.all(
    Array.from({ length: CLIENT_COUNT }, () => {
      return new Promise<{
        ws: WebSocket;
        doc: Y.Doc;
        yMap: Y.Map<unknown>;
      }>((resolve, reject) => {
        const doc = new Y.Doc();
        const yMap = doc.getMap('elements');
        const ws = new WebSocket(`${WS_BASE}/ws/${ROOM_ID}`);
        ws.binaryType = 'arraybuffer';

        yMap.observe((event) => {
          // Exclude local echo so p50/p95 only reflects actual network fan-out
          if (event.transaction.origin !== 'remote') return;

          const recvTime = performance.now();
          event.changes.keys.forEach((change, key) => {
            if (change.action === 'add') {
              const sentAt = sentTimestamps.get(key);
              if (sentAt !== undefined) {
                latenciesMs.push(recvTime - sentAt);
              }
            }
          });
        });

        doc.on('update', (update: Uint8Array, origin: unknown) => {
          if (origin === 'remote') return;
          if (ws.readyState === WebSocket.OPEN) {
            const enc = encoding.createEncoder();
            encoding.writeVarUint(enc, MSG_SYNC);
            syncProtocol.writeUpdate(enc, update);
            ws.send(encoding.toUint8Array(enc));
          }
        });

        ws.on('open', () => {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, MSG_SYNC);
          syncProtocol.writeSyncStep1(enc, doc);
          ws.send(encoding.toUint8Array(enc));
          resolve({ ws, doc, yMap });
        });

        ws.on('message', (data: Buffer) => {
          const uint8 = new Uint8Array(data);
          const dec = decoding.createDecoder(uint8);
          const type = decoding.readVarUint(dec);
          if (type === MSG_SYNC) {
            const reply = encoding.createEncoder();
            encoding.writeVarUint(reply, MSG_SYNC);
            syncProtocol.readSyncMessage(dec, reply, doc, 'remote');
            if (encoding.length(reply) > 1) {
              ws.send(encoding.toUint8Array(reply));
            }
          }
        });

        ws.on('error', reject);
      });
    })
  );

  // Allow initial SyncStep1/2 handshake to settle
  await new Promise((r) => setTimeout(r, 300));

  const benchStart = performance.now();

  // Simulate concurrent drawing + cursor broadcasts across all 20 clients
  for (let round = 0; round < STROKES_PER_CLIENT; round++) {
    for (let c = 0; c < CLIENT_COUNT; c++) {
      const strokeIdx = c * STROKES_PER_CLIENT + round;
      const strokeId = `stroke-${strokeIdx}`;
      const client = clients[c]!;

      const curEnc = encoding.createEncoder();
      encoding.writeVarUint(curEnc, MSG_AWARENESS);
      encoding.writeVarString(
        curEnc,
        JSON.stringify({
          clientId: `bot-${c}`,
          name: `Bot ${c}`,
          color: '#2563eb',
          cursor: { x: round * 40, y: c * 25 },
          selectedId: null,
        })
      );
      client.ws.send(encoding.toUint8Array(curEnc));

      sentTimestamps.set(strokeId, performance.now());
      client.yMap.set(strokeId, {
        id: strokeId,
        type: 'stroke',
        color: '#0f172a',
        strokeWidth: 4,
        points: compressedStrokes[strokeIdx],
        createdBy: `bot-${c}`,
        updatedAt: Date.now(),
      });
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  // 3. Concurrent same-element edit test (Last-Writer-Wins convergence)
  const sharedKey = 'shared-element';
  clients.forEach((client, idx) => {
    client.yMap.set(sharedKey, {
      id: sharedKey,
      type: 'rect',
      color: `#0000${idx.toString(16).padStart(2, '0')}`,
      updatedBy: `bot-${idx}`,
      updatedAt: Date.now(),
    });
  });

  // Wait for final updates to fan out across all peers
  await new Promise((r) => setTimeout(r, 800));
  const totalDurationSec = ((performance.now() - benchStart) / 1000).toFixed(2);

  latenciesMs.sort((a, b) => a - b);
  const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)]?.toFixed(2) ?? '0';
  const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)]?.toFixed(2) ?? '0';
  const p99 = latenciesMs[Math.floor(latenciesMs.length * 0.99)]?.toFixed(2) ?? '0';

  const expectedTotal = CLIENT_COUNT * STROKES_PER_CLIENT + 1; // +1 for shared-element
  const allSizesMatch = clients.every((c) => c.yMap.size === expectedTotal);

  const lwwValues = new Set(
    clients.map((c) => JSON.stringify(c.yMap.get(sharedKey)))
  );
  const lwwConverged = lwwValues.size === 1;

  // Close clients so server flushes its final snapshot, then read real DB save count
  clients.forEach((c) => c.ws.close());
  await new Promise((r) => setTimeout(r, 400));
  const savesAfter = await fetchSnapshotCount();
  const actualSaves =
    savesBefore !== null && savesAfter !== null ? savesAfter - savesBefore : null;

  console.log(`[2] Multiplayer CRDT Fan-Out (${CLIENT_COUNT} peers, ${latenciesMs.length.toLocaleString()} remote deliveries):`);
  console.log(`    All-peer convergence: ${clients[0]!.yMap.size} / ${expectedTotal} elements (all match: ${allSizesMatch})`);
  console.log(`    Same-element LWW:     ${lwwConverged ? 'PASS (1 unique value across all peers)' : `FAIL (${lwwValues.size} divergent values)`}`);
  console.log(`    Sync latency p50:     ${p50} ms (remote only, no local echo)`);
  console.log(`    Sync latency p95:     ${p95} ms`);
  console.log(`    Sync latency p99:     ${p99} ms`);
  console.log(`    Session duration:     ${totalDurationSec}s`);
  console.log(
    `    DB snapshot saves:    ${
      actualSaves !== null
        ? `${actualSaves} actual saveBoardSnapshot calls (vs ${expectedTotal} raw writes)`
        : 'unavailable (add snapshotSaves counter to /health)'
    }\n`
  );

  process.exit(0);
}

runBenchmark().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});