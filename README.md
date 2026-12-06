# Teaching Desk · Firebase Edition (DashFirebase)

A private teaching log, timetable, attendance tracker, markbook, and school-managed grading workspace backed by Firebase Realtime Database. Accounts start empty—there is no Google Sheets connection, Apps Script code, legacy data migration, or sample teaching data in this project.

## Interfaces

- **Main UI (`index.html`)** — The unified React 19 **Teaching Desk (Edulog UI)** in `src/new-ui/`, built on the self-hosted Edulog design system (`src/design-system/`, light/dark themes). Includes the Home timetable & daily view, Session view (attendance & lesson notes), Groups & roster management, Markbook, Analysis, Settings & archives, timetable image import, and `.xls` journal import.
- **Classic UI (`classic.html`, `analysis.html`)** — The original HTML/JS dashboard and analysis pages, kept as a lightweight fallback and host for the School Admin Dashboard (`School-Managed Mode` registration and administration dialogs). Both interfaces share the same Firebase account and data.
- **Design System Showcase (`design-system.html`)** — Interactive component reference available during `pnpm dev` (excluded from production builds).

> The experimental Astryx interface (`astryx.html`) and the older `sites/teaching-desk/` publishing copy have been retired.

## Project layout

- `src/new-ui/` — Main React 19 Teaching Desk UI views and workspace state.
- `src/design-system/` — Framework-agnostic CSS tokens/components (`tokens.css`, `components.css`), React wrappers, self-hosted fonts (`Open Sans`, `Poppins`), and icons.
- `src/` — Shared domain models (`data-model.js`, `roster-model.js`, `analysis-model.js`, `grading-rules.js`), Firebase & school clients (`firebase-client.js`, `school-client.js`), importers (`student-import*.js`, `journal-import.js`, `timetable-import.js`, `timetable-format.js`), PDF exporter (`pdf-export.js`), and classic controllers (`script.js`, `analysis.js`, `admin-ui.js`, `groups-ui.js`, `markbook-ui.js`, `archives.js`).
- `server/` — Production Node server (`index.mjs`), timetable image extraction API (`timetable-api.mjs`), and School-Managed Mode API (`school-api.mjs`, `school-service.mjs`, `school-policy.mjs`).
- `firebase/` — Realtime Database security rules (`database.rules.json`); root `firebase.json` configures local emulators.
- `public/` — Vendored offline browser assets (`pdf-lib`, `fontkit`, `pdf.js`, `SheetJS`, and `LiberationSans` TTF fonts).
- `tests/` — Unit, rules-emulator, hosting, and browser integration checks.
- `docs/` — [Project reference](./docs/PROJECT_REFERENCE.md), [Hosting guide](./docs/HOSTING.md), [Design context](./docs/DESIGN_CONTEXT.md), and [Student journal import spec](./docs/STUDENT_JOURNAL_IMPORT.md).
- `test-evidence/`, `logs/`, `dist/` — Ignored local evidence, logs, and generated build output.

## Key capabilities

- **Timetable & Lessons** — Recurring weekly classes (one meeting per weekday) with overlap detection, lesson status (`Done`, `Skipped`, `Late`, `Cancelled`), unit/title/notes/next-class notes, optional 1–5 rating, historical snapshots, and archive/restore.
- **Rosters & Attendance** — Stable student IDs, dated enrollment periods, `Present` / `Late` / `Absent` / `Excused` marks, participation points (`−1`, `0`, `+1`), guest tagging, and per-student notes.
- **Analysis** — Group and date-range filtering, attendance rate and participation summaries, review flags (`< 80%` attendance or negative points), and older-history loading.
- **Markbook & Grading Engine (Termbook / PEDTECH)** — Configurable grading policies (`src/grading-rules.js`), term-based `СОР` and `СОЧ` assessments with multi-part skill weights, and live quarter/term grade calculation.
- **Vector A4 PDF Export** — Client-side PDF generation (`src/pdf-export.js`) for assessments and quarter reports using vendored `pdf-lib`, `fontkit`, and `LiberationSans` (no external CDN requests).
- **School-Managed Mode (`/api/school/*`)** — Optional multi-teacher school workspace managed on the Node server via `firebase-admin`. Supports school registration, Headteacher (School Admin) and Teacher roles, class/subject assignments, term locking, server-validated assessment and score writes, and temporary-password activation.
- **Imports**:
  - **Timetable image import (`/api/timetable/extract`)** — Extracts classes from a PNG/JPEG/WebP timetable image (up to 8 MB) using DeepSeek with optional OpenRouter fallback models, followed by an editable review step before atomic save.
  - **Bulk student paste** — Parses Markdown tables, TSV, quoted CSV, or one-name-per-line lists (up to 500 students) locally in the browser with group mapping and duplicate checks.
  - **`.xls` Student Journal import** — Reads official `Журнал предмета` `.xls` exports locally via SheetJS (`src/journal-import.js`), preserves the verbatim `sourceName` for deduplication, and generates editable Uzbek Latin `displayName` suggestions. See [STUDENT_JOURNAL_IMPORT.md](./docs/STUDENT_JOURNAL_IMPORT.md).

## Run locally

Requires **Node 22.12+** and **pnpm**.

