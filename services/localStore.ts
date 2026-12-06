import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BatchStatus,
  ChapterNode,
  CourseNode,
  EngineConfig,
  ExecutionMode,
  GlossaryTerm,
  McqBatchRecord,
  McqSolutionRecord,
  PermissionKey,
  ProcessedChapter,
  QuestionData,
  RolePermissions,
  StoreStats,
  SubjectNode,
  TranslationDirection,
  TranslationMemoryItem,
  UserAccount,
  UserRole,
} from '../types';
import { NCERT_MASTER_GLOSSARY } from './ncertGlossarySeed';

export const ALL_PERMISSION_KEYS: PermissionKey[] = [
  'canRunAi',
  'canEditMcq',
  'canManageCourses',
  'canApproveGlossary',
  'canExportData',
  'canManageSettings',
  'canBackupRestore',
  'canManageUsers',
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  admin: {
    canRunAi: true,
    canEditMcq: true,
    canManageCourses: true,
    canApproveGlossary: true,
    canExportData: true,
    canManageSettings: true,
    canBackupRestore: true,
    canManageUsers: true,
  },
  sme_editor: {
    canRunAi: true,
    canEditMcq: true,
    canManageCourses: true,
    canApproveGlossary: true,
    canExportData: true,
    canManageSettings: false,
    canBackupRestore: false,
    canManageUsers: false,
  },
  translator: {
    canRunAi: true,
    canEditMcq: true,
    canManageCourses: false,
    canApproveGlossary: false,
    canExportData: true,
    canManageSettings: false,
    canBackupRestore: false,
    canManageUsers: false,
  },
  viewer: {
    canRunAi: false,
    canEditMcq: false,
    canManageCourses: false,
    canApproveGlossary: false,
    canExportData: true,
    canManageSettings: false,
    canBackupRestore: false,
    canManageUsers: false,
  },
};

