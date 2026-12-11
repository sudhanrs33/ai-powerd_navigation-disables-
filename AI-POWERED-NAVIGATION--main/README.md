# NAVIGUIDE AI — Different abilities. One independent world.

Full-stack, offline-capable accessibility navigation, environmental awareness, and communication platform built for three primary accessibility experiences (and multi-disability combinations):

1. **Deaf / Hard-of-Hearing Mode (`DEAF`)**: Visual hazard banners, distinct vibration patterns, large directional arrows, live Speech-to-Text captions (ephemeral, never stored by default), Sign-Language Reference & Learning module, and text-based emergency assistance.
2. **Blind / Low-Vision Mode (`BLIND`)**: Audio-first, screen-reader-optimized interface with voice commands, spoken surroundings & facility readouts, local TensorFlow.js COCO-SSD + heuristic ground hazard detection, and high-priority interrupting spoken obstacle warnings.
3. **Non-Speaking Mode (`NON_SPEAKING`)**: Communication-first interface with customizable Text-to-Speech (Play/Pause/Stop/Repeat, voice & speed controls), 10 quick communication cards + saved personal phrases, Picture Communication Board (AAC), AI sentence suggestions (confirmation required), fullscreen display cards, and one-tap emergency alerts.

## Quick Start

### 1. Environment Configuration
Copy `.env.example` to `.env` (or configure `server/.env`):
- `DB_DRIVER=sqlite` runs immediately with persistent local `node:sqlite` storage (`data/naviguide.db`).
- `DB_DRIVER=postgres` connects to PostgreSQL + PostGIS via Prisma ORM (`docker-compose up -d` starts `postgis/postgis:16-3.4`).

### 2. Run Backend & Frontend
```bash
# Terminal 1: Start Express API server (port 4000)
npm run dev:server

# Terminal 2: Start Vite React PWA frontend (port 5173)
npm run dev:client
```

### 3. Production PostgreSQL + PostGIS Setup
```bash
docker-compose up -d
npm --prefix server run prisma:generate
npm --prefix server run prisma:migrate
```

### 4. Run Tests & Production Builds
```bash
npm run test:server
npm run test:client
npm run build
```

## Seeded Evaluation Accounts
- **Deaf / Hard-of-Hearing Mode**: `deaf@naviguide.ai` / `DemoPass123!`
- **Blind / Low-Vision Mode**: `blind@naviguide.ai` / `DemoPass123!`
- **Non-Speaking Mode**: `nonspeaking@naviguide.ai` / `DemoPass123!`
- **Wheelchair / Mobility Mode**: `alex@naviguide.ai` / `DemoPass123!`
- **Administrator**: `admin@naviguide.ai` / `AdminPass123!`

## Safety, Privacy & Transparency Notice
- NAVIGUIDE AI is an assistive navigation and communication tool—not a certified safety or emergency dispatch system.
- Camera inference runs locally in the browser; raw video is never uploaded, and speech-to-text transcripts are not stored on servers by default.
- Unknown street infrastructure is explicitly labeled `Unknown`, heuristic surface scans are labeled `HEURISTIC_HAZARD`, and simulated AI previews are labeled `SIMULATED_DEMO`.
- Generic hand/object detection is never presented as full sign-language translation without a dedicated trained sign model.
