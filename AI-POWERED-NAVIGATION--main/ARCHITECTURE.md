# NAVIGUIDE AI — System Architecture & Folder Structure

## 1. High-Level Architecture

NAVIGUIDE AI is a full-stack, offline-capable Progressive Web Application (PWA) built with a decoupled client-server architecture:

- **Frontend (`client/`)**: React 19 + TypeScript + Vite SPA/PWA styled with Tailwind CSS and WCAG 2.2 AA accessible UI primitives. Uses React Router for navigation, TanStack Query for server state and caching, Leaflet + OpenStreetMap for interactive maps, `@tensorflow/tfjs` + `@tensorflow-models/coco-ssd` behind a modular `VisionInferenceAdapter` for real-time camera obstacle detection, Web Speech & Speech Synthesis APIs for voice-first guidance, and IndexedDB + Service Worker for offline persistence and report sync.
- **Backend (`server/`)**: Node.js + Express + TypeScript REST API with Zod input validation, JWT authentication, role-based access control (`USER` / `ADMIN`), rate limiting/sanitization, and structured logging.
- **Database & Geospatial Layer (`server/prisma/` & `server/src/db/`)**:
  - Primary production schema uses **PostgreSQL + PostGIS** via **Prisma ORM** (`geography(Point, 4326)` columns and GIST spatial indexes for facilities, reports, and detections).
  - Includes a zero-setup local persistent **`node:sqlite`** driver matching the exact relational schema and Haversine spatial filtering so the entire platform runs and persists data out-of-the-box without requiring an external PostgreSQL daemon.
- **Intelligent Accessible Route Scoring Engine (`server/src/services/routeScoring.ts` & `client/src/lib/routeScoring.ts`)**:
  - Queries OpenStreetMap (OSRM routing + Overpass pedestrian/accessibility tags) combined with verified community obstacle reports and accessibility facilities from the database.
  - Generates and scores **Safest**, **Fastest**, and **Balanced** routes across distance, travel time, stairs, ramps, surface condition, slope, reported barriers, and accessible crossings.
  - Explicitly distinguishes **Verified Reports**, **OSM Tags**, **Estimated**, and **Unknown** infrastructure.

## 2. Folder Structure

```text
d:\community\
├── ARCHITECTURE.md
├── docker-compose.yml
├── package.json
├── .env.example
├── server/
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example
│   ├── prisma/
│   │   ├── schema.prisma          # PostgreSQL + PostGIS Prisma models
│   │   └── migrations/            # PostGIS extension & GIST spatial indexes SQL
│   └── src/
│       ├── index.ts               # Express app bootstrap & HTTP server
│       ├── config/env.ts          # Validated environment config
│       ├── db/
│       │   ├── client.ts          # Unified DB interface (PostgreSQL/Prisma or SQLite)
│       │   ├── sqliteStore.ts     # Persistent node:sqlite driver & seed
│       │   └── prismaStore.ts     # Prisma + PostGIS spatial queries
│       ├── middleware/
│       │   ├── auth.ts            # JWT verification & requireAdmin RBAC
│       │   ├── errorHandler.ts    # Centralized safe error responses
│       │   └── sanitize.ts        # Request body sanitization & validation
│       ├── routes/
│       │   ├── auth.ts            # Register, login, profile, onboarding preferences
│       │   ├── routes.ts          # Accessible route planning, scoring & smart rerouting
│       │   ├── facilities.ts      # Nearby accessible facilities + OSM sync + submissions
│       │   ├── reports.ts         # Community obstacle reports + photo upload + offline sync
│       │   ├── history.ts         # Navigation history & saved destinations
│       │   ├── detections.ts      # AI vision obstacle detection log
│       │   └── admin.ts           # Admin metrics & report/facility verification
│       ├── services/
│       │   ├── routePlanner.ts    # OSRM + Overpass integration + fallback handling
│       │   └── routeScoring.ts    # Multi-factor accessibility scoring & reroute engine
│       └── __tests__/             # Automated API & scoring unit/integration tests
└── client/
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── index.html
    ├── public/
    │   ├── manifest.webmanifest   # PWA install manifest
    │   ├── sw.js                  # Service Worker (app shell, map tiles, offline queue)
    │   └── icons/                 # PWA app icons
    └── src/
        ├── main.tsx
        ├── App.tsx                # Router, QueryClient, Theme/Accessibility & Auth providers
        ├── index.css              # Design tokens (Navy/Electric Blue, High Contrast, Large Text)
        ├── types/                 # Shared frontend TypeScript models
        ├── contexts/
        │   ├── AuthContext.tsx
        │   ├── AccessibilityContext.tsx
        │   └── NetworkContext.tsx # Online/offline detection & IndexedDB sync trigger
        ├── lib/
        │   ├── api.ts             # Typed REST client
        │   ├── offlineDb.ts       # IndexedDB store (cached routes, facilities, pending reports)
        │   ├── speech.ts          # Speech Synthesis & Web Speech Recognition wrapper
        │   ├── visionAdapter.ts   # Modular AI Vision adapter (TF.js COCO-SSD + honest Demo)
        │   └── geo.ts             # Geolocation wrapper + distance/bearing helpers
        ├── components/
        │   ├── layout/            # Responsive AppShell (Sidebar + Mobile Bottom Nav + Header)
        │   ├── ui/                # Accessible UI primitives (Button, Card, Input, Badge, Modal)
        │   ├── map/               # Interactive Leaflet Map, markers, route polylines
        │   └── voice/             # Floating / inline Voice Assistant controller
        └── pages/
            ├── LandingPage.tsx
            ├── AuthPage.tsx
            ├── OnboardingPage.tsx
            ├── DashboardPage.tsx
            ├── LiveNavigationPage.tsx
            ├── VisionAssistantPage.tsx
            ├── RoutePlannerPage.tsx
            ├── FacilitiesPage.tsx
            ├── ReportsPage.tsx
            ├── HistoryPage.tsx
            ├── SettingsPage.tsx
            └── AdminDashboardPage.tsx
```
