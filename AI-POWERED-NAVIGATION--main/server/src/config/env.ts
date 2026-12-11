import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env') });

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let v = raw.trim();
  if (
    (v.startsWith('"') && v.endsWith('"') && v.length >= 2) ||
    (v.startsWith("'") && v.endsWith("'") && v.length >= 2)
  ) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

const VALID_GEMINI_MODEL_RE = /^gemini-[a-z0-9.-]{2,45}$/i;
const PLACEHOLDER_KEY_RE = /^(your[_-]?gemini[_-]?api[_-]?key|placeholder|changeme)/i;
const rawKeyCandidate = cleanEnvValue(process.env.GEMINI_API_KEY);
const rawGeminiKey = PLACEHOLDER_KEY_RE.test(rawKeyCandidate) ? '' : rawKeyCandidate;
const rawGeminiModel = cleanEnvValue(process.env.GEMINI_MODEL);
const safeGeminiModel =
  rawGeminiModel && VALID_GEMINI_MODEL_RE.test(rawGeminiModel)
    ? rawGeminiModel
    : 'gemini-3.5-flash-lite';
const geminiModelMisconfigured = Boolean(
  rawGeminiModel && !VALID_GEMINI_MODEL_RE.test(rawGeminiModel)
);

function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

const rawOrigins = [process.env.CLIENT_ORIGIN, process.env.FRONTEND_URL]
  .filter((v): v is string => Boolean(v && v.trim()))
  .join(',');

const configuredOrigins = (rawOrigins || 'http://localhost:5173')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);

const clientOrigins = [...new Set(configuredOrigins)];
const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv,
  isProduction: nodeEnv === 'production',
  jwtSecret:
    process.env.JWT_SECRET ??
    (nodeEnv === 'production'
      ? ''
      : 'naviguide-dev-secret-change-in-production-min-32-chars'),
  clientOrigin: clientOrigins[0] ?? 'http://localhost:5173',
  clientOrigins,
  hasExplicitClientOrigin: Boolean(
    process.env.CLIENT_ORIGIN?.trim() || process.env.FRONTEND_URL?.trim()
  ),
  dbDriver: (process.env.DB_DRIVER ?? 'sqlite') as 'sqlite' | 'postgres',
  sqlitePath:
    process.env.SQLITE_PATH ?? path.resolve(process.cwd(), 'data', 'naviguide.db'),
  databaseUrl: process.env.DATABASE_URL ?? '',
  osrmBaseUrl: process.env.OSRM_BASE_URL ?? 'https://router.project-osrm.org',
  nominatimBaseUrl:
    process.env.NOMINATIM_BASE_URL ?? 'https://nominatim.openstreetmap.org',
  photonBaseUrl: process.env.PHOTON_BASE_URL ?? 'https://photon.komoot.io',
  overpassBaseUrl:
    process.env.OVERPASS_BASE_URL ?? 'https://overpass-api.de/api/interpreter',
  geminiApiKey: rawGeminiKey,
  geminiModel: safeGeminiModel,
  geminiModelMisconfigured,
  pythonVisionUrl:
    cleanEnvValue(process.env.PYTHON_VISION_URL) ||
    (nodeEnv !== 'production' ? 'http://127.0.0.1:8001' : ''),
};

if (!env.jwtSecret || env.jwtSecret.length < 16) {
  throw new Error('JWT_SECRET must be configured with at least 16 characters.');
}

if (
  env.isProduction &&
  (env.jwtSecret.length < 32 ||
    env.jwtSecret.includes('change-this') ||
    env.jwtSecret.includes('naviguide-dev-secret'))
) {
  throw new Error(
    'Production JWT_SECRET must be a unique random string of at least 32 characters.'
  );
}

if (env.dbDriver === 'postgres' && !env.databaseUrl) {
  throw new Error('DATABASE_URL must be configured when DB_DRIVER=postgres.');
}
