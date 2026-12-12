import {Redis} from 'ioredis';
import { nanoid } from 'nanoid';
import dotenv from 'dotenv';

dotenv.config();

export const INSTANCE_ID = nanoid(6);

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
const redisOptions = redisUrl.startsWith('rediss://')
  ? { tls: { rejectUnauthorized: false } }
  : {};

export const redisPub = new Redis(redisUrl, redisOptions);
export const redisSub = new Redis(redisUrl, redisOptions);

redisPub.on('connect', () => console.log(`[Redis] Publisher connected (Node ${INSTANCE_ID})`));
redisSub.on('connect', () => console.log(`[Redis] Subscriber connected (Node ${INSTANCE_ID})`));
redisPub.on('error', (err) => console.error('[Redis Pub Error]', err.message));
redisSub.on('error', (err) => console.error('[Redis Sub Error]', err.message));

/**
 * Publish a binary payload to all other server instances in a room
 */
export async function publishRoomMessage(
  roomId: string,
  payload: Uint8Array
): Promise<void> {
  const envelope = JSON.stringify({
    originInstance: INSTANCE_ID,
    data: Buffer.from(payload).toString('base64'),
  });
  await redisPub.publish(`room:${roomId}`, envelope);
}