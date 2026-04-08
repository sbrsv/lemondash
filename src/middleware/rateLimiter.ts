import rateLimit from 'express-rate-limit';
import { Request } from 'express';

/** Extract client IP for rate limiting. */
const getClientIp = (req: Request): string =>
  req.ip || (req.headers['x-forwarded-for'] as string) || 'unknown';

// General API — 60 requests per minute per IP
export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later', code: 'RATE_LIMITED' },
  keyGenerator: (req) => req.headers.authorization || getClientIp(req),
});

// Auth endpoints — 5 attempts per 15 min per IP
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth attempts, please try again later', code: 'RATE_LIMITED' },
  keyGenerator: (req) => getClientIp(req),
});

// Notification test — 3 per minute per device (prevent spam)
export const notificationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many test notifications, wait a minute', code: 'RATE_LIMITED' },
  keyGenerator: (req) => getClientIp(req),
});

// Webhook — higher limit since LS may send bursts
export const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook calls', code: 'RATE_LIMITED' },
});
