import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    const details = err.errors.map((e) => ({
      path: e.path.join('.'),
      message: e.message,
    }));
    const readableSummary =
      details
        .map((d) => d.message)
        .filter((msg, idx, arr) => Boolean(msg) && arr.indexOf(msg) === idx)
        .join(' ') || 'Please check the highlighted form fields.';
    res.status(400).json({
      error: readableSummary,
      code: 'VALIDATION_ERROR',
      details,
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  console.error('[NaviGuide Server Error]', err);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
}
