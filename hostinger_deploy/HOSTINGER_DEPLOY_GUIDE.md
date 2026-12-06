# Direct Node.js Deployment Guide — `mgai.in` (Hostinger + phpMyAdmin MySQL)

This project runs **directly on Hostinger Node.js hosting** with **MySQL (phpMyAdmin)** automatically when `DB_HOST` and `DB_NAME` are set in environment variables / `.env`.

---

## Step 1: Create MySQL Database & Import Schema in Hostinger phpMyAdmin

1. Open **Hostinger hPanel → Databases → Management**.
2. Create a new MySQL database + user (example: DB `u123456_sme_ncert`, User `u123456_sme_user`).
3. Click **Enter phpMyAdmin** on that database.
4. Open the **Import** tab, select [`hostinger_deploy/database/schema_and_seed.sql`](./database/schema_and_seed.sql), and click **Import**.
   - Creates all tables (`users`, `user_sessions`, `courses`, `subjects`, `chapters`, `mcq_batches`, `mcq_solutions`, `translation_memory`, `glossary_terms`, `app_settings`) + pre-seeds 257 NCERT EN ⇄ GU terms.

---

## Step 2: Upload Node.js Project or Connect Git (`MCQ-TRANS-JSON-MD`)

### Option A — Deploy via Hostinger Node.js Web App / GitHub (`MCQ-TRANS-JSON-MD`)
1. Connect GitHub repository **`MCQ-TRANS-JSON-MD`** (branch `main`).
2. **Build Command:** `npm install && npm run build`
3. **Start Command:** `npm start` (runs `node dist-server/server.mjs` compiled for Node 20+)

### Option B — Direct Upload via Hostinger File Manager (`/domains/mgai.in`)
1. Upload `hostinger_deploy/mgai_nodejs_direct_upload.zip` into `/domains/mgai.in/` and **Extract** it cleanly.
2. In Hostinger hPanel Node.js App settings, point Entry/Start to `npm start` (or `dist-server/server.mjs`) and run `npm install --omit=dev` (or upload with `npm install`).

---

## Step 3: Set Environment Variables in Hostinger (or `.env`)

Add these variables in Hostinger hPanel → **Environment Variables** (or create `.env` in `/domains/mgai.in/`):

```env
NODE_ENV=production
DB_HOST=localhost
DB_PORT=3306
DB_NAME=your_hostinger_db_name
DB_USER=your_hostinger_db_user
DB_PASSWORD=your_hostinger_db_password
GEMINI_API_KEY=your_gemini_api_key
```

---

## Step 4: Verify Live Site (`https://mgai.in`)

1. Visit `https://mgai.in/api/health` → verify `status: "ok"` and `dbPath: "mysql://localhost:3306/..."`.
2. Visit `https://mgai.in/` → create your first **Admin** account on the Setup screen, then add team users with changeable role checkboxes under **Admin & Settings**.
3. Want to move your existing local PC courses/MCQs to `mgai.in`?
   - Locally (`http://localhost:3000`): **Settings → Backup Full Database (.json)**
   - On `https://mgai.in`: **Admin & Settings → Import Backup (.json)** (`Merge`)
