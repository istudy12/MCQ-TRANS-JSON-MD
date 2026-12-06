# SME NCERT EN ⇄ GU Studio & MCQ Solution Software

A local, offline-first **English ⇄ Gujarati (`ગુજરાતી`) NCERT / NEET / JEE Translation, Word Bank, and MCQ Solution Web App (PWA)** built with **React + TypeScript + Express + Node 24 built-in SQLite (`node:sqlite`) + MathJax 3 + Google Gemini (`@google/genai`)**.

---

## 1. Quick Start (Local Windows)

### Option A: One-Click Auto Launcher
Double-click **`start_sme_translator.bat`** in the project root. It automatically:
1. Verifies Node.js is installed.
2. Creates `.env` from `.env.example` if missing.
3. Installs dependencies (`npm.cmd install`) if `node_modules` is missing.
4. Opens **http://localhost:3000** in your browser and starts the local server (`npm.cmd run dev`).

### Option B: Manual Commands
```powershell
npm.cmd install
npm.cmd run build
npm.cmd run dev
```
Open **http://localhost:3000** in your browser.

> **Note:** On Windows systems where Application Control blocks Rollup's native binary in Vite dev mode, `server.ts` automatically falls back to serving the compiled `dist/` folder so the app still runs cleanly. Run `npm.cmd run build` after frontend edits if using that fallback.

---

## 2. How the Translation & MCQ Engine Works

```text
Input (Word / Text / .md / .json / Raw MCQ)
   │
   ▼
1. Normalize & Protect LaTeX / Chem / HTML
   └─ Masks $...$, $$...$$, \(...\), \[...\], \ce{...}, <strong>, <br>
      into safe placeholders (__MATH_0__, __TAG_1__)
   │
   ▼
2. Tier 1: Local SQLite + In-Memory Cache (< 2 ms, 0 API Calls)
   ├─ Exact match in NCERT Word Bank (glossary_terms)
   └─ Exact match in Translation Memory (translation_memory via SHA-256 cache_key)
   │
   ▼ (Only if unseen)
3. Tier 2: Gemini API + NCERT Glossary Hints + Auto-Model Fallback
   ├─ Injects matching EN ⇄ GU NCERT terms into prompt
   ├─ generateContentSmart() auto-discovers working models via ai.models.list()
   │  if a model is deprecated/404 and updates default_model in SQLite
   └─ Restores LaTeX/HTML tokens, stores output in SQLite, extracts word pairs
```

### Why It Gets Faster Over Time
- **In-Memory Word Bank Index**: `LocalStore` keeps normalized English and Gujarati lookup maps in RAM synced with SQLite (`glossary_terms`), resolving known NCERT terms instantaneously.
- **Per-Field MCQ Caching**: During batch `.json` MCQ translation (`translateMcqQuestion`), each field (`question`, `option1`–`option4`, `Explanation`, `chapter`, `practice`, `subtopic`) checks the local glossary and translation memory first. Repeated options (e.g., Assertion–Reason statements) resolve locally with **0 API calls**.
- **Full Input + Output Persistence**: Every uploaded `.md` / `.json` input (`source_content`) and solved/translated output (`payload_json`) is saved in SQLite (`data/sme_translator.db`).

---

## 3. Web App Workspaces (UI & PWA)

The app is responsive for desktop and mobile browsers (with a fixed mobile bottom navigation bar and installable **PWA** support via `public/manifest.webmanifest` and `public/sw.js`):

1. **Courses (`TeacherWorkspaceTab.tsx`)**
   - **Course Boxes**: Create and open courses (each card shows tag, chapter count, subject pills, cached question count, and progress bar).
   - **Inside Course Box**: Switch horizontal **Subject Tabs** (`PHYSICS`, `CHEMISTRY`, `BIOLOGY`, `MATHEMATICS`, or custom subjects) and expand numbered **Chapter Boxes**.
   - **Inside Chapter Box**:
     - View saved files (`Input` button to inspect/download/reload the original `.md`/`.json` input, `Output →` button to open the solution/translation view, `Delete` button).
     - Click **`Upload .md`**, **`Upload .json`**, **`Paste Text`**, or **`Sample`** to load content and run **Solve + Translate (`EN ⇄ GU`)**, **Translate Solved JSON**, **Solve MCQs Only**, or **Translate `.md` Notes File Only**.
   - **Unified Output Flow (`McqOutputView.tsx` & `QuestionCard.tsx`)**:
     - Switch between **`Side-by-Side (EN ⇄ GU)`**, **`Solution Cards`**, **`JSON Output`**, and **`Input File`**.
     - Edit any question, option, answer key, or explanation inline — edits automatically persist back to both `mcq_batches` and `mcq_solutions` (`PUT /api/batches/:id`).
     - Export **`Gujarati JSON`** (`_gujarati.json`), **`English JSON`** (`_english.json`), **`Bilingual JSON`** (`_bilingual_en_gu.json`), or **`MD`** (`_solutions.md`).