export function normalizePermissions(
  role: UserRole,
  raw?: Partial<RolePermissions> | null,
  presets?: Record<UserRole, RolePermissions>
): RolePermissions {
  const base = (presets && presets[role]) || DEFAULT_ROLE_PERMISSIONS[role] || DEFAULT_ROLE_PERMISSIONS.viewer;
  const out = { ...base };
  if (raw && typeof raw === 'object') {
    for (const key of ALL_PERMISSION_KEYS) {
      if (typeof raw[key] === 'boolean') {
        out[key] = raw[key] as boolean;
      }
    }
  }
  return out;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = String(storedHash || '').split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function normalizeText(text: string): string {
  return text
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEnglishKey(text: string): string {
  return normalizeText(text).toLowerCase();
}

export function normalizeGujaratiKey(text: string): string {
  return normalizeText(text);
}

export function computeCacheKey(
  sourceText: string,
  direction: TranslationDirection,
  subject: string
): string {
  const payload = `${direction}::${subject.toUpperCase()}::${normalizeText(sourceText)}`;
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function computeQuestionHash(q: Partial<QuestionData>): string {
  const stem = normalizeText(q.question || q.originalText || '');
  const opts = [q.option1, q.option2, q.option3, q.option4]
    .map((o) => normalizeText(o || ''))
    .join('||');
  return crypto.createHash('sha256').update(`${stem}##${opts}`).digest('hex');
}

class LocalStore {
  private db: any = null;
  private dbFilePath = '';
  private enIndex = new Map<string, GlossaryTerm[]>();
  private guIndex = new Map<string, GlossaryTerm[]>();
  private allGlossary: GlossaryTerm[] = [];
  private sessionCache = new Map<string, { userId: number; expiresAtMs: number }>();
  private userCache = new Map<number, UserAccount>();

  public init(customDbPath?: string): string {
    const resolvedPath =
      customDbPath ||
      process.env.SME_DB_PATH ||
      path.resolve(process.cwd(), 'data', 'sme_translator.db');

    if (this.db && this.dbFilePath === resolvedPath) {
      this.syncApiKeyWithProcessEnv();
      return this.dbFilePath;
    }

    if (this.db) {
      this.db.close();
    }
    this.sessionCache.clear();
    this.userCache.clear();

    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require('node:sqlite');

    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    this.dbFilePath = resolvedPath;
    this.db = new DatabaseSync(resolvedPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');

    this.createSchema();
    this.seedNcertMasterGlossary();
    this.recoverInterruptedBatches();
    this.refreshGlossaryCache();
    return this.dbFilePath;
  }

  private getDb(): any {
    if (!this.db) {
      this.init();
    }
    return this.db!;
  }

  private createSchema(): void {
    const db = this.getDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS glossary_terms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        english_term TEXT NOT NULL,
        gujarati_term TEXT NOT NULL,
        english_norm TEXT NOT NULL,
        gujarati_norm TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT 'GENERAL',
        ncert_class TEXT NOT NULL DEFAULT '',
        chapter TEXT NOT NULL DEFAULT '',
        verified INTEGER NOT NULL DEFAULT 1,
        hit_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(english_norm, gujarati_norm, subject)
      );

      CREATE INDEX IF NOT EXISTS idx_glossary_en ON glossary_terms(english_norm);
      CREATE INDEX IF NOT EXISTS idx_glossary_gu ON glossary_terms(gujarati_norm);
      CREATE INDEX IF NOT EXISTS idx_glossary_subject ON glossary_terms(subject);

      CREATE TABLE IF NOT EXISTS translation_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cache_key TEXT NOT NULL UNIQUE,
        direction TEXT NOT NULL,
        subject TEXT NOT NULL DEFAULT 'GENERAL',
        source_text TEXT NOT NULL,
        translated_text TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'gemini-api',
        model TEXT NOT NULL DEFAULT '',
        hit_count INTEGER NOT NULL DEFAULT 0,
        edited_by_sme INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_tm_key ON translation_memory(cache_key);
      CREATE INDEX IF NOT EXISTS idx_tm_dir ON translation_memory(direction);

      CREATE TABLE IF NOT EXISTS mcq_solutions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        question_hash TEXT NOT NULL UNIQUE,
        subject TEXT NOT NULL DEFAULT 'PHYSICS',
        chapter TEXT NOT NULL DEFAULT '',
        practice TEXT NOT NULL DEFAULT '',
        subtopic TEXT NOT NULL DEFAULT '',
        difficulty TEXT NOT NULL DEFAULT 'Medium',
        category TEXT NOT NULL DEFAULT 'Numerical',
        answer TEXT NOT NULL DEFAULT '1',
        medium TEXT NOT NULL DEFAULT 'English',
        en_json TEXT,
        gu_json TEXT,
        hit_count INTEGER NOT NULL DEFAULT 0,
        edited_by_sme INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_mcq_hash ON mcq_solutions(question_hash);
      CREATE INDEX IF NOT EXISTS idx_mcq_subject ON mcq_solutions(subject);

      CREATE TABLE IF NOT EXISTS courses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        tag TEXT NOT NULL DEFAULT 'NCERT',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id INTEGER NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(course_id, name),
        FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chapters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        subject_id INTEGER NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        chapter_number TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(subject_id, name),
        FOREIGN KEY(subject_id) REFERENCES subjects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS mcq_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_name TEXT NOT NULL,
        chapter_name TEXT NOT NULL,
        course_id INTEGER,
        subject_id INTEGER,
        chapter_id INTEGER,
        course_name TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'solve',
        direction TEXT NOT NULL DEFAULT 'en-to-gu',
        subject TEXT NOT NULL DEFAULT 'GENERAL',
        total_questions INTEGER NOT NULL DEFAULT 0,
        cache_hits INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed',
        processed_count INTEGER NOT NULL DEFAULT 0,
        total_count INTEGER NOT NULL DEFAULT 0,
        gemini_hits INTEGER NOT NULL DEFAULT 0,
        ollama_hits INTEGER NOT NULL DEFAULT 0,
        active_engines TEXT NOT NULL DEFAULT '',
        error_msg TEXT NOT NULL DEFAULT '',
        created_by_user_id INTEGER,
        created_by_name TEXT NOT NULL DEFAULT '',
        source_content TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'translator',
        permissions_json TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS user_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user ON user_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_exp ON user_sessions(expires_at);
    `);

    this.ensureBatchColumns();
    this.seedStarterCurriculum();
    this.syncApiKeyWithProcessEnv();
  }

  private ensureBatchColumns(): void {
    const db = this.getDb();
    db.exec('PRAGMA foreign_keys = ON;');
    const cols = db.prepare('PRAGMA table_info(mcq_batches)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('course_id')) db.exec('ALTER TABLE mcq_batches ADD COLUMN course_id INTEGER');
    if (!names.has('subject_id')) db.exec('ALTER TABLE mcq_batches ADD COLUMN subject_id INTEGER');
    if (!names.has('chapter_id')) db.exec('ALTER TABLE mcq_batches ADD COLUMN chapter_id INTEGER');
    if (!names.has('course_name')) db.exec("ALTER TABLE mcq_batches ADD COLUMN course_name TEXT NOT NULL DEFAULT ''");
    if (!names.has('source_content')) db.exec("ALTER TABLE mcq_batches ADD COLUMN source_content TEXT NOT NULL DEFAULT ''");
    if (!names.has('status')) db.exec("ALTER TABLE mcq_batches ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'");
    if (!names.has('processed_count')) db.exec('ALTER TABLE mcq_batches ADD COLUMN processed_count INTEGER NOT NULL DEFAULT 0');
    if (!names.has('total_count')) db.exec('ALTER TABLE mcq_batches ADD COLUMN total_count INTEGER NOT NULL DEFAULT 0');
    if (!names.has('gemini_hits')) db.exec('ALTER TABLE mcq_batches ADD COLUMN gemini_hits INTEGER NOT NULL DEFAULT 0');
    if (!names.has('ollama_hits')) db.exec('ALTER TABLE mcq_batches ADD COLUMN ollama_hits INTEGER NOT NULL DEFAULT 0');
    if (!names.has('active_engines')) db.exec("ALTER TABLE mcq_batches ADD COLUMN active_engines TEXT NOT NULL DEFAULT ''");
    if (!names.has('error_msg')) db.exec("ALTER TABLE mcq_batches ADD COLUMN error_msg TEXT NOT NULL DEFAULT ''");
    if (!names.has('updated_at')) db.exec("ALTER TABLE mcq_batches ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    if (!names.has('created_by_user_id')) db.exec('ALTER TABLE mcq_batches ADD COLUMN created_by_user_id INTEGER');
    if (!names.has('created_by_name')) db.exec("ALTER TABLE mcq_batches ADD COLUMN created_by_name TEXT NOT NULL DEFAULT ''");

    const courseCols = db.prepare('PRAGMA table_info(courses)').all() as Array<{ name: string }>;
    if (!courseCols.some((c) => c.name === 'tag')) {
      db.exec("ALTER TABLE courses ADD COLUMN tag TEXT NOT NULL DEFAULT 'NCERT'");
    }

    const chapterCols = db.prepare('PRAGMA table_info(chapters)').all() as Array<{ name: string }>;
    if (!chapterCols.some((c) => c.name === 'description')) {
      db.exec("ALTER TABLE chapters ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    }

    const mcqCols = db.prepare('PRAGMA table_info(mcq_solutions)').all() as Array<{ name: string }>;
    const mcqColNames = new Set(mcqCols.map((c) => c.name));
    if (!mcqColNames.has('course_id')) db.exec('ALTER TABLE mcq_solutions ADD COLUMN course_id INTEGER');
    if (!mcqColNames.has('subject_id')) db.exec('ALTER TABLE mcq_solutions ADD COLUMN subject_id INTEGER');
    if (!mcqColNames.has('chapter_id')) db.exec('ALTER TABLE mcq_solutions ADD COLUMN chapter_id INTEGER');
    if (!mcqColNames.has('course_name')) db.exec("ALTER TABLE mcq_solutions ADD COLUMN course_name TEXT NOT NULL DEFAULT ''");
  }

  private seedStarterCurriculum(): void {
    const db = this.getDb();
    const row = db.prepare('SELECT COUNT(*) AS count FROM courses').get() as { count: number };
    if (row.count > 0) return;

    const c1 = this.createCourse('Class 11 NCERT', 'Standard 11 Science & Maths NCERT (EN ⇄ GU)', 'CLASS 11 NCERT');
    const c2 = this.createCourse('Class 12 NCERT', 'Standard 12 Science & Maths NCERT (EN ⇄ GU)', 'CLASS 12 NCERT');
    this.createCourse('NEET / JEE Rank Booster (PCM/B)', 'High-yield NCERT & Entrance Question Banks', 'NEET & JEE');

    const p11 = this.createSubject(c1.id, 'PHYSICS');
    this.createSubject(c1.id, 'CHEMISTRY');
    this.createSubject(c1.id, 'BIOLOGY');
    this.createSubject(c1.id, 'MATHEMATICS');

    this.createChapter(p11.id, 'Units and Measurements (એકમ અને માપન)', 'Ch 01', 'SI units, dimensional analysis, and significant figures.');
    this.createChapter(p11.id, 'Motion in a Straight Line (સુરેખ પથ પર ગતિ)', 'Ch 02', 'Position, velocity, acceleration, and kinematic equations.');
    this.createChapter(p11.id, 'Motion in a Plane (સમતલમાં ગતિ)', 'Ch 03', 'Scalars, vectors, projectile motion, and circular motion.');
    this.createChapter(p11.id, 'Laws of Motion (ગતિના નિયમો)', 'Ch 04', "Newton's laws, momentum conservation, and friction.");

    const p12 = this.createSubject(c2.id, 'PHYSICS');
    this.createSubject(c2.id, 'CHEMISTRY');
    this.createSubject(c2.id, 'BIOLOGY');
    this.createChapter(p12.id, 'Electric Charges and Fields', 'Ch 01', "Coulomb's law, electric field lines, and Gauss's law.");
  }

  public seedNcertMasterGlossary(): void {
    const db = this.getDb();
    const insert = db.prepare(`
      INSERT OR IGNORE INTO glossary_terms
      (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);

    for (const item of NCERT_MASTER_GLOSSARY) {
      insert.run(
        item.english,
        item.gujarati,
        normalizeEnglishKey(item.english),
        normalizeGujaratiKey(item.gujarati),
        item.subject,
        item.ncertClass || '11-12',
        item.chapter || ''
      );
    }
  }

  private recoverInterruptedBatches(): void {
    this.getDb()
      .prepare(
        "UPDATE mcq_batches SET status = 'interrupted', updated_at = datetime('now') WHERE status IN ('running', 'queued')"
      )
      .run();
  }

  public refreshGlossaryCache(): void {
    const db = this.getDb();
    const rows = db
      .prepare('SELECT * FROM glossary_terms ORDER BY LENGTH(english_term) DESC, hit_count DESC')
      .all() as any[];

    this.enIndex.clear();
    this.guIndex.clear();
    this.allGlossary = rows.map(this.mapGlossaryRow);

    for (const term of this.allGlossary) {
      const enKey = normalizeEnglishKey(term.english_term);
      const guKey = normalizeGujaratiKey(term.gujarati_term);
      const enList = this.enIndex.get(enKey) || [];
      enList.push(term);
      this.enIndex.set(enKey, enList);

      const guList = this.guIndex.get(guKey) || [];
      guList.push(term);
      this.guIndex.set(guKey, guList);
    }
  }

  private mapGlossaryRow = (row: any): GlossaryTerm => ({
    id: Number(row.id),
    english_term: row.english_term,
    gujarati_term: row.gujarati_term,
    subject: row.subject,
    ncert_class: row.ncert_class || '',
    chapter: row.chapter || '',
    verified: Boolean(row.verified),
    hit_count: Number(row.hit_count || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  public lookupExactGlossary(
    text: string,
    direction: TranslationDirection,
    subject = 'GENERAL'
  ): GlossaryTerm | null {
    this.getDb();
    const key = direction === 'en-to-gu' ? normalizeEnglishKey(text) : normalizeGujaratiKey(text);
    const candidates = direction === 'en-to-gu' ? this.enIndex.get(key) : this.guIndex.get(key);
    if (!candidates || candidates.length === 0) return null;

    const subjectUpper = subject.toUpperCase();
    const exactSubjectMatch =
      candidates.find((t) => t.subject.toUpperCase() === subjectUpper) ||
      candidates.find((t) => t.verified) ||
      candidates[0];

    this.getDb()
      .prepare("UPDATE glossary_terms SET hit_count = hit_count + 1, updated_at = datetime('now') WHERE id = ?")
      .run(exactSubjectMatch.id);
    exactSubjectMatch.hit_count += 1;

    return exactSubjectMatch;
  }

  public findMatchingGlossaryTerms(
    text: string,
    direction: TranslationDirection,
    subject = 'GENERAL',
    limit = 20
  ): GlossaryTerm[] {
    this.getDb();
    const normInput =
      direction === 'en-to-gu' ? normalizeEnglishKey(text) : normalizeGujaratiKey(text);
    if (!normInput) return [];

    const subjectUpper = subject.toUpperCase();
    const matches: GlossaryTerm[] = [];
    const seen = new Set<string>();

    for (const term of this.allGlossary) {
      if (
        subjectUpper !== 'GENERAL' &&
        term.subject.toUpperCase() !== 'GENERAL' &&
        term.subject.toUpperCase() !== subjectUpper
      ) {
        continue;
      }

      const needle =
        direction === 'en-to-gu'
          ? normalizeEnglishKey(term.english_term)
          : normalizeGujaratiKey(term.gujarati_term);

      if (needle.length < 2) continue;

      let matched = false;
      if (direction === 'en-to-gu') {
        if (needle.includes(' ')) {
          matched = normInput.includes(needle);
        } else {
          const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          matched = new RegExp(`\\b${escaped}\\b`, 'i').test(normInput);
        }
      } else {
        matched = normInput.includes(needle);
      }

      if (matched) {
        const dedupKey = `${term.english_term.toLowerCase()}::${term.gujarati_term}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          matches.push(term);
          if (matches.length >= limit) break;
        }
      }
    }

    return matches;
  }

  public listGlossary(params?: {
    search?: string;
    subject?: string;
    verifiedOnly?: boolean;
    limit?: number;
  }): GlossaryTerm[] {
    const db = this.getDb();
    const clauses: string[] = [];
    const values: any[] = [];

    if (params?.search?.trim()) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      clauses.push('(LOWER(english_term) LIKE ? OR gujarati_term LIKE ? OR LOWER(chapter) LIKE ?)');
      values.push(q, `%${params.search.trim()}%`, q);
    }
    if (params?.subject && params.subject !== 'ALL') {
      clauses.push('UPPER(subject) = ?');
      values.push(params.subject.toUpperCase());
    }
    if (params?.verifiedOnly) {
      clauses.push('verified = 1');
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params?.limit || 250, 1), 2000);
    const rows = db
      .prepare(`SELECT * FROM glossary_terms ${where} ORDER BY verified DESC, hit_count DESC, id DESC LIMIT ?`)
      .all(...values, limit) as any[];

    return rows.map(this.mapGlossaryRow);
  }

  public upsertGlossaryTerm(input: {
    id?: number;
    english_term: string;
    gujarati_term: string;
    subject?: string;
    ncert_class?: string;
    chapter?: string;
    verified?: boolean;
  }): GlossaryTerm {
    const db = this.getDb();
    const english = normalizeText(input.english_term);
    const gujarati = normalizeText(input.gujarati_term);
    const subject = (input.subject || 'GENERAL').toUpperCase();
    const ncertClass = (input.ncert_class || '').trim();
    const chapter = (input.chapter || '').trim();
    const verified = input.verified === false ? 0 : 1;

    if (input.id) {
      db.prepare(`
        UPDATE glossary_terms
        SET english_term = ?, gujarati_term = ?, english_norm = ?, gujarati_norm = ?,
            subject = ?, ncert_class = ?, chapter = ?, verified = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        english,
        gujarati,
        normalizeEnglishKey(english),
        normalizeGujaratiKey(gujarati),
        subject,
        ncertClass,
        chapter,
        verified,
        input.id
      );
      this.refreshGlossaryCache();
      const row = db.prepare('SELECT * FROM glossary_terms WHERE id = ?').get(input.id);
      return this.mapGlossaryRow(row);
    }

    db.prepare(`
      INSERT INTO glossary_terms
      (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(english_norm, gujarati_norm, subject) DO UPDATE SET
        english_term = excluded.english_term,
        gujarati_term = excluded.gujarati_term,
        ncert_class = COALESCE(NULLIF(excluded.ncert_class, ''), glossary_terms.ncert_class),
        chapter = COALESCE(NULLIF(excluded.chapter, ''), glossary_terms.chapter),
        verified = MAX(glossary_terms.verified, excluded.verified),
        updated_at = datetime('now')
    `).run(
      english,
      gujarati,
      normalizeEnglishKey(english),
      normalizeGujaratiKey(gujarati),
      subject,
      ncertClass,
      chapter,
      verified
    );

    this.refreshGlossaryCache();
    const row = db
      .prepare(
        'SELECT * FROM glossary_terms WHERE english_norm = ? AND gujarati_norm = ? AND subject = ?'
      )
      .get(normalizeEnglishKey(english), normalizeGujaratiKey(gujarati), subject);
    return this.mapGlossaryRow(row);
  }

  public bulkImportGlossary(
    entries: Array<{
      english_term: string;
      gujarati_term: string;
      subject?: string;
      ncert_class?: string;
      chapter?: string;
      verified?: boolean;
    }>
  ): number {
    let imported = 0;
    for (const item of entries) {
      if (!item.english_term?.trim() || !item.gujarati_term?.trim()) continue;
      this.upsertGlossaryTerm(item);
      imported++;
    }
    return imported;
  }

  public deleteGlossaryTerm(id: number): boolean {
    const res = this.getDb().prepare('DELETE FROM glossary_terms WHERE id = ?').run(id);
    this.refreshGlossaryCache();
    return Number(res.changes) > 0;
  }

  public lookupTranslationMemory(
    sourceText: string,
    direction: TranslationDirection,
    subject = 'GENERAL'
  ): TranslationMemoryItem | null {
    const db = this.getDb();
    const key = computeCacheKey(sourceText, direction, subject);
    let row = db.prepare('SELECT * FROM translation_memory WHERE cache_key = ?').get(key) as any;

    // Fallback to GENERAL cache key if subject-specific cache misses
    if (!row && subject.toUpperCase() !== 'GENERAL') {
      const generalKey = computeCacheKey(sourceText, direction, 'GENERAL');
      row = db.prepare('SELECT * FROM translation_memory WHERE cache_key = ?').get(generalKey) as any;
    }

    if (!row) return null;

    db.prepare(
      "UPDATE translation_memory SET hit_count = hit_count + 1, updated_at = datetime('now') WHERE id = ?"
    ).run(row.id);

    return this.mapMemoryRow({ ...row, hit_count: Number(row.hit_count || 0) + 1 });
  }

  private mapMemoryRow = (row: any): TranslationMemoryItem => ({
    id: Number(row.id),
    cache_key: row.cache_key,
    direction: row.direction as TranslationDirection,
    subject: row.subject,
    source_text: row.source_text,
    translated_text: row.translated_text,
    provider: row.provider,
    model: row.model || '',
    hit_count: Number(row.hit_count || 0),
    edited_by_sme: Boolean(row.edited_by_sme),
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  public saveTranslationMemory(input: {
    source_text: string;
    translated_text: string;
    direction: TranslationDirection;
    subject: string;
    provider: 'local-glossary' | 'local-memory' | 'gemini-api' | 'ollama';
    model?: string;
    edited_by_sme?: boolean;
  }): TranslationMemoryItem {
    const db = this.getDb();
    const subject = (input.subject || 'GENERAL').toUpperCase();
    const cacheKey = computeCacheKey(input.source_text, input.direction, subject);

    db.prepare(`
      INSERT INTO translation_memory
      (cache_key, direction, subject, source_text, translated_text, provider, model, edited_by_sme)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        translated_text = excluded.translated_text,
        provider = excluded.provider,
        model = excluded.model,
        edited_by_sme = excluded.edited_by_sme,
        updated_at = datetime('now')
    `).run(
      cacheKey,
      input.direction,
      subject,
      input.source_text,
      input.translated_text,
      input.provider,
      input.model || '',
      input.edited_by_sme ? 1 : 0
    );

    const row = db.prepare('SELECT * FROM translation_memory WHERE cache_key = ?').get(cacheKey);
    return this.mapMemoryRow(row);
  }

  public updateTranslationMemory(id: number, translatedText: string): TranslationMemoryItem | null {
    const db = this.getDb();
    const res = db
      .prepare(
        "UPDATE translation_memory SET translated_text = ?, edited_by_sme = 1, updated_at = datetime('now') WHERE id = ?"
      )
      .run(translatedText, id);
    if (Number(res.changes) === 0) return null;
    const row = db.prepare('SELECT * FROM translation_memory WHERE id = ?').get(id);
    return this.mapMemoryRow(row);
  }

  public listTranslationMemory(params?: {
    search?: string;
    direction?: string;
    subject?: string;
    limit?: number;
  }): TranslationMemoryItem[] {
    const db = this.getDb();
    const clauses: string[] = [];
    const values: any[] = [];

    if (params?.search?.trim()) {
      const q = `%${params.search.trim()}%`;
      clauses.push('(source_text LIKE ? OR translated_text LIKE ?)');
      values.push(q, q);
    }
    if (params?.direction && params.direction !== 'ALL') {
      clauses.push('direction = ?');
      values.push(params.direction);
    }
    if (params?.subject && params.subject !== 'ALL') {
      clauses.push('UPPER(subject) = ?');
      values.push(params.subject.toUpperCase());
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params?.limit || 100, 1), 1000);
    const rows = db
      .prepare(`SELECT * FROM translation_memory ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .all(...values, limit) as any[];
    return rows.map(this.mapMemoryRow);
  }

  public deleteTranslationMemory(id: number): boolean {
    const res = this.getDb().prepare('DELETE FROM translation_memory WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // MCQ Solutions Store
  private mapMcqRow = (row: any): McqSolutionRecord => ({
    id: Number(row.id),
    question_hash: row.question_hash,
    course_id: row.course_id ? Number(row.course_id) : null,
    subject_id: row.subject_id ? Number(row.subject_id) : null,
    chapter_id: row.chapter_id ? Number(row.chapter_id) : null,
    course_name: row.course_name || '',
    subject: row.subject,
    chapter: row.chapter || '',
    practice: row.practice || '',
    subtopic: row.subtopic || '',
    difficulty: row.difficulty || 'Medium',
    category: row.category || 'Numerical',
    answer: row.answer || '1',
    medium: row.medium || 'English',
    en_json: row.en_json ? JSON.parse(row.en_json) : null,
    gu_json: row.gu_json ? JSON.parse(row.gu_json) : null,
    hit_count: Number(row.hit_count || 0),
    edited_by_sme: Boolean(row.edited_by_sme),
    created_at: row.created_at,
    updated_at: row.updated_at,
  });

  public lookupMcqSolution(questionHash: string): McqSolutionRecord | null {
    const db = this.getDb();
    const row = db
      .prepare('SELECT * FROM mcq_solutions WHERE question_hash = ?')
      .get(questionHash) as any;
    if (!row) return null;

    db.prepare(
      "UPDATE mcq_solutions SET hit_count = hit_count + 1, updated_at = datetime('now') WHERE id = ?"
    ).run(row.id);

    return this.mapMcqRow({ ...row, hit_count: Number(row.hit_count || 0) + 1 });
  }

  public saveMcqSolution(input: {
    questionHash?: string;
    enQuestion?: QuestionData | null;
    guQuestion?: QuestionData | null;
    primaryQuestion: QuestionData;
    editedBySme?: boolean;
    courseId?: number | null;
    subjectId?: number | null;
    chapterId?: number | null;
    courseName?: string;
  }): McqSolutionRecord {
    const db = this.getDb();
    const q = input.primaryQuestion;
    const hash = input.questionHash || computeQuestionHash(q);
    const existing = db
      .prepare('SELECT * FROM mcq_solutions WHERE question_hash = ?')
      .get(hash) as any;

    const enJson = input.enQuestion
      ? JSON.stringify(input.enQuestion)
      : existing?.en_json || (q.medium === 'English' ? JSON.stringify(q) : null);
    const guJson = input.guQuestion
      ? JSON.stringify(input.guQuestion)
      : existing?.gu_json || (q.medium === 'ગુજરાતી' ? JSON.stringify(q) : null);

    db.prepare(`
      INSERT INTO mcq_solutions
      (question_hash, course_id, subject_id, chapter_id, course_name, subject, chapter, practice, subtopic, difficulty, category, answer, medium, en_json, gu_json, edited_by_sme)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(question_hash) DO UPDATE SET
        course_id = COALESCE(excluded.course_id, mcq_solutions.course_id),
        subject_id = COALESCE(excluded.subject_id, mcq_solutions.subject_id),
        chapter_id = COALESCE(excluded.chapter_id, mcq_solutions.chapter_id),
        course_name = COALESCE(NULLIF(excluded.course_name, ''), mcq_solutions.course_name),
        subject = excluded.subject,
        chapter = excluded.chapter,
        practice = excluded.practice,
        subtopic = excluded.subtopic,
        difficulty = excluded.difficulty,
        category = excluded.category,
        answer = excluded.answer,
        medium = CASE
          WHEN excluded.en_json IS NOT NULL AND excluded.gu_json IS NOT NULL THEN 'Bilingual'
          ELSE excluded.medium
        END,
        en_json = COALESCE(excluded.en_json, mcq_solutions.en_json),
        gu_json = COALESCE(excluded.gu_json, mcq_solutions.gu_json),
        edited_by_sme = MAX(mcq_solutions.edited_by_sme, excluded.edited_by_sme),
        updated_at = datetime('now')
    `).run(
      hash,
      input.courseId ?? null,
      input.subjectId ?? null,
      input.chapterId ?? null,
      input.courseName || q.course || '',
      (q.subjectname || 'PHYSICS').toUpperCase(),
      q.chapter || '',
      q.practice || q.ncertTopic || '',
      q.subtopic || q.ncertTopic || '',
      String(q.difficulty || 'Medium'),
      q.category || 'Numerical',
      String(q.Answer || q.answerKey || '1'),
      enJson && guJson ? 'Bilingual' : q.medium || 'English',
      enJson,
      guJson,
      input.editedBySme ? 1 : 0
    );

    const row = db.prepare('SELECT * FROM mcq_solutions WHERE question_hash = ?').get(hash);
    return this.mapMcqRow(row);
  }

  public listMcqSolutions(params?: {
    search?: string;
    subject?: string;
    medium?: string;
    courseId?: number;
    limit?: number;
  }): McqSolutionRecord[] {
    const db = this.getDb();
    const clauses: string[] = [];
    const values: any[] = [];

    if (params?.search?.trim()) {
      const q = `%${params.search.trim()}%`;
      clauses.push('(chapter LIKE ? OR course_name LIKE ? OR practice LIKE ? OR subtopic LIKE ? OR en_json LIKE ? OR gu_json LIKE ?)');
      values.push(q, q, q, q, q, q);
    }
    if (params?.subject && params.subject !== 'ALL') {
      clauses.push('UPPER(subject) = ?');
      values.push(params.subject.toUpperCase());
    }
    if (params?.courseId) {
      clauses.push('course_id = ?');
      values.push(params.courseId);
    }
    if (params?.medium && params.medium !== 'ALL') {
      if (params.medium === 'English') {
        clauses.push('en_json IS NOT NULL');
      } else if (params.medium === 'ગુજરાતી') {
        clauses.push('gu_json IS NOT NULL');
      } else {
        clauses.push('medium = ?');
        values.push(params.medium);
      }
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params?.limit || 100, 1), 500);
    const rows = db
      .prepare(`SELECT * FROM mcq_solutions ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`)
      .all(...values, limit) as any[];

    return rows.map(this.mapMcqRow);
  }

  public updateMcqSolution(
    id: number,
    lang: 'en' | 'gu',
    updatedQuestion: QuestionData
  ): McqSolutionRecord | null {
    const db = this.getDb();
    const existing = db.prepare('SELECT * FROM mcq_solutions WHERE id = ?').get(id) as any;
    if (!existing) return null;

    const column = lang === 'en' ? 'en_json' : 'gu_json';
    db.prepare(
      `UPDATE mcq_solutions SET ${column} = ?, answer = ?, difficulty = ?, edited_by_sme = 1, updated_at = datetime('now') WHERE id = ?`
    ).run(
      JSON.stringify(updatedQuestion),
      String(updatedQuestion.Answer || updatedQuestion.answerKey || existing.answer),
      String(updatedQuestion.difficulty || existing.difficulty),
      id
    );
    const row = db.prepare('SELECT * FROM mcq_solutions WHERE id = ?').get(id);
    return this.mapMcqRow(row);
  }

  public deleteMcqSolution(id: number): boolean {
    const res = this.getDb().prepare('DELETE FROM mcq_solutions WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  // Course -> Subject -> Chapter Curriculum Tree
  public createCourse(
    name: string,
    description = '',
    tag = 'NCERT'
  ): { id: number; name: string; tag: string; description: string; created_at: string } {
    const db = this.getDb();
    const clean = normalizeText(name);
    db.prepare(
      'INSERT OR IGNORE INTO courses (name, description, tag) VALUES (?, ?, ?)'
    ).run(clean, description.trim(), (tag || 'NCERT').trim().toUpperCase());
    return db
      .prepare('SELECT * FROM courses WHERE name = ? COLLATE NOCASE')
      .get(clean) as any;
  }

  public deleteCourse(id: number): boolean {
    const db = this.getDb();
    db.prepare('UPDATE mcq_batches SET course_id = NULL, subject_id = NULL, chapter_id = NULL WHERE course_id = ?').run(id);
    const res = db.prepare('DELETE FROM courses WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public createSubject(courseId: number, name: string): { id: number; course_id: number; name: string; created_at: string } {
    const db = this.getDb();
    const clean = normalizeText(name).toUpperCase();
    db.prepare(
      'INSERT OR IGNORE INTO subjects (course_id, name) VALUES (?, ?)'
    ).run(courseId, clean);
    return db
      .prepare('SELECT * FROM subjects WHERE course_id = ? AND name = ? COLLATE NOCASE')
      .get(courseId, clean) as any;
  }

  public deleteSubject(id: number): boolean {
    const db = this.getDb();
    db.prepare('UPDATE mcq_batches SET subject_id = NULL, chapter_id = NULL WHERE subject_id = ?').run(id);
    const res = db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public createChapter(
    subjectId: number,
    name: string,
    chapterNumber = '',
    description = ''
  ): { id: number; subject_id: number; name: string; chapter_number: string; description: string; created_at: string } {
    const db = this.getDb();
    const clean = normalizeText(name);
    db.prepare(
      'INSERT OR IGNORE INTO chapters (subject_id, name, chapter_number, description) VALUES (?, ?, ?, ?)'
    ).run(subjectId, clean, chapterNumber.trim(), description.trim());
    return db
      .prepare('SELECT * FROM chapters WHERE subject_id = ? AND name = ? COLLATE NOCASE')
      .get(subjectId, clean) as any;
  }

  public deleteChapter(id: number): boolean {
    const db = this.getDb();
    db.prepare('UPDATE mcq_batches SET chapter_id = NULL WHERE chapter_id = ?').run(id);
    const res = db.prepare('DELETE FROM chapters WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public getLibraryTree(): CourseNode[] {
    const db = this.getDb();
    const courses = db.prepare('SELECT * FROM courses ORDER BY id ASC').all() as any[];
    const subjects = db.prepare('SELECT * FROM subjects ORDER BY id ASC').all() as any[];
    const chapters = db.prepare('SELECT * FROM chapters ORDER BY id ASC').all() as any[];
    const batches = this.listMcqBatches(300);

    const batchesByChapter = new Map<number, McqBatchRecord[]>();
    for (const b of batches) {
      if (b.chapter_id) {
        const list = batchesByChapter.get(b.chapter_id) || [];
        list.push(b);
        batchesByChapter.set(b.chapter_id, list);
      }
    }

    const chaptersBySubject = new Map<number, ChapterNode[]>();
    for (const ch of chapters) {
      const chBatches = batchesByChapter.get(Number(ch.id)) || [];
      const totalQuestions = chBatches.reduce((acc, item) => acc + item.total_questions, 0);
      const node: ChapterNode = {
        id: Number(ch.id),
        subject_id: Number(ch.subject_id),
        name: ch.name,
        chapter_number: ch.chapter_number || '',
        description: ch.description || '',
        created_at: ch.created_at,
        batches: chBatches,
        totalQuestions,
      };
      const list = chaptersBySubject.get(node.subject_id) || [];
      list.push(node);
      chaptersBySubject.set(node.subject_id, list);
    }

    const subjectsByCourse = new Map<number, SubjectNode[]>();
    for (const s of subjects) {
      const node: SubjectNode = {
        id: Number(s.id),
        course_id: Number(s.course_id),
        name: s.name,
        created_at: s.created_at,
        chapters: chaptersBySubject.get(Number(s.id)) || [],
      };
      const list = subjectsByCourse.get(node.course_id) || [];
      list.push(node);
      subjectsByCourse.set(node.course_id, list);
    }

    return courses.map((c) => ({
      id: Number(c.id),
      name: c.name,
      tag: c.tag || 'NCERT',
      description: c.description || '',
      created_at: c.created_at,
      subjects: subjectsByCourse.get(Number(c.id)) || [],
    }));
  }

  private mapBatchRow = (row: any): McqBatchRecord => {
    const rawPayload = JSON.parse(row.payload_json);
    const sourceContent = row.source_content || rawPayload.sourceContent || '';
    const status = (row.status || 'completed') as BatchStatus;
    const processedCount = Number(row.processed_count ?? row.total_questions ?? 0);
    const totalCount = Number(row.total_count ?? row.total_questions ?? 0);
    const geminiHits = Number(row.gemini_hits ?? 0);
    const ollamaHits = Number(row.ollama_hits ?? 0);
    const activeEngines = row.active_engines || '';
    const errorMsg = row.error_msg || '';

    const parsedPayload: ProcessedChapter = {
      ...rawPayload,
      batchId: Number(row.id),
      courseId: row.course_id ? Number(row.course_id) : undefined,
      subjectId: row.subject_id ? Number(row.subject_id) : undefined,
      chapterId: row.chapter_id ? Number(row.chapter_id) : undefined,
      courseName: row.course_name || undefined,
      sourceContent,
      status,
      processedCount,
      totalCount,
      geminiHits,
      ollamaHits,
      activeEngines,
      errorMsg,
    };
    return {
      id: Number(row.id),
      file_name: row.file_name,
      chapter_name: row.chapter_name,
      course_id: row.course_id ? Number(row.course_id) : null,
      subject_id: row.subject_id ? Number(row.subject_id) : null,
      chapter_id: row.chapter_id ? Number(row.chapter_id) : null,
      course_name: row.course_name || '',
      mode: row.mode,
      direction: row.direction,
      subject: row.subject,
      total_questions: Number(row.total_questions),
      cache_hits: Number(row.cache_hits),
      status,
      processed_count: processedCount,
      total_count: totalCount,
      gemini_hits: geminiHits,
      ollama_hits: ollamaHits,
      active_engines: activeEngines,
      error_msg: errorMsg,
      source_content: sourceContent,
      payload_json: parsedPayload,
      created_by_user_id: row.created_by_user_id ? Number(row.created_by_user_id) : null,
      created_by_name: row.created_by_name || '',
      created_at: row.created_at,
      updated_at: row.updated_at || row.created_at,
    };
  };

  public saveMcqBatch(input: {
    file_name: string;
    chapter_name: string;
    course_id?: number | null;
    subject_id?: number | null;
    chapter_id?: number | null;
    course_name?: string;
    mode: string;
    direction: string;
    subject: string;
    total_questions: number;
    cache_hits: number;
    status?: BatchStatus;
    processed_count?: number;
    total_count?: number;
    gemini_hits?: number;
    ollama_hits?: number;
    active_engines?: string;
    error_msg?: string;
    created_by_user_id?: number | null;
    created_by_name?: string;
    source_content?: string;
    payload: ProcessedChapter;
  }): McqBatchRecord {
    const db = this.getDb();
    const sourceContent = input.source_content || input.payload.sourceContent || '';
    const status = input.status || 'completed';
    const processedCount = input.processed_count ?? input.total_questions;
    const totalCount = input.total_count ?? input.total_questions;
    const res = db
      .prepare(`
        INSERT INTO mcq_batches
        (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, ollama_hits, active_engines, error_msg, created_by_user_id, created_by_name, source_content, payload_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      `)
      .run(
        input.file_name,
        input.chapter_name,
        input.course_id ?? null,
        input.subject_id ?? null,
        input.chapter_id ?? null,
        input.course_name || '',
        input.mode,
        input.direction,
        input.subject.toUpperCase(),
        input.total_questions,
        input.cache_hits,
        status,
        processedCount,
        totalCount,
        input.gemini_hits ?? 0,
        input.ollama_hits ?? 0,
        input.active_engines ?? '',
        input.error_msg ?? '',
        input.created_by_user_id ?? null,
        input.created_by_name ?? '',
        sourceContent,
        JSON.stringify(input.payload)
      );

    const row = db
      .prepare('SELECT * FROM mcq_batches WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as any;
    return this.mapBatchRow(row);
  }

  public getMcqBatchById(id: number): McqBatchRecord | null {
    const row = this.getDb().prepare('SELECT * FROM mcq_batches WHERE id = ?').get(id) as any;
    return row ? this.mapBatchRow(row) : null;
  }

  public updateMcqBatchCheckpoint(
    id: number,
    patch: {
      status?: BatchStatus;
      processed_count?: number;
      total_count?: number;
      total_questions?: number;
      cache_hits?: number;
      gemini_hits?: number;
      ollama_hits?: number;
      active_engines?: string;
      error_msg?: string;
      payload?: ProcessedChapter;
    }
  ): McqBatchRecord | null {
    const db = this.getDb();
    const existing = db.prepare('SELECT * FROM mcq_batches WHERE id = ?').get(id) as any;
    if (!existing) return null;

    const sets: string[] = ["updated_at = datetime('now')"];
    const values: any[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.processed_count !== undefined) {
      sets.push('processed_count = ?');
      values.push(patch.processed_count);
    }
    if (patch.total_count !== undefined) {
      sets.push('total_count = ?');
      values.push(patch.total_count);
    }
    if (patch.total_questions !== undefined) {
      sets.push('total_questions = ?');
      values.push(patch.total_questions);
    }
    if (patch.cache_hits !== undefined) {
      sets.push('cache_hits = ?');
      values.push(patch.cache_hits);
    }
    if (patch.gemini_hits !== undefined) {
      sets.push('gemini_hits = ?');
      values.push(patch.gemini_hits);
    }
    if (patch.ollama_hits !== undefined) {
      sets.push('ollama_hits = ?');
      values.push(patch.ollama_hits);
    }
    if (patch.active_engines !== undefined) {
      sets.push('active_engines = ?');
      values.push(patch.active_engines);
    }
    if (patch.error_msg !== undefined) {
      sets.push('error_msg = ?');
      values.push(patch.error_msg);
    }
    if (patch.payload !== undefined) {
      sets.push('payload_json = ?');
      values.push(JSON.stringify(patch.payload));
    }

    values.push(id);
    db.prepare(`UPDATE mcq_batches SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getMcqBatchById(id);
  }

  public autoLearnFromEditedPairs(
    payload: ProcessedChapter,
    subject = 'GENERAL'
  ): number {
    if (!Array.isArray(payload.bilingualPairs) || payload.bilingualPairs.length === 0) {
      return 0;
    }
    let learned = 0;
    const isEnText = (s: string) => /[A-Za-z]/.test(s) && !/[\u0A80-\u0AFF]/.test(s);
    const isGuText = (s: string) => /[\u0A80-\u0AFF]/.test(s);

    for (const pair of payload.bilingualPairs) {
      const en = pair.en;
      const gu = pair.gu;
      if (!en || !gu) continue;
      const fields: Array<[string | undefined, string | undefined]> = [
        [en.subtopic, gu.subtopic],
        [en.practice, gu.practice],
        [en.chapter, gu.chapter],
        [en.option1, gu.option1],
        [en.option2, gu.option2],
        [en.option3, gu.option3],
        [en.option4, gu.option4],
      ];
      for (const [eVal, gVal] of fields) {
        const cleanE = (eVal || '').trim();
        const cleanG = (gVal || '').trim();
        if (
          cleanE &&
          cleanG &&
          cleanE.length >= 2 &&
          cleanE.length <= 60 &&
          cleanG.length >= 2 &&
          cleanG.length <= 80 &&
          !cleanE.includes('__MATH_') &&
          !cleanG.includes('__MATH_') &&
          !cleanE.includes('$') &&
          !cleanG.includes('$') &&
          isEnText(cleanE) &&
          isGuText(cleanG)
        ) {
          this.upsertGlossaryTerm({
            english_term: cleanE,
            gujarati_term: cleanG,
            subject: (en.subjectname || subject || 'GENERAL').toUpperCase(),
            chapter: en.chapter || '',
            verified: true,
          });
          learned += 1;
        }
      }
    }
    return learned;
  }

  public updateMcqBatchPayload(id: number, payload: ProcessedChapter): McqBatchRecord | null {
    const db = this.getDb();
    const existing = db.prepare('SELECT * FROM mcq_batches WHERE id = ?').get(id) as any;
    if (!existing) return null;

    db.prepare(
      'UPDATE mcq_batches SET payload_json = ?, total_questions = ? WHERE id = ?'
    ).run(JSON.stringify(payload), payload.questions?.length || existing.total_questions, id);

    // Sync edited questions back to mcq_solutions
    if (Array.isArray(payload.bilingualPairs) && payload.bilingualPairs.length > 0) {
      for (const pair of payload.bilingualPairs) {
        this.saveMcqSolution({
          questionHash: computeQuestionHash(pair.en),
          enQuestion: pair.en,
          guQuestion: pair.gu,
          primaryQuestion: pair.gu || pair.en,
          editedBySme: true,
          courseId: existing.course_id ?? null,
          subjectId: existing.subject_id ?? null,
          chapterId: existing.chapter_id ?? null,
          courseName: existing.course_name || '',
        });
      }
    } else if (Array.isArray(payload.questions)) {
      for (const q of payload.questions) {
        this.saveMcqSolution({
          questionHash: computeQuestionHash(q),
          enQuestion: q.medium === 'English' ? q : null,
          guQuestion: q.medium === 'ગુજરાતી' ? q : null,
          primaryQuestion: q,
          editedBySme: true,
          courseId: existing.course_id ?? null,
          subjectId: existing.subject_id ?? null,
          chapterId: existing.chapter_id ?? null,
          courseName: existing.course_name || '',
        });
      }
    }

    const row = db.prepare('SELECT * FROM mcq_batches WHERE id = ?').get(id) as any;
    return this.mapBatchRow(row);
  }

  public listMcqBatches(limit = 50, courseId?: number): McqBatchRecord[] {
    const db = this.getDb();
    const where = courseId ? 'WHERE course_id = ?' : '';
    const args = courseId ? [courseId, limit] : [limit];
    const rows = db
      .prepare(`SELECT * FROM mcq_batches ${where} ORDER BY id DESC LIMIT ?`)
      .all(...args) as any[];
    return rows.map(this.mapBatchRow);
  }

  public exportFullDatabaseSnapshot() {
    const db = this.getDb();
    const safeSettingKeys = [
      'execution_mode',
      'ollama_url',
      'ollama_translate_model',
      'ollama_solve_model',
      'chunk_size',
      'parallel_workers',
      'default_model',
      'available_models',
    ];
    const settings: Record<string, string> = {};
    for (const key of safeSettingKeys) {
      const val = this.getSetting(key);
      if (val !== null) settings[key] = val;
    }

    const chapterIds = new Set(
      (db.prepare('SELECT id FROM chapters').all() as Array<{ id: number }>).map((c) => Number(c.id))
    );
    const allBatches = (db.prepare('SELECT * FROM mcq_batches ORDER BY id ASC').all() as any[]).map(
      this.mapBatchRow
    );
    const unlinkedBatches = allBatches.filter(
      (b) => !b.chapter_id || !chapterIds.has(Number(b.chapter_id))
    );
    const mcqSolutions = (db.prepare('SELECT * FROM mcq_solutions ORDER BY id ASC').all() as any[]).map(
      this.mapMcqRow
    );
    const translationMemory = (
      db.prepare('SELECT * FROM translation_memory ORDER BY id ASC').all() as any[]
    ).map(this.mapMemoryRow);
    const glossaryTerms = (db.prepare('SELECT * FROM glossary_terms ORDER BY id ASC').all() as any[]).map(
      this.mapGlossaryRow
    );

    return {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      stats: this.getStats(),
      libraryTree: this.getLibraryTree(),
      unlinkedBatches,
      mcqSolutions,
      translationMemory,
      glossaryTerms,
      settings,
    };
  }

  public importFullDatabaseSnapshot(
    rawSnapshot: any,
    options?: { mode?: 'merge' | 'replace' }
  ): {
    mode: 'merge' | 'replace';
    courses: number;
    subjects: number;
    chapters: number;
    batches: number;
    mcqSolutions: number;
    translationMemory: number;
    glossaryTerms: number;
    settingsRestored: number;
    stats: StoreStats;
  } {
    if (!rawSnapshot || typeof rawSnapshot !== 'object') {
      throw new Error('Invalid backup file: expected a JSON object.');
    }

    const hasRecognizedSection =
      Array.isArray(rawSnapshot.libraryTree) ||
      Array.isArray(rawSnapshot.unlinkedBatches) ||
      Array.isArray(rawSnapshot.mcqSolutions) ||
      Array.isArray(rawSnapshot.translationMemory) ||
      Array.isArray(rawSnapshot.glossaryTerms);

    if (!hasRecognizedSection) {
      throw new Error(
        'Backup JSON is missing recognized sections (libraryTree, mcqSolutions, translationMemory, or glossaryTerms).'
      );
    }

    const mode: 'merge' | 'replace' = options?.mode === 'replace' ? 'replace' : 'merge';
    const db = this.getDb();

    let coursesCount = 0;
    let subjectsCount = 0;
    let chaptersCount = 0;
    let batchesCount = 0;
    let mcqSolutionsCount = 0;
    let translationMemoryCount = 0;
    let glossaryTermsCount = 0;
    let settingsRestored = 0;

    const courseIdMap = new Map<number, number>();
    const subjectIdMap = new Map<number, number>();
    const chapterIdMap = new Map<number, number>();

    const insertBatchRecord = (
      b: any,
      mappedIds: { courseId: number | null; subjectId: number | null; chapterId: number | null; courseName: string }
    ) => {
      const rawPayload =
        typeof b.payload_json === 'string'
          ? JSON.parse(b.payload_json)
          : b.payload_json && typeof b.payload_json === 'object'
            ? { ...b.payload_json }
            : null;
      if (!rawPayload) return;

      const fileName = String(b.file_name || rawPayload.fileName || 'imported_batch.json');
      const chapterName = String(b.chapter_name || rawPayload.chapterName || 'Imported Chapter');
      const batchMode = String(b.mode || rawPayload.mode || 'translate');
      const direction = String(b.direction || rawPayload.direction || 'en-to-gu');
      const subject = String(b.subject || rawPayload.subjectName || 'GENERAL').toUpperCase();
      const totalQ = Number(b.total_questions ?? rawPayload.questions?.length ?? 0);

      if (mode === 'merge') {
        const dup = db
          .prepare(
            `SELECT id FROM mcq_batches
             WHERE COALESCE(chapter_id, 0) = COALESCE(?, 0)
               AND file_name = ? AND mode = ? AND direction = ? AND total_questions = ?
             LIMIT 1`
          )
          .get(mappedIds.chapterId, fileName, batchMode, direction, totalQ) as { id: number } | undefined;
        if (dup) {
          return;
        }
      }

      const sourceContent = String(b.source_content || rawPayload.sourceContent || '');
      const nextPayload: ProcessedChapter = {
        ...rawPayload,
        courseId: mappedIds.courseId ?? undefined,
        subjectId: mappedIds.subjectId ?? undefined,
        chapterId: mappedIds.chapterId ?? undefined,
        courseName: mappedIds.courseName || rawPayload.courseName || undefined,
        sourceContent,
      };

      const saved = this.saveMcqBatch({
        file_name: fileName,
        chapter_name: chapterName,
        course_id: mappedIds.courseId,
        subject_id: mappedIds.subjectId,
        chapter_id: mappedIds.chapterId,
        course_name: mappedIds.courseName || b.course_name || '',
        mode: batchMode,
        direction,
        subject,
        total_questions: totalQ,
        cache_hits: Number(b.cache_hits ?? 0),
        status: b.status || 'completed',
        processed_count: Number(b.processed_count ?? totalQ),
        total_count: Number(b.total_count ?? totalQ),
        gemini_hits: Number(b.gemini_hits ?? 0),
        ollama_hits: Number(b.ollama_hits ?? 0),
        active_engines: String(b.active_engines || ''),
        error_msg: String(b.error_msg || ''),
        source_content: sourceContent,
        payload: nextPayload,
      });

      // Keep internal payload.batchId synced to newly inserted row ID
      db.prepare('UPDATE mcq_batches SET payload_json = ? WHERE id = ?').run(
        JSON.stringify({ ...saved.payload_json, batchId: saved.id }),
        saved.id
      );
      batchesCount++;
    };

    db.exec('BEGIN IMMEDIATE;');
    try {
      if (mode === 'replace') {
        db.exec(`
          DELETE FROM mcq_batches;
          DELETE FROM chapters;
          DELETE FROM subjects;
          DELETE FROM courses;
          DELETE FROM mcq_solutions;
          DELETE FROM translation_memory;
          DELETE FROM glossary_terms;
        `);
      }

      // 1. Restore Courses -> Subjects -> Chapters -> Batches
      if (Array.isArray(rawSnapshot.libraryTree)) {
        for (const course of rawSnapshot.libraryTree) {
          if (!course?.name) continue;
          const createdCourse = this.createCourse(
            String(course.name),
            String(course.description || ''),
            String(course.tag || 'NCERT')
          );
          if (course.id) courseIdMap.set(Number(course.id), Number(createdCourse.id));
          coursesCount++;

          if (Array.isArray(course.subjects)) {
            for (const subj of course.subjects) {
              if (!subj?.name) continue;
              const createdSubj = this.createSubject(createdCourse.id, String(subj.name));
              if (subj.id) subjectIdMap.set(Number(subj.id), Number(createdSubj.id));
              subjectsCount++;

              if (Array.isArray(subj.chapters)) {
                for (const ch of subj.chapters) {
                  if (!ch?.name) continue;
                  const createdCh = this.createChapter(
                    createdSubj.id,
                    String(ch.name),
                    String(ch.chapter_number || ''),
                    String(ch.description || '')
                  );
                  if (ch.id) chapterIdMap.set(Number(ch.id), Number(createdCh.id));
                  chaptersCount++;

                  if (Array.isArray(ch.batches)) {
                    for (const batch of ch.batches) {
                      insertBatchRecord(batch, {
                        courseId: createdCourse.id,
                        subjectId: createdSubj.id,
                        chapterId: createdCh.id,
                        courseName: createdCourse.name,
                      });
                    }
                  }
                }
              }
            }
          }
        }
      }

      // 2. Restore unlinked batches if any
      if (Array.isArray(rawSnapshot.unlinkedBatches)) {
        for (const batch of rawSnapshot.unlinkedBatches) {
          const mappedCourseId = batch.course_id ? (courseIdMap.get(Number(batch.course_id)) ?? null) : null;
          const mappedSubjectId = batch.subject_id ? (subjectIdMap.get(Number(batch.subject_id)) ?? null) : null;
          const mappedChapterId = batch.chapter_id ? (chapterIdMap.get(Number(batch.chapter_id)) ?? null) : null;
          insertBatchRecord(batch, {
            courseId: mappedCourseId,
            subjectId: mappedSubjectId,
            chapterId: mappedChapterId,
            courseName: String(batch.course_name || ''),
          });
        }
      }

      // 3. Restore MCQ Solutions
      if (Array.isArray(rawSnapshot.mcqSolutions)) {
        for (const item of rawSnapshot.mcqSolutions) {
          const enQ = item.en_json || null;
          const guQ = item.gu_json || null;
          const primaryQ = guQ || enQ;
          if (!primaryQ) continue;
          const mappedCourseId = item.course_id ? (courseIdMap.get(Number(item.course_id)) ?? null) : null;
          const mappedSubjectId = item.subject_id ? (subjectIdMap.get(Number(item.subject_id)) ?? null) : null;
          const mappedChapterId = item.chapter_id ? (chapterIdMap.get(Number(item.chapter_id)) ?? null) : null;
          this.saveMcqSolution({
            questionHash: String(item.question_hash || computeQuestionHash(enQ || primaryQ)),
            enQuestion: enQ,
            guQuestion: guQ,
            primaryQuestion: primaryQ,
            editedBySme: Boolean(item.edited_by_sme),
            courseId: mappedCourseId,
            subjectId: mappedSubjectId,
            chapterId: mappedChapterId,
            courseName: String(item.course_name || ''),
          });
          mcqSolutionsCount++;
        }
      }

      // 4. Restore Translation Memory
      if (Array.isArray(rawSnapshot.translationMemory)) {
        const stmtMem = db.prepare(`
          INSERT INTO translation_memory
          (cache_key, direction, subject, source_text, translated_text, provider, model, edited_by_sme, hit_count)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(cache_key) DO UPDATE SET
            translated_text = excluded.translated_text,
            edited_by_sme = MAX(translation_memory.edited_by_sme, excluded.edited_by_sme),
            hit_count = MAX(translation_memory.hit_count, excluded.hit_count),
            updated_at = datetime('now')
        `);
        for (const m of rawSnapshot.translationMemory) {
          if (!m?.source_text || !m?.translated_text) continue;
          const dir: TranslationDirection = m.direction === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu';
          const subj = String(m.subject || 'GENERAL').toUpperCase();
          const key = String(m.cache_key || computeCacheKey(m.source_text, dir, subj));
          stmtMem.run(
            key,
            dir,
            subj,
            String(m.source_text),
            String(m.translated_text),
            String(m.provider || 'local-memory'),
            String(m.model || ''),
            m.edited_by_sme ? 1 : 0,
            Number(m.hit_count ?? 1)
          );
          translationMemoryCount++;
        }
      }

      // 5. Restore Glossary Terms
      if (Array.isArray(rawSnapshot.glossaryTerms)) {
        const stmtGlossary = db.prepare(`
          INSERT INTO glossary_terms
          (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified, hit_count)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(english_norm, gujarati_norm, subject) DO UPDATE SET
            verified = MAX(glossary_terms.verified, excluded.verified),
            hit_count = MAX(glossary_terms.hit_count, excluded.hit_count),
            ncert_class = COALESCE(NULLIF(excluded.ncert_class, ''), glossary_terms.ncert_class),
            chapter = COALESCE(NULLIF(excluded.chapter, ''), glossary_terms.chapter),
            updated_at = datetime('now')
        `);
        for (const g of rawSnapshot.glossaryTerms) {
          const en = normalizeText(String(g?.english_term || g?.english || ''));
          const gu = normalizeText(String(g?.gujarati_term || g?.gujarati || ''));
          if (!en || !gu) continue;
          const subj = String(g.subject || 'GENERAL').toUpperCase();
          stmtGlossary.run(
            en,
            gu,
            normalizeEnglishKey(en),
            normalizeGujaratiKey(gu),
            subj,
            String(g.ncert_class || '11-12'),
            String(g.chapter || ''),
            g.verified === 0 || g.verified === false ? 0 : 1,
            Number(g.hit_count ?? 0)
          );
          glossaryTermsCount++;
        }
      }

      // 6. Restore safe non-secret settings if provided
      if (rawSnapshot.settings && typeof rawSnapshot.settings === 'object') {
        const allowedKeys = new Set([
          'execution_mode',
          'ollama_url',
          'ollama_translate_model',
          'ollama_solve_model',
          'chunk_size',
          'parallel_workers',
          'default_model',
          'available_models',
        ]);
        for (const [k, v] of Object.entries(rawSnapshot.settings)) {
          if (allowedKeys.has(k) && typeof v === 'string' && v.trim()) {
            this.setSetting(k, v);
            settingsRestored++;
          }
        }
      }

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    if (mode === 'replace' && glossaryTermsCount === 0) {
      this.seedNcertMasterGlossary();
    }
    this.refreshGlossaryCache();

    return {
      mode,
      courses: coursesCount,
      subjects: subjectsCount,
      chapters: chaptersCount,
      batches: batchesCount,
      mcqSolutions: mcqSolutionsCount,
      translationMemory: translationMemoryCount,
      glossaryTerms: glossaryTermsCount,
      settingsRestored,
      stats: this.getStats(),
    };
  }

  public deleteMcqBatch(id: number): boolean {
    const res = this.getDb().prepare('DELETE FROM mcq_batches WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public getSetting(key: string): string | null {
    const row = this.getDb()
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  public setSetting(key: string, value: string): void {
    this.getDb()
      .prepare(`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = datetime('now')
      `)
      .run(key, value);
  }

  public syncApiKeyWithProcessEnv(): void {
    const envKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
    const dbKey = (this.getSetting('gemini_api_key') || '').trim();
    if (envKey) {
      if (envKey !== dbKey) {
        this.setSetting('gemini_api_key', envKey);
      }
    } else if (dbKey) {
      process.env.GEMINI_API_KEY = dbKey;
    }

    // Migrate away from deprecated gemini-2.5-flash if stored previously
    const savedModel = this.getSetting('default_model');
    if (!savedModel || savedModel === 'gemini-2.5-flash') {
      this.setSetting('default_model', 'gemini-3.5-flash-lite');
    }
  }

  public getDefaultModel(): string {
    const saved = this.getSetting('default_model');
    if (!saved || saved === 'gemini-2.5-flash') {
      return 'gemini-3.5-flash-lite';
    }
    return saved;
  }

  public getAvailableModels(): string[] {
    const raw = this.getSetting('available_models');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      } catch {
        // ignore invalid json
      }
    }
    return [
      'gemini-3.5-flash-lite',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.1-pro-preview',
    ];
  }

  public getEngineConfig(): EngineConfig {
    const rawMode = this.getSetting('execution_mode');
    const executionMode: ExecutionMode =
      rawMode === 'hybrid-parallel' ||
      rawMode === 'smart-fallback' ||
      rawMode === 'cloud-only' ||
      rawMode === 'local-only'
        ? rawMode
        : 'smart-fallback';
    const ollamaUrl = (this.getSetting('ollama_url') || 'http://localhost:11434').trim().replace(/\/+$/, '');
    const ollamaTranslateModel = (this.getSetting('ollama_translate_model') || 'translategemma:4b').trim();
    const ollamaSolveModel = (this.getSetting('ollama_solve_model') || 'gemma4:e4b').trim();
    const chunkSizeRaw = Number(this.getSetting('chunk_size') || 10);
    const workersRaw = Number(this.getSetting('parallel_workers') || 3);

    return {
      executionMode,
      ollamaUrl: ollamaUrl || 'http://localhost:11434',
      ollamaTranslateModel: ollamaTranslateModel || 'translategemma:4b',
      ollamaSolveModel: ollamaSolveModel || 'gemma4:e4b',
      chunkSize: Number.isFinite(chunkSizeRaw) && chunkSizeRaw >= 1 && chunkSizeRaw <= 20 ? chunkSizeRaw : 10,
      parallelWorkers: Number.isFinite(workersRaw) && workersRaw >= 1 && workersRaw <= 8 ? workersRaw : 3,
    };
  }

  public setEngineConfig(patch: Partial<EngineConfig>): EngineConfig {
    if (patch.executionMode) this.setSetting('execution_mode', patch.executionMode);
    if (patch.ollamaUrl !== undefined) {
      this.setSetting('ollama_url', patch.ollamaUrl.trim().replace(/\/+$/, '') || 'http://localhost:11434');
    }
    if (patch.ollamaTranslateModel) {
      this.setSetting('ollama_translate_model', patch.ollamaTranslateModel.trim());
    }
    if (patch.ollamaSolveModel) {
      this.setSetting('ollama_solve_model', patch.ollamaSolveModel.trim());
    }
    if (patch.chunkSize !== undefined) {
      const clamped = Math.min(20, Math.max(1, Math.round(Number(patch.chunkSize) || 10)));
      this.setSetting('chunk_size', String(clamped));
    }
    if (patch.parallelWorkers !== undefined) {
      const clamped = Math.min(8, Math.max(1, Math.round(Number(patch.parallelWorkers) || 3)));
      this.setSetting('parallel_workers', String(clamped));
    }
    return this.getEngineConfig();
  }

  public getStats(): StoreStats {
    const db = this.getDb();
    const g = db.prepare('SELECT COUNT(*) AS total, SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) AS verified, COALESCE(SUM(hit_count), 0) AS hits FROM glossary_terms').get() as any;
    const m = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(hit_count), 0) AS hits FROM translation_memory').get() as any;
    const mcq = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(hit_count), 0) AS hits FROM mcq_solutions').get() as any;
    const batches = db.prepare('SELECT COUNT(*) AS total FROM mcq_batches').get() as any;

    const rawKey = (
      process.env.GEMINI_API_KEY ||
      process.env.API_KEY ||
      this.getSetting('gemini_api_key') ||
      ''
    ).trim();
    const maskedApiKey =
      rawKey.length > 8
        ? `${rawKey.slice(0, 4)}••••${rawKey.slice(-4)}`
        : rawKey
          ? '••••'
          : '';

    return {
      glossaryCount: Number(g?.total || 0),
      verifiedGlossaryCount: Number(g?.verified || 0),
      memoryCount: Number(m?.total || 0),
      totalCacheHits: Number(g?.hits || 0) + Number(m?.hits || 0) + Number(mcq?.hits || 0),
      mcqSolutionsCount: Number(mcq?.total || 0),
      mcqBatchesCount: Number(batches?.total || 0),
      apiKeyConfigured: Boolean(rawKey),
      maskedApiKey,
      activeModel: this.getDefaultModel(),
      availableModels: this.getAvailableModels(),
      engineConfig: this.getEngineConfig(),
      dbPath: this.dbFilePath,
    };
  }

  // ============================================================================
  // Multi-User Authentication, Role Presets & Granular Permission Marks
  // ============================================================================

  private mapUserRow = (row: any): UserAccount => {
    const role = (
      row.role === 'admin' ||
      row.role === 'sme_editor' ||
      row.role === 'translator' ||
      row.role === 'viewer'
        ? row.role
        : 'viewer'
    ) as UserRole;

    let parsedPerms: Partial<RolePermissions> | null = null;
    try {
      parsedPerms = JSON.parse(row.permissions_json || '{}');
    } catch {
      parsedPerms = null;
    }

    return {
      id: Number(row.id),
      username: String(row.username),
      displayName: String(row.display_name),
      role,
      permissions: normalizePermissions(role, parsedPerms, this.getRolePresets()),
      isActive: Number(row.is_active) === 1,
      lastLoginAt: row.last_login_at || null,
      createdAt: row.created_at,
    };
  };

  private invalidateUserCache(userId: number): void {
    this.userCache.delete(userId);
    for (const [tokenHash, entry] of this.sessionCache.entries()) {
      if (entry.userId === userId) {
        this.sessionCache.delete(tokenHash);
      }
    }
  }

  public getRolePresets(): Record<UserRole, RolePermissions> {
    const raw = this.getSetting('role_presets_json');
    const result: Record<UserRole, RolePermissions> = {
      admin: { ...DEFAULT_ROLE_PERMISSIONS.admin },
      sme_editor: { ...DEFAULT_ROLE_PERMISSIONS.sme_editor },
      translator: { ...DEFAULT_ROLE_PERMISSIONS.translator },
      viewer: { ...DEFAULT_ROLE_PERMISSIONS.viewer },
    };
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        for (const r of ['admin', 'sme_editor', 'translator', 'viewer'] as UserRole[]) {
          if (parsed?.[r]) {
            result[r] = normalizePermissions(r, parsed[r]);
          }
        }
      } catch {
        // ignore invalid json
      }
    }
    return result;
  }

  public updateRolePreset(
    role: UserRole,
    permissions: Partial<RolePermissions>,
    applyToExistingUsers = false
  ): Record<UserRole, RolePermissions> {
    const presets = this.getRolePresets();
    const updated = normalizePermissions(role, permissions, presets);
    if (role === 'admin') {
      updated.canManageUsers = true;
      updated.canManageSettings = true;
    }
    presets[role] = updated;
    this.setSetting('role_presets_json', JSON.stringify(presets));

    if (applyToExistingUsers) {
      const db = this.getDb();
      db.prepare("UPDATE users SET permissions_json = ?, updated_at = datetime('now') WHERE role = ?").run(
        JSON.stringify(updated),
        role
      );
      const affected = db.prepare('SELECT id FROM users WHERE role = ?').all(role) as Array<{ id: number }>;
      affected.forEach((u) => this.invalidateUserCache(Number(u.id)));
    }
    return presets;
  }

  public getUsersCount(): number {
    const row = this.getDb().prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    return Number(row?.cnt || 0);
  }

  public needsInitialSetup(): boolean {
    return this.getUsersCount() === 0;
  }

  public listUsers(): UserAccount[] {
    const rows = this.getDb().prepare('SELECT * FROM users ORDER BY id ASC').all() as any[];
    return rows.map(this.mapUserRow);
  }

  public getUserById(id: number): UserAccount | null {
    const cached = this.userCache.get(id);
    if (cached) return cached;
    const row = this.getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!row) return null;
    const user = this.mapUserRow(row);
    this.userCache.set(user.id, user);
    return user;
  }

  public createUser(input: {
    username: string;
    displayName: string;
    password: string;
    role: UserRole;
    permissions?: Partial<RolePermissions>;
    isActive?: boolean;
  }): UserAccount {
    const cleanUsername = input.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!cleanUsername || cleanUsername.length < 2) {
      throw new Error('Username must be at least 2 alphanumeric characters.');
    }
    if (!input.password || input.password.length < 4) {
      throw new Error('Password must be at least 4 characters long.');
    }
    const displayName = (input.displayName || cleanUsername).trim();
    const role: UserRole =
      input.role === 'admin' ||
      input.role === 'sme_editor' ||
      input.role === 'translator' ||
      input.role === 'viewer'
        ? input.role
        : 'translator';

    const db = this.getDb();
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername);
    if (existing) {
      throw new Error(`Username "${cleanUsername}" already exists.`);
    }

    const presets = this.getRolePresets();
    const perms = normalizePermissions(role, input.permissions, presets);
    const pwHash = hashPassword(input.password);
    const isActive = input.isActive === false ? 0 : 1;

    const res = db
      .prepare(`
        INSERT INTO users (username, display_name, role, permissions_json, password_hash, is_active)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(cleanUsername, displayName, role, JSON.stringify(perms), pwHash, isActive);

    return this.getUserById(Number(res.lastInsertRowid))!;
  }

  public updateUser(
    id: number,
    patch: {
      displayName?: string;
      role?: UserRole;
      permissions?: Partial<RolePermissions>;
      password?: string;
      isActive?: boolean;
    }
  ): UserAccount | null {
    const db = this.getDb();
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!current) return null;

    const currentMapped = this.mapUserRow(current);
    const nextRole = patch.role || currentMapped.role;
    const nextActive = patch.isActive !== undefined ? patch.isActive : currentMapped.isActive;

    // Prevent disabling or removing Admin permission from the last active admin
    if (currentMapped.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
      const otherAdmins = db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?")
        .get(id) as { cnt: number };
      if (Number(otherAdmins?.cnt || 0) === 0) {
        throw new Error('Cannot disable or demote the last active Admin account.');
      }
    }

    const presets = this.getRolePresets();
    let nextPerms: RolePermissions;
    if (patch.permissions) {
      nextPerms = normalizePermissions(nextRole, { ...currentMapped.permissions, ...patch.permissions }, presets);
    } else if (patch.role && patch.role !== currentMapped.role) {
      nextPerms = { ...presets[nextRole] };
    } else {
      nextPerms = currentMapped.permissions;
    }

    const sets: string[] = ["updated_at = datetime('now')"];
    const args: any[] = [];

    if (patch.displayName !== undefined && patch.displayName.trim()) {
      sets.push('display_name = ?');
      args.push(patch.displayName.trim());
    }
    sets.push('role = ?', 'permissions_json = ?', 'is_active = ?');
    args.push(nextRole, JSON.stringify(nextPerms), nextActive ? 1 : 0);

    if (patch.password && patch.password.trim().length > 0) {
      if (patch.password.trim().length < 4) {
        throw new Error('New password must be at least 4 characters long.');
      }
      sets.push('password_hash = ?');
      args.push(hashPassword(patch.password.trim()));
    }

    args.push(id);
    db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args);
    if (!nextActive) {
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(id);
    }
    this.invalidateUserCache(id);
    return this.getUserById(id);
  }

  public deleteUser(id: number): boolean {
    const db = this.getDb();
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!target) return false;

    if (target.role === 'admin') {
      const otherAdmins = db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?")
        .get(id) as { cnt: number };
      if (Number(otherAdmins?.cnt || 0) === 0) {
        throw new Error('Cannot delete the last active Admin account.');
      }
    }

    this.invalidateUserCache(id);
    const res = db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  public authenticateUser(
    username: string,
    password: string
  ): { user: UserAccount; sessionToken: string; expiresAt: string } | null {
    const clean = username.trim().toLowerCase();
    const db = this.getDb();
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(clean) as any;
    if (!row || Number(row.is_active) !== 1) return null;
    if (!verifyPassword(password, row.password_hash)) return null;

    // Opportunistically clean expired sessions
    db.prepare("DELETE FROM user_sessions WHERE expires_at <= datetime('now')").run();

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(sessionToken);
    const expiresDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const expiresAt = expiresDate.toISOString();

    db.prepare('INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      tokenHash,
      Number(row.id),
      expiresAt
    );
    db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(Number(row.id));

    this.invalidateUserCache(Number(row.id));
    const user = this.getUserById(Number(row.id))!;
    this.sessionCache.set(tokenHash, { userId: user.id, expiresAtMs: expiresDate.getTime() });
    return { user, sessionToken, expiresAt };
  }

  public getSessionUser(rawToken?: string | null): UserAccount | null {
    if (!rawToken) return null;
    const tokenHash = hashSessionToken(rawToken);
    const cached = this.sessionCache.get(tokenHash);
    if (cached) {
      if (Date.now() > cached.expiresAtMs) {
        this.sessionCache.delete(tokenHash);
        this.getDb().prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
        return null;
      }
      const u = this.getUserById(cached.userId);
      if (u && u.isActive) return u;
      return null;
    }

    const row = this.getDb()
      .prepare('SELECT user_id, expires_at FROM user_sessions WHERE token_hash = ?')
      .get(tokenHash) as { user_id: number; expires_at: string } | undefined;
    if (!row) return null;

    const expMs = new Date(row.expires_at).getTime();
    if (!Number.isFinite(expMs) || Date.now() > expMs) {
      this.getDb().prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }

    const user = this.getUserById(Number(row.user_id));
    if (!user || !user.isActive) return null;

    this.sessionCache.set(tokenHash, { userId: user.id, expiresAtMs: expMs });
    return user;
  }

  public revokeSession(rawToken?: string | null): void {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    this.sessionCache.delete(tokenHash);
    this.getDb().prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
  }
}

export const localStore = new LocalStore();
