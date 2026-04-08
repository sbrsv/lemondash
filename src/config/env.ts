import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().default('file:./dev.db'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)'),
  BACKEND_URL: z.string().min(1, 'BACKEND_URL is required (e.g. https://lemon.tale.run)'),
  FIREBASE_SERVICE_ACCOUNT: z.string().default('./firebase-sa.json'),
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGINS: z.string().default('http://localhost:8081'),
  CACHE_TTL_DASHBOARD: z.coerce.number().default(300),
  CACHE_TTL_ORDERS: z.coerce.number().default(120),
  CACHE_TTL_ANALYTICS: z.coerce.number().default(600),
});

function loadEnv() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error('❌ Invalid environment variables:');
    console.error(result.error.flatten().fieldErrors);
    process.exit(1);
  }
  return result.data;
}

export const env = loadEnv();
