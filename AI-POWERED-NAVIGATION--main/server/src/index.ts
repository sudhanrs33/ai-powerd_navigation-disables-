import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { getDb } from './db/client.js';
import { PrismaStore } from './db/prismaStore.js';
import { errorHandler } from './middleware/errorHandler.js';
import { sanitizeBody } from './middleware/sanitize.js';
import authRoutes from './routes/auth.js';
import routeRoutes from './routes/routes.js';
import facilityRoutes from './routes/facilities.js';
import reportRoutes from './routes/reports.js';
import historyRoutes from './routes/history.js';
import detectionRoutes from './routes/detections.js';
import adminRoutes from './routes/admin.js';
import emergencyRoutes from './routes/emergency.js';
import communicationRoutes from './routes/communication.js';
import feedbackRoutes from './routes/feedback.js';
import assistantRoutes from './routes/assistant.js';
import visionRoutes from './routes/vision.js';

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  let normalized = origin.trim().replace(/\/+$/, '').toLowerCase();
  try {
    normalized = new URL(normalized).origin.toLowerCase();
  } catch {
    // keep normalized fallback string
  }
  if (env.clientOrigins.includes(normalized)) return true;
  if (!env.isProduction) {
    if (
      normalized.startsWith('http://localhost:') ||
      normalized.startsWith('http://127.0.0.1:')
    ) {
      return true;
    }
  }
  return false;
}

const corsOptions: cors.CorsOptions = {
  origin: (origin, cb) => {
    if (isOriginAllowed(origin)) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  optionsSuccessStatus: 204,
};

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  if (env.isProduction && !env.hasExplicitClientOrigin) {
    console.warn(
      '[NaviGuide AI API] WARNING: CLIENT_ORIGIN / FRONTEND_URL is not set in production. Browser CORS requests from your frontend will be blocked until CLIENT_ORIGIN is configured.'
    );
  }

  // Initialize database on startup
  const db = getDb();
  if (db instanceof PrismaStore) {
    void db.ensureSeeded().catch((err) => {
      console.error('[NaviGuide AI API] Seed check skipped/failed:', err);
    });
  }

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  app.use(express.json({ limit: '4mb' }));
  app.use(sanitizeBody);

  // Lightweight HTTP request logger (never logs secrets, auth headers, or payloads)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - start;
      if (env.isProduction || req.path !== '/api/health') {
        console.log(
          `[HTTP] ${req.method} ${req.path} ${res.statusCode} ${durationMs}ms`
        );
      }
    });
    next();
  });

  app.get('/api/health', async (_req, res) => {
    try {
      const store = getDb();
      const dbConnected = await store.healthCheck();
      res.json({
        status: dbConnected ? 'ok' : 'degraded',
        service: 'naviguide-ai-api',
        dbDriver: env.dbDriver,
        dbConnected,
        environment: env.nodeEnv,
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'error',
        service: 'naviguide-ai-api',
        dbDriver: env.dbDriver,
        dbConnected: false,
        timestamp: new Date().toISOString(),
      });
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/routes', routeRoutes);
  app.use('/api/facilities', facilityRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/history', historyRoutes);
  app.use('/api/detections', detectionRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/emergency', emergencyRoutes);
  app.use('/api/communication', communicationRoutes);
  app.use('/api/feedback', feedbackRoutes);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api/vision', visionRoutes);

  app.use(errorHandler);
  return app;
}

const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isMain) {
  const app = createApp();
  app.listen(env.port, '0.0.0.0', () => {
    console.log(
      `[NaviGuide AI API] Listening on http://0.0.0.0:${env.port} (env: ${env.nodeEnv}, DB: ${env.dbDriver}, geminiKeyPresent: ${Boolean(env.geminiApiKey)}, geminiModel: ${env.geminiModel}${env.geminiModelMisconfigured ? ', WARNING: invalid GEMINI_MODEL ignored' : ''})`
    );
  });
}
