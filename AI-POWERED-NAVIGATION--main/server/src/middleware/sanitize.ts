import { Request, Response, NextFunction } from 'express';

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    // Strip control chars and dangerous script tags while preserving normal text/data URLs
    return value
      .replace(CONTROL_CHARS_RE, '')
      .replace(/<\s*script[^>]*>.*?<\s*\/\s*script\s*>/gis, '')
      .trim();
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeValue(v);
    }
    return out;
  }
  return value;
}

export function sanitizeBody(req: Request, _res: Response, next: NextFunction): void {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body);
  }
  next();
}
