import NodeCache from 'node-cache';
import { env } from '../config/env';
import { logger } from '../utils/logger';

const cache = new NodeCache({
  checkperiod: 60, // Check for expired keys every 60 seconds
});

export const CacheTTL = {
  DASHBOARD: env.CACHE_TTL_DASHBOARD,
  ORDERS: env.CACHE_TTL_ORDERS,
  ANALYTICS: env.CACHE_TTL_ANALYTICS,
} as const;

export function cacheGet<T>(key: string): T | undefined {
  const value = cache.get<T>(key);
  if (value) {
    logger.debug({ key }, 'Cache hit');
  }
  return value;
}

export function cacheSet<T>(key: string, value: T, ttl: number): void {
  cache.set(key, value, ttl);
  logger.debug({ key, ttl }, 'Cache set');
}

export function cacheInvalidate(pattern: string): void {
  const keys = cache.keys().filter((k) => k.startsWith(pattern));
  if (keys.length > 0) {
    cache.del(keys);
    logger.info({ pattern, keysDeleted: keys.length }, 'Cache invalidated');
  }
}

export function cacheFlush(): void {
  cache.flushAll();
}