```sh
pnpm install --ignore-scripts
pnpm dev
```

Without Firebase settings in `.env.local`, sign-in is disabled and the app offers a local **Interactive Preview Workspace** for exploring the UI.

### Local demo emulators

Install Java 21+ (or set `JAVA_HOME`), then start the emulators in one terminal and the app in another:

```sh
pnpm emulators
pnpm dev:local
```

Use the **Local emulator only** sign-in form with any disposable email and a password of at least six characters. This form appears only in development with `VITE_USE_FIREBASE_EMULATORS=true`. Google sign-in is the production sign-in method for solo teachers; school-issued credentials are used for School-Managed Mode.

## Environment variables

### Client (`.env.local`, ignored by Git — copy from `.env.example`)

Public Firebase web configuration (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_DATABASE_URL`, `VITE_FIREBASE_APP_ID`, `VITE_USE_FIREBASE_EMULATORS`). Never put admin keys or API secrets in `.env.local` or any `VITE_` variable.

### Server (`.env.server`, ignored by Git — copy from `.env.server.example`)

- `DEEPSEEK_API_KEY` — Required for `/api/timetable/extract` and production startup.
- `OPENROUTER_API_KEY` *(optional)* & `OPENROUTER_MODELS` *(optional)* — Automatic fallback models (e.g. `google/gemini-3.1-flash-lite,google/gemini-3.8-flash`) used if DeepSeek fails or returns invalid JSON.
- `FIREBASE_PROJECT_ID` — Runtime Firebase project ID used to verify ID tokens (e.g. `dashfirebase-9f0aa`).
- `FIREBASE_SERVICE_ACCOUNT` *(required for live School-Managed Mode `/api/school/*`)* — Path to a Firebase Admin SDK service-account JSON file or raw JSON string (`GOOGLE_APPLICATION_CREDENTIALS` is also accepted). Never commit service-account JSON files.
- `APP_ORIGIN` — Exact public HTTPS origin (no trailing slash), required for `pnpm start` in production.
- `PORT` / `HOST` *(optional)* — Server bind settings (defaults to `5175` and `0.0.0.0`).

## Firebase & hosting

The existing Firebase project is `dashfirebase-9f0aa` (Spark plan) with Realtime Database in **Singapore (`asia-southeast1`)**.

1. Enable **Google** in Firebase Authentication and add your deployed origin to Authorized Domains.
2. Review `firebase/database.rules.json` before publishing—it is a full ruleset for a dedicated database. **Do not deploy it over another application's rules.**
3. Build and run with a Node-capable host (plain static hosting cannot run `/api/timetable/extract` or `/api/school/*`):

```sh
pnpm build
pnpm start
```

The production server serves `dist/` (`index.html`, `classic.html`, `analysis.html`), `/healthz`, `/api/timetable/extract`, and `/api/school/*`. See [docs/HOSTING.md](./docs/HOSTING.md) for reverse-proxy requirements, body/timeout limits, and deployment checks.

## Data layout

Personal teacher data lives under `teachingDashboard/v1/users/{Firebase UID}`. No user can read the parent user directory or another teacher's workspace. School-Managed Mode data lives under `teachingDashboard/v1/schools/{schoolId}` and `teachingDashboard/v1/schoolKeys/`, written exclusively via the authenticated server (`firebase-admin`) and denied to direct client writes.

| User branch | Purpose |
| --- | --- |
| `timetable` | Recurring classes and up to one meeting per weekday |
| `students` | Student profiles, stable IDs, dual names (`sourceName`/`displayName`), immutable official groups |
| `classStudents` | Enrollment periods with join/leave dates |
| `lessonLogs` | One lesson record per class/date, including historical class details |
| `attendanceChecklists` | One current checklist per class/date, keyed by student ID |
| `assessments` / `scores` | Termbook / PEDTECH assessments and student scores |
| `archivedStudents` / `archivedLessonLogs` | Recoverable student profiles and lesson records |

Dates use `YYYY-MM-DD`, times use `HH:mm`, and teaching dates use `Asia/Tashkent`. Update times use Firebase server timestamps, revisions reject stale saves, and archive/recovery/import changes use atomic multi-location updates.

The teaching view initially loads the selected date's previous 90 days and following 30 days of history; **Load all history** fetches older records deliberately.

## Checks

```sh
pnpm test           # Unit tests (domain, roster, grading, imports, school service, APIs)
pnpm build          # Production Vite build (index.html, classic.html, analysis.html)
pnpm test:hosting   # Production Node server smoke test against dist/
pnpm test:rules     # Firebase Auth + RTDB emulator security rules tests (requires Java 21+)
```

`tests/browser.integration.mjs` is a local Playwright workflow check (requires local emulators plus `pnpm dev:local --port 5175`).

## Deliberate limits

- Archives share the same database; there is no scheduled independent backup or full edit history in this version.
- One meeting per class per weekday and one lesson/checklist per class/date; same-day split sessions require a model change.
- In-memory rate limits on `/api/timetable/extract` (1 concurrent request per teacher, 12/hour) assume a single server instance.
- Spark's Realtime Database has a 100-simultaneous-connection limit; monitor usage before broad school-wide rollouts.
- Offline drafts survive failures within the current page session only and are cleared on sign-out or account change.
