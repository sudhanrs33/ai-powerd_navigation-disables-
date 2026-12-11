import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from './auth.js';

interface RateBucket {
  timestamps: number[];
}

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyByUser?: boolean;
}) {
  const buckets = new Map<string, RateBucket>();

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const authReq = req as AuthenticatedRequest;
    const identity =
      options.keyByUser && authReq.auth?.userId
        ? `user:${authReq.auth.userId}`
        : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const key = `${options.name}:${identity}`;

    const now = Date.now();
    const cutoff = now - options.windowMs;
    const existing = buckets.get(key);
    const active = existing
      ? existing.timestamps.filter((ts) => ts > cutoff)
      : [];

    if (active.length >= options.maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          options.message ??
          `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
        retryable: true,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    active.push(now);
    buckets.set(key, { timestamps: active });

    // Periodic cleanup when map grows large
    if (buckets.size > 2000) {
      for (const [bKey, bucket] of buckets.entries()) {
        if (bucket.timestamps.every((ts) => ts <= cutoff)) {
          buckets.delete(bKey);
        }
      }
    }

    next();
  };
}
