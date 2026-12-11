# NAVIGUIDE AI — Production Deployment Guide

## Architecture Overview
- **Monorepo**: `client/` (React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Leaflet + TensorFlow.js COCO-SSD) and `server/` (Node.js + Express 5 + TypeScript + Zod + JWT + Prisma/PostgreSQL).
- **Recommended Hosting**:
  - **Frontend**: **Vercel** (`Root Directory: client`, SPA rewrites configured in `client/vercel.json`).
  - **Backend API**: **Render** (`Root Directory: server`, blueprint in `render.yaml`, health check at `/api/health`).
  - **Database**: **Managed PostgreSQL** (Render PostgreSQL / Neon / Supabase) via Prisma (`DB_DRIVER=postgres`).

---

## 1. Push Code to GitHub
```bash
git init
git branch -M main
git remote add origin https://github.com/samarthgule-wq/AI-POWERED-NAVIGATION-.git
git add .
git commit -m "Prepare NAVIGUIDE AI with dynamic disability personalization and production config"
git push -u origin main
```

---

## 2. Deploy Backend + Managed PostgreSQL on Render
1. Go to **Render Dashboard → New → Blueprint** (or create a Managed PostgreSQL + Web Service manually).
2. Connect `samarthgule-wq/AI-POWERED-NAVIGATION-` on branch `main`.
3. Render reads `render.yaml`, provisions `naviguide-db` (PostgreSQL) and `naviguide-api`:
   - **Root Directory**: `server`
   - **Build Command**: `npm install --include=dev && npx prisma generate && npx prisma db push && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
4. The updated `UserPreference` schema includes additive fields `onboardingCompleted` and `onboardingStatus` (see `server/prisma/migrations/0002_profile_onboarding_status/migration.sql`); `npx prisma db push` adds these columns safely with defaults (`false` / `'PENDING'`) without overwriting existing production data.
5. Set `CLIENT_ORIGIN` in Render to your deployed Vercel origin (e.g., `https://ai-powered-navigation.vercel.app`). You can pass comma-separated origins if using a custom domain + Vercel URL.

---

## 3. Deploy Frontend on Vercel
1. Go to **Vercel Dashboard → Add New → Project** and import `samarthgule-wq/AI-POWERED-NAVIGATION-`.
2. Configure:
   - **Framework Preset**: Vite
   - **Root Directory**: `client`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add Environment Variable:
   - `VITE_API_URL` = `https://naviguide-api-skf9.onrender.com/api` (or your deployed Render service `/api` URL).
4. In Render, set:
   - `CLIENT_ORIGIN` = `https://ai-powered-navigation.vercel.app`
   - `GEMINI_API_KEY` = your Google Gemini API key (server-only)
   - `GEMINI_MODEL` = `gemini-3.5-flash` (optional override)
4. Deploy. `client/vercel.json` handles SPA client-side route rewrites (`/dashboard`, `/routes`, `/navigate`, `/vision`, `/settings`, `/onboarding`, etc.) and sets `Permissions-Policy` for camera, microphone, and GPS over HTTPS.
5. Verify both Vercel (`client/`) and Render (`server/`) redeploy after pushing updates so frontend Settings/Onboarding UI and backend `/api/auth/preferences*` + `/api/auth/password` routes stay synchronized.

---

## 4. Browser Permissions & HTTPS Notes
- **Camera (`getUserMedia`)**, **Microphone (`SpeechRecognition` / `getUserMedia`)**, and **GPS (`navigator.geolocation`)** require HTTPS in production (provided automatically by Vercel).
- **Web Speech API (`SpeechRecognition`)** is supported in Chrome, Edge, and Safari; Firefox users automatically get accessible text-input fallbacks.
- **Device Vibration (`navigator.vibrate`)** works on supported Android mobile browsers; desktop browsers and iOS Safari gracefully fall back to high-contrast visual flash alerts.
- **TensorFlow.js COCO-SSD** runs locally in the user's browser (no video frames are uploaded to the backend).
