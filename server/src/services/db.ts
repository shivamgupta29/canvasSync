import { neon } from '@neondatabase/serverless';
import dotenv from 'dotenv';

dotenv.config();

const sql = neon(process.env.DATABASE_URL!);

export async function initDb(): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS boards (
      id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `;
  console.log('[DB] PostgreSQL boards table ready (Neon HTTP)');
}

export async function loadBoardSnapshot(roomId: string): Promise<Uint8Array | null> {
  const rows = await sql`
    SELECT state FROM boards WHERE id = ${roomId}
  `;
  const row = rows[0] as { state: string } | undefined;
  if (!row) return null;
  return new Uint8Array(Buffer.from(row.state, 'base64'));
}

export async function saveBoardSnapshot(
  roomId: string,
  state: Uint8Array
): Promise<void> {
  const base64State = Buffer.from(state).toString('base64');
  await sql`
    INSERT INTO boards (id, state, updated_at)
    VALUES (${roomId}, ${base64State}, NOW())
    ON CONFLICT (id)
    DO UPDATE SET state = EXCLUDED.state, updated_at = NOW();
  `;
}