2. **Translate (`InstantTranslatorTab.tsx`)**
   - Instant single-word, sentence, LaTeX/chem paragraph, and `.md`/`.json` file translator (`English → ગુજરાતી`, `ગુજરાતી → English`, or `Auto Detect`).
   - Displays cache-hit speed badge, matched NCERT glossary chips, live MathJax preview, and 1-click **`+ Save`** buttons for newly extracted technical terms.

3. **Word Bank (`GlossaryTab.tsx`)**
   - Pre-seeded with **119 NCERT / NEET / JEE EN ⇄ GU terms** across Physics, Chemistry, Biology, Mathematics, and General MCQ patterns.
   - Search, filter by subject, add/edit/delete terms, bulk import CSV/JSON, and export JSON.

4. **Database (`StorageDashboardTab.tsx`)**
   - Browse and filter **Chapter Batches**, **Saved MCQ Solutions**, and **Stored API Outputs** by Course, Subject, Language, and keyword.
   - Export **`Gujarati JSON`**, **`English JSON`**, **`Bilingual JSON`**, or **`Backup Full DB (.json)`**, or jump straight into any Course/Chapter output.

5. **Settings (`SettingsTab.tsx`)**
   - **Gemini API Key & Auto-Model Setup**: Paste your `GEMINI_API_KEY` from Google AI Studio (`aistudio.google.com/apikey`) and click **`Save & Auto-Verify`** — stores the key in both `.env` and SQLite `app_settings`, auto-discovers active models, and sets a working default (e.g., `gemini-3.5-flash-lite`).
   - **Active Model & Preferences**: Refresh available models anytime (`Auto-Update Models`) and set default model & direction.
   - **PWA Install & SQLite Backup**: Install as a standalone desktop/mobile app and export a full database snapshot.

---

## 4. Local SQLite Database Schema (`data/sme_translator.db`)

Managed by `services/localStore.ts` using Node 24's built-in `node:sqlite` (`DatabaseSync` with WAL mode):

| Table | Purpose |
| :--- | :--- |
| `app_settings` | Persists `gemini_api_key`, `default_model`, and `available_models` across restarts. |
| `courses` | Teacher Course boxes (`name`, `tag`, `description`). |
| `subjects` | Subjects linked to `courses` (`course_id`, `name`). |
| `chapters` | Numbered Chapter boxes linked to `subjects` (`subject_id`, `name`, `chapter_number`, `description`). |
| `mcq_batches` | Saved chapter runs linked to `course_id`, `subject_id`, `chapter_id`, storing `source_content` (input `.md`/`.json`) and `payload_json`. |
| `mcq_solutions` | Individual solved & bilingual (`en_json` + `gu_json`) MCQs keyed by `question_hash` and linked to `course_id`, `subject_id`, `chapter_id`. |
| `translation_memory` | SHA-256 keyed cache of translated strings (`source_text`, `translated_text`, `direction`, `subject`, `hit_count`, `edited_by_sme`). |
| `glossary_terms` | Fast `EN ⇄ GU` NCERT technical word store (`english_term`, `gujarati_term`, `subject`, `chapter`, `verified`, `hit_count`). |

---

## 5. Project Structure & Key API Routes

### Files
- `server.ts` — Express server, API routes, `.env` loader, Vite/static serving.
- `services/localStore.ts` — SQLite schema, migrations, in-memory glossary index, CRUD & backup.
- `services/translationEngine.ts` — LaTeX/HTML masking, cache-first translation, model discovery & smart fallback.
- `services/geminiService.ts` — Frontend API client.
- `types.ts` — Shared TypeScript interfaces (`NEETJEEStandardQuestion`, `ProcessedChapter`, `CourseNode`, etc.).
- `App.tsx`, `index.tsx`, `index.html` — PWA shell and navigation.
- `components/` — `TeacherWorkspaceTab.tsx`, `McqOutputView.tsx`, `QuestionCard.tsx`, `InstantTranslatorTab.tsx`, `GlossaryTab.tsx`, `StorageDashboardTab.tsx`, `SettingsTab.tsx`, `McqStudioTab.tsx`.
- `public/` — `manifest.webmanifest`, `sw.js`, `icon.svg`, `icon-192.png`, `icon-512.png`.

### REST Endpoints
- **Health & Stats**: `GET /api/health`, `GET /api/stats`
- **Curriculum Tree**: `GET /api/library/tree`, `POST/DELETE /api/library/courses`, `/api/library/subjects`, `/api/library/chapters`
- **Translation & Solving**: `POST /api/translate`, `POST /api/translate/batch`, `POST /api/translate/document`, `POST /api/process`
- **Word Bank & Memory**: `GET/POST/PUT/DELETE /api/glossary`, `POST /api/glossary/import`, `GET/PUT/DELETE /api/memory`
- **Solutions, Batches & Backup**: `GET/PUT/DELETE /api/mcq-solutions`, `GET/PUT/DELETE /api/batches`, `GET /api/database/export`
- **Settings & Models**: `POST /api/settings/api-key`, `POST /api/settings/test-api-key`, `POST /api/settings/refresh-models`, `POST /api/settings/model`
