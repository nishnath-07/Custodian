# Custodian — Privacy-First Lost & Found Matching & Recovery Platform

Custodian is a full-stack Lost & Found matching, automated PII redaction, and challenge-response ownership verification platform powered by **Google Gemini** (`gemini-2.5-flash` and `text-embedding-004`).

## Architecture Overview

- **Full-Stack Runtime**: React + Vite + TypeScript + Tailwind CSS served via Express (`server.ts`) on port `3000`.
- **Database**: Local SQLite via `better-sqlite3` + Drizzle ORM (`server/db/schema.ts`), zero-config startup and cleanly structured for PostgreSQL migration.
- **Storage & Privacy Boundaries**:
  - Raw uploads are immediately EXIF/GPS-stripped via `sharp` and stored strictly in `/storage/private` (never exposed as a public static folder).
  - Public-safe redacted images (Gaussian-blurred PII bounding boxes) are saved in `/storage/public` and served via `/api/public-images/:filename`.
  - Every public API response passes through `toPublicItemDTO()` (`src/lib/privacy.ts`), stripping `secret_attributes`, `raw_image_path`, `reporter_contact`, and vector embeddings.
- **Event-Driven Agent Pipeline** (`server/events.ts`):
  - `report.created` → routes to `found.created` / `lost.created`
  - `found.created` → Gemini Vision Catalog & Redaction Agent → `sharp` bounding-box redaction → `text-embedding-004` embeddings → Dynamic-weight Matching & Ranking Engine
  - `match.verifying` → Empty-Secret Guard (`flagged` if no ground-truth facts) → Non-leading Challenge Question Generator
  - `match.verified` → Locks both reports (`locked_for_handoff`), issues 6-char `handoff_code` PIN, notifies owner/finder, opens masked coordination thread
  - `item.returned` → Confirms physical return via `handoff_code` and removes both reports from active matching pools

## Setup & Running Locally

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and set your Gemini API key:
   ```bash
   cp .env.example .env
   ```
   Variables in `.env.example`:
   - `GEMINI_API_KEY` — Required for live Gemini Vision redaction, embeddings, challenge generation, and answer grading.
   - `ADMIN_PASSCODE` — Optional server-side passcode for `/admin` Staff Desk. If unset, the first staff member can claim and set a passcode inline on `/admin`.
   - `DATABASE_PATH` — Optional SQLite path (defaults to `./data/custodian.db`).

3. **Run unit tests**:
   ```bash
   npm test
   ```

4. **Start the full-stack development server** (auto-initializes SQLite schema on boot):
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` and click **Seed Realistic Demo Data** to populate the demo dataset (photo-less Lost laptop + Found laptop with redacted PII sticky note, high-PII wallet with active Handoff PIN, borderline backpack pair, empty-secret escalated earbuds, and an expired returned item for retention cleanup).

5. **Production build**:
   ```bash
   npm run build
   ```
