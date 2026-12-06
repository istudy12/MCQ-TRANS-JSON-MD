import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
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
import {
  computeCacheKey,
  computeQuestionHash,
  DEFAULT_ROLE_PERMISSIONS,
  normalizeEnglishKey,
  normalizeGujaratiKey,
  normalizePermissions,
  normalizeText,
} from './localStore';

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

function toIsoString(val: any): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export class MySqlStore {
  private pool: mysql.Pool | null = null;
  private initialized = false;
  private enIndex = new Map<string, GlossaryTerm[]>();
  private guIndex = new Map<string, GlossaryTerm[]>();
  private allGlossary: GlossaryTerm[] = [];
  private settingsCache = new Map<string, string>();
  private sessionCache = new Map<string, { userId: number; expiresAtMs: number }>();
  private userCache = new Map<number, UserAccount>();
  private dbLabel = '';

  private getPool(): mysql.Pool {
    if (!this.pool) {
      const host = (process.env.DB_HOST || process.env.MYSQL_HOST || 'localhost').trim();
      const port = Number(process.env.DB_PORT || process.env.MYSQL_PORT || 3306);
      const user = (process.env.DB_USER || process.env.MYSQL_USER || 'root').trim();
      const password = process.env.DB_PASSWORD ?? process.env.DB_PASS ?? process.env.MYSQL_PASSWORD ?? '';
      const database = (process.env.DB_NAME || process.env.MYSQL_DATABASE || '').trim();
      this.dbLabel = `mysql://${host}:${port}/${database}`;
      this.pool = mysql.createPool({
        host,
        port,
        user,
        password,
        database,
        charset: 'utf8mb4',
        waitForConnections: true,
        connectionLimit: 10,
        namedPlaceholders: false,
      });
    }
    return this.pool;
  }

  public async init(): Promise<string> {
    if (this.initialized) return this.dbLabel;
    const pool = this.getPool();
    await this.createSchema(pool);
    await this.loadSettingsCache(pool);
    await this.seedNcertMasterGlossary();
    await this.seedStarterCurriculum();
    await this.recoverInterruptedBatches();
    await this.syncApiKeyWithProcessEnv();
    await this.refreshGlossaryCache();
    this.initialized = true;
    return this.dbLabel;
  }

  private async createSchema(pool: mysql.Pool): Promise<void> {
    const ddlStatements = [
      `CREATE TABLE IF NOT EXISTS app_settings (
        setting_key VARCHAR(191) NOT NULL,
        setting_value LONGTEXT NOT NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (setting_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS glossary_terms (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        english_term VARCHAR(512) NOT NULL,
        gujarati_term VARCHAR(512) NOT NULL,
        english_norm VARCHAR(255) NOT NULL,
        gujarati_norm VARCHAR(255) NOT NULL,
        subject VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
        ncert_class VARCHAR(32) NOT NULL DEFAULT '',
        chapter VARCHAR(255) NOT NULL DEFAULT '',
        verified TINYINT(1) NOT NULL DEFAULT 1,
        hit_count INT NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_glossary (english_norm, gujarati_norm, subject),
        KEY idx_glossary_en (english_norm),
        KEY idx_glossary_gu (gujarati_norm)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS translation_memory (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        cache_key CHAR(64) NOT NULL,
        direction VARCHAR(32) NOT NULL,
        subject VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
        source_text LONGTEXT NOT NULL,
        translated_text LONGTEXT NOT NULL,
        provider VARCHAR(64) NOT NULL DEFAULT 'gemini-api',
        model VARCHAR(128) NOT NULL DEFAULT '',
        hit_count INT NOT NULL DEFAULT 1,
        edited_by_sme TINYINT(1) NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_memory_key (cache_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS courses (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        name VARCHAR(255) NOT NULL,
        tag VARCHAR(64) NOT NULL DEFAULT 'NCERT',
        description TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_course_name (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS subjects (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        course_id INT UNSIGNED NOT NULL,
        name VARCHAR(128) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_course_subject (course_id, name),
        CONSTRAINT fk_subjects_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS chapters (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        subject_id INT UNSIGNED NOT NULL,
        name VARCHAR(255) NOT NULL,
        chapter_number VARCHAR(64) NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_subject_chapter (subject_id, name),
        CONSTRAINT fk_chapters_subject FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS mcq_solutions (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        question_hash CHAR(64) NOT NULL,
        course_id INT UNSIGNED DEFAULT NULL,
        subject_id INT UNSIGNED DEFAULT NULL,
        chapter_id INT UNSIGNED DEFAULT NULL,
        course_name VARCHAR(255) NOT NULL DEFAULT '',
        subject VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
        chapter VARCHAR(255) NOT NULL DEFAULT '',
        practice VARCHAR(255) NOT NULL DEFAULT '',
        subtopic VARCHAR(255) NOT NULL DEFAULT '',
        difficulty VARCHAR(32) NOT NULL DEFAULT 'Medium',
        category VARCHAR(64) NOT NULL DEFAULT 'Numerical',
        answer VARCHAR(16) NOT NULL DEFAULT '1',
        medium VARCHAR(32) NOT NULL DEFAULT 'English',
        en_json LONGTEXT,
        gu_json LONGTEXT,
        hit_count INT NOT NULL DEFAULT 1,
        edited_by_sme TINYINT(1) NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_question_hash (question_hash)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS mcq_batches (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        file_name VARCHAR(255) NOT NULL,
        chapter_name VARCHAR(255) NOT NULL,
        course_id INT UNSIGNED DEFAULT NULL,
        subject_id INT UNSIGNED DEFAULT NULL,
        chapter_id INT UNSIGNED DEFAULT NULL,
        course_name VARCHAR(255) NOT NULL DEFAULT '',
        mode VARCHAR(32) NOT NULL DEFAULT 'solve',
        direction VARCHAR(32) NOT NULL DEFAULT 'en-to-gu',
        subject VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
        total_questions INT NOT NULL DEFAULT 0,
        cache_hits INT NOT NULL DEFAULT 0,
        status VARCHAR(32) NOT NULL DEFAULT 'completed',
        processed_count INT NOT NULL DEFAULT 0,
        total_count INT NOT NULL DEFAULT 0,
        gemini_hits INT NOT NULL DEFAULT 0,
        ollama_hits INT NOT NULL DEFAULT 0,
        active_engines VARCHAR(255) NOT NULL DEFAULT '',
        error_msg TEXT NOT NULL,
        created_by_user_id INT UNSIGNED DEFAULT NULL,
        created_by_name VARCHAR(128) NOT NULL DEFAULT '',
        source_content LONGTEXT NOT NULL,
        payload_json LONGTEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_batches_chapter (chapter_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS users (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        username VARCHAR(128) NOT NULL,
        display_name VARCHAR(255) NOT NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'translator',
        permissions_json TEXT NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        last_login_at DATETIME DEFAULT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_username (username)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
      `CREATE TABLE IF NOT EXISTS user_sessions (
        token_hash CHAR(64) NOT NULL,
        user_id INT UNSIGNED NOT NULL,
        expires_at DATETIME NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (token_hash),
        KEY idx_sessions_user (user_id),
        KEY idx_sessions_exp (expires_at),
        CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    ];
    for (const stmt of ddlStatements) {
      await pool.query(stmt);
    }
  }

  private async loadSettingsCache(pool: mysql.Pool): Promise<void> {
    const [rows] = (await pool.query('SELECT setting_key, setting_value FROM app_settings')) as any;
    this.settingsCache.clear();
    for (const r of rows) {
      this.settingsCache.set(String(r.setting_key), String(r.setting_value));
    }
  }

  public async seedNcertMasterGlossary(): Promise<void> {
    const pool = this.getPool();
    for (const item of NCERT_MASTER_GLOSSARY) {
      await pool.execute(
        `INSERT IGNORE INTO glossary_terms
         (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          item.english,
          item.gujarati,
          normalizeEnglishKey(item.english).slice(0, 250),
          normalizeGujaratiKey(item.gujarati).slice(0, 250),
          item.subject,
          item.ncertClass || '11-12',
          item.chapter || '',
        ]
      );
    }
  }

  private async seedStarterCurriculum(): Promise<void> {
    const pool = this.getPool();
    const [rows] = (await pool.query('SELECT COUNT(*) AS cnt FROM courses')) as any;
    if (Number(rows?.[0]?.cnt || 0) > 0) return;

    const c1 = await this.createCourse('Class 11 NCERT', 'Standard 11 Science & Maths NCERT (EN ⇄ GU)', 'CLASS 11 NCERT');
    const c2 = await this.createCourse('Class 12 NCERT', 'Standard 12 Science & Maths NCERT (EN ⇄ GU)', 'CLASS 12 NCERT');
    await this.createCourse('NEET / JEE Rank Booster (PCM/B)', 'High-yield NCERT & Entrance Question Banks', 'NEET & JEE');

    const p11 = await this.createSubject(c1.id, 'PHYSICS');
    await this.createSubject(c1.id, 'CHEMISTRY');
    await this.createSubject(c1.id, 'BIOLOGY');
    await this.createSubject(c1.id, 'MATHEMATICS');

    await this.createChapter(p11.id, 'Units and Measurements (એકમ અને માપન)', 'Ch 01', 'SI units, dimensional analysis, and significant figures.');
    await this.createChapter(p11.id, 'Motion in a Straight Line (સુરેખ પથ પર ગતિ)', 'Ch 02', 'Position, velocity, acceleration, and kinematic equations.');
    await this.createChapter(p11.id, 'Motion in a Plane (સમતલમાં ગતિ)', 'Ch 03', 'Scalars, vectors, projectile motion, and circular motion.');
    await this.createChapter(p11.id, 'Laws of Motion (ગતિના નિયમો)', 'Ch 04', "Newton's laws, momentum conservation, and friction.");

    const p12 = await this.createSubject(c2.id, 'PHYSICS');
    await this.createSubject(c2.id, 'CHEMISTRY');
    await this.createSubject(c2.id, 'BIOLOGY');
    await this.createChapter(p12.id, 'Electric Charges and Fields', 'Ch 01', "Coulomb's law, electric field lines, and Gauss's law.");
  }

  private async recoverInterruptedBatches(): Promise<void> {
    await this.getPool().execute(
      "UPDATE mcq_batches SET status = 'interrupted' WHERE status IN ('running', 'queued')"
    );
  }

  public async refreshGlossaryCache(): Promise<void> {
    const [rows] = (await this.getPool().query(
      'SELECT * FROM glossary_terms ORDER BY CHAR_LENGTH(english_term) DESC, hit_count DESC'
    )) as any;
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
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  });

  public lookupExactGlossary(
    text: string,
    direction: TranslationDirection,
    subject = 'GENERAL'
  ): GlossaryTerm | null {
    const norm = direction === 'en-to-gu' ? normalizeEnglishKey(text) : normalizeGujaratiKey(text);
    const list = (direction === 'en-to-gu' ? this.enIndex : this.guIndex).get(norm);
    if (!list || list.length === 0) return null;
    const subjUpper = subject.toUpperCase();
    const chosen = list.find((t) => t.subject === subjUpper) || list[0];
    this.getPool()
      .execute('UPDATE glossary_terms SET hit_count = hit_count + 1 WHERE id = ?', [chosen.id])
      .catch(() => null);
    chosen.hit_count += 1;
    return chosen;
  }

  public findMatchingGlossaryTerms(
    text: string,
    direction: TranslationDirection,
    subject = 'GENERAL',
    limit = 30
  ): GlossaryTerm[] {
    const haystack = direction === 'en-to-gu' ? text.toLowerCase() : text;
    const subjUpper = subject.toUpperCase();
    const matched: GlossaryTerm[] = [];
    for (const term of this.allGlossary) {
      if (term.subject !== subjUpper && term.subject !== 'GENERAL') continue;
      const needle = direction === 'en-to-gu' ? normalizeEnglishKey(term.english_term) : normalizeGujaratiKey(term.gujarati_term);
      if (needle.length < 2) continue;
      if (haystack.includes(needle)) {
        matched.push(term);
        if (matched.length >= limit) break;
      }
    }
    return matched;
  }

  public async listGlossary(params?: {
    search?: string;
    subject?: string;
    verifiedOnly?: boolean;
    limit?: number;
  }): Promise<GlossaryTerm[]> {
    const clauses: string[] = [];
    const values: any[] = [];
    if (params?.search?.trim()) {
      const q = `%${params.search.trim()}%`;
      clauses.push('(english_term LIKE ? OR gujarati_term LIKE ? OR chapter LIKE ?)');
      values.push(q, q, q);
    }
    if (params?.subject && params.subject !== 'ALL') {
      clauses.push('UPPER(subject) = ?');
      values.push(params.subject.toUpperCase());
    }
    if (params?.verifiedOnly) clauses.push('verified = 1');
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params?.limit || 300, 1), 5000);
    const [rows] = (await this.getPool().query(
      `SELECT * FROM glossary_terms ${where} ORDER BY verified DESC, hit_count DESC, id DESC LIMIT ?`,
      [...values, limit]
    )) as any;
    return rows.map(this.mapGlossaryRow);
  }

  public async upsertGlossaryTerm(input: {
    id?: number;
    english_term: string;
    gujarati_term: string;
    subject?: string;
    ncert_class?: string;
    chapter?: string;
    verified?: boolean;
  }): Promise<GlossaryTerm> {
    const pool = this.getPool();
    const en = normalizeText(input.english_term);
    const gu = normalizeText(input.gujarati_term);
    const subject = (input.subject || 'GENERAL').toUpperCase();
    const verified = input.verified === false ? 0 : 1;

    if (input.id) {
      await pool.execute(
        `UPDATE glossary_terms SET english_term=?, gujarati_term=?, english_norm=?, gujarati_norm=?, subject=?, ncert_class=?, chapter=?, verified=? WHERE id=?`,
        [en, gu, normalizeEnglishKey(en).slice(0, 250), normalizeGujaratiKey(gu).slice(0, 250), subject, input.ncert_class || '', input.chapter || '', verified, input.id]
      );
      await this.refreshGlossaryCache();
      const [rows] = (await pool.query('SELECT * FROM glossary_terms WHERE id = ?', [input.id])) as any;
      return this.mapGlossaryRow(rows[0]);
    }

    await pool.execute(
      `INSERT INTO glossary_terms (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE english_term=VALUES(english_term), gujarati_term=VALUES(gujarati_term), ncert_class=VALUES(ncert_class), chapter=VALUES(chapter), verified=VALUES(verified)`,
      [en, gu, normalizeEnglishKey(en).slice(0, 250), normalizeGujaratiKey(gu).slice(0, 250), subject, input.ncert_class || '11-12', input.chapter || '', verified]
    );
    await this.refreshGlossaryCache();
    const [rows] = (await pool.query(
      'SELECT * FROM glossary_terms WHERE english_norm=? AND gujarati_norm=? AND subject=?',
      [normalizeEnglishKey(en).slice(0, 250), normalizeGujaratiKey(gu).slice(0, 250), subject]
    )) as any;
    return this.mapGlossaryRow(rows[0]);
  }

  public async deleteGlossaryTerm(id: number): Promise<boolean> {
    const [res] = (await this.getPool().execute('DELETE FROM glossary_terms WHERE id = ?', [id])) as any;
    await this.refreshGlossaryCache();
    return Number(res.affectedRows) > 0;
  }

  public async bulkImportGlossary(
    entries: Array<{ english_term: string; gujarati_term: string; subject?: string; ncert_class?: string; chapter?: string; verified?: boolean }>
  ): Promise<number> {
    const pool = this.getPool();
    let count = 0;
    for (const entry of entries) {
      const en = normalizeText(entry.english_term || '');
      const gu = normalizeText(entry.gujarati_term || '');
      if (!en || !gu) continue;
      await pool.execute(
        `INSERT INTO glossary_terms (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE verified=VALUES(verified)`,
        [en, gu, normalizeEnglishKey(en).slice(0, 250), normalizeGujaratiKey(gu).slice(0, 250), (entry.subject || 'GENERAL').toUpperCase(), entry.ncert_class || '11-12', entry.chapter || '', entry.verified === false ? 0 : 1]
      );
      count++;
    }
    await this.refreshGlossaryCache();
    return count;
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
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  });

  public async lookupTranslationMemory(
    sourceText: string,
    direction: TranslationDirection,
    subject = 'GENERAL'
  ): Promise<TranslationMemoryItem | null> {
    const pool = this.getPool();
    const exactKey = computeCacheKey(sourceText, direction, subject.toUpperCase());
    let [rows] = (await pool.query('SELECT * FROM translation_memory WHERE cache_key = ?', [exactKey])) as any;
    if (!rows.length && subject.toUpperCase() !== 'GENERAL') {
      const genKey = computeCacheKey(sourceText, direction, 'GENERAL');
      [rows] = (await pool.query('SELECT * FROM translation_memory WHERE cache_key = ?', [genKey])) as any;
    }
    if (!rows.length) return null;
    await pool.execute('UPDATE translation_memory SET hit_count = hit_count + 1 WHERE id = ?', [rows[0].id]);
    return this.mapMemoryRow({ ...rows[0], hit_count: Number(rows[0].hit_count || 0) + 1 });
  }

  public async saveTranslationMemory(input: {
    source_text: string;
    translated_text: string;
    direction: TranslationDirection;
    subject: string;
    provider: 'local-glossary' | 'local-memory' | 'gemini-api' | 'ollama';
    model?: string;
    edited_by_sme?: boolean;
  }): Promise<TranslationMemoryItem> {
    const pool = this.getPool();
    const subject = (input.subject || 'GENERAL').toUpperCase();
    const cacheKey = computeCacheKey(input.source_text, input.direction, subject);
    await pool.execute(
      `INSERT INTO translation_memory (cache_key, direction, subject, source_text, translated_text, provider, model, edited_by_sme)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE translated_text=VALUES(translated_text), provider=VALUES(provider), model=VALUES(model), edited_by_sme=VALUES(edited_by_sme)`,
      [cacheKey, input.direction, subject, input.source_text, input.translated_text, input.provider, input.model || '', input.edited_by_sme ? 1 : 0]
    );
    const [rows] = (await pool.query('SELECT * FROM translation_memory WHERE cache_key = ?', [cacheKey])) as any;
    return this.mapMemoryRow(rows[0]);
  }

  public async updateTranslationMemory(id: number, translatedText: string): Promise<TranslationMemoryItem | null> {
    const pool = this.getPool();
    const [res] = (await pool.execute(
      'UPDATE translation_memory SET translated_text = ?, edited_by_sme = 1 WHERE id = ?',
      [translatedText, id]
    )) as any;
    if (Number(res.affectedRows) === 0) return null;
    const [rows] = (await pool.query('SELECT * FROM translation_memory WHERE id = ?', [id])) as any;
    return this.mapMemoryRow(rows[0]);
  }

  public async listTranslationMemory(params?: { search?: string; direction?: string; subject?: string; limit?: number }): Promise<TranslationMemoryItem[]> {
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
    const [rows] = (await this.getPool().query(
      `SELECT * FROM translation_memory ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [...values, limit]
    )) as any;
    return rows.map(this.mapMemoryRow);
  }

  public async deleteTranslationMemory(id: number): Promise<boolean> {
    const [res] = (await this.getPool().execute('DELETE FROM translation_memory WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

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
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at),
  });

  public async saveMcqSolution(input: {
    questionHash: string;
    enQuestion?: QuestionData | null;
    guQuestion?: QuestionData | null;
    primaryQuestion: QuestionData;
    editedBySme?: boolean;
    courseId?: number | null;
    subjectId?: number | null;
    chapterId?: number | null;
    courseName?: string;
  }): Promise<McqSolutionRecord> {
    const pool = this.getPool();
    const q = input.primaryQuestion;
    const enJson = input.enQuestion ? JSON.stringify(input.enQuestion) : null;
    const guJson = input.guQuestion ? JSON.stringify(input.guQuestion) : null;
    const hash = input.questionHash || computeQuestionHash(q);
    await pool.execute(
      `INSERT INTO mcq_solutions
       (question_hash, course_id, subject_id, chapter_id, course_name, subject, chapter, practice, subtopic, difficulty, category, answer, medium, en_json, gu_json, edited_by_sme)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         course_id = COALESCE(VALUES(course_id), course_id),
         subject_id = COALESCE(VALUES(subject_id), subject_id),
         chapter_id = COALESCE(VALUES(chapter_id), chapter_id),
         course_name = COALESCE(NULLIF(VALUES(course_name), ''), course_name),
         subject = VALUES(subject), chapter = VALUES(chapter), practice = VALUES(practice),
         subtopic = VALUES(subtopic), difficulty = VALUES(difficulty), category = VALUES(category),
         answer = VALUES(answer),
         medium = CASE WHEN VALUES(en_json) IS NOT NULL AND VALUES(gu_json) IS NOT NULL THEN 'Bilingual' ELSE VALUES(medium) END,
         en_json = COALESCE(VALUES(en_json), en_json),
         gu_json = COALESCE(VALUES(gu_json), gu_json),
         edited_by_sme = GREATEST(edited_by_sme, VALUES(edited_by_sme))`,
      [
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
        input.editedBySme ? 1 : 0,
      ]
    );
    const [rows] = (await pool.query('SELECT * FROM mcq_solutions WHERE question_hash = ?', [hash])) as any;
    return this.mapMcqRow(rows[0]);
  }

  public async listMcqSolutions(params?: { search?: string; subject?: string; medium?: string; courseId?: number; limit?: number }): Promise<McqSolutionRecord[]> {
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
      if (params.medium === 'English') clauses.push('en_json IS NOT NULL');
      else if (params.medium === 'ગુજરાતી') clauses.push('gu_json IS NOT NULL');
      else {
        clauses.push('medium = ?');
        values.push(params.medium);
      }
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(params?.limit || 100, 1), 500);
    const [rows] = (await this.getPool().query(
      `SELECT * FROM mcq_solutions ${where} ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [...values, limit]
    )) as any;
    return rows.map(this.mapMcqRow);
  }

  public async updateMcqSolution(id: number, lang: 'en' | 'gu', updatedQuestion: QuestionData): Promise<McqSolutionRecord | null> {
    const pool = this.getPool();
    const [rows] = (await pool.query('SELECT * FROM mcq_solutions WHERE id = ?', [id])) as any;
    if (!rows.length) return null;
    const col = lang === 'en' ? 'en_json' : 'gu_json';
    await pool.execute(
      `UPDATE mcq_solutions SET ${col} = ?, answer = ?, chapter = ?, difficulty = ?, edited_by_sme = 1 WHERE id = ?`,
      [JSON.stringify(updatedQuestion), String(updatedQuestion.Answer || updatedQuestion.answerKey || rows[0].answer), updatedQuestion.chapter || rows[0].chapter, String(updatedQuestion.difficulty || rows[0].difficulty), id]
    );
    const [after] = (await pool.query('SELECT * FROM mcq_solutions WHERE id = ?', [id])) as any;
    return this.mapMcqRow(after[0]);
  }

  public async deleteMcqSolution(id: number): Promise<boolean> {
    const [res] = (await this.getPool().execute('DELETE FROM mcq_solutions WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async createCourse(name: string, description = '', tag = 'NCERT') {
    const pool = this.getPool();
    const clean = normalizeText(name);
    await pool.execute('INSERT IGNORE INTO courses (name, description, tag) VALUES (?, ?, ?)', [clean, description.trim(), (tag || 'NCERT').trim().toUpperCase()]);
    const [rows] = (await pool.query('SELECT * FROM courses WHERE LOWER(name) = LOWER(?)', [clean])) as any;
    return rows[0];
  }

  public async deleteCourse(id: number): Promise<boolean> {
    const pool = this.getPool();
    await pool.execute('UPDATE mcq_batches SET course_id=NULL, subject_id=NULL, chapter_id=NULL WHERE course_id=?', [id]);
    const [res] = (await pool.execute('DELETE FROM courses WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async createSubject(courseId: number, name: string) {
    const pool = this.getPool();
    const clean = normalizeText(name).toUpperCase();
    await pool.execute('INSERT IGNORE INTO subjects (course_id, name) VALUES (?, ?)', [courseId, clean]);
    const [rows] = (await pool.query('SELECT * FROM subjects WHERE course_id = ? AND UPPER(name) = UPPER(?)', [courseId, clean])) as any;
    return rows[0];
  }

  public async deleteSubject(id: number): Promise<boolean> {
    const pool = this.getPool();
    await pool.execute('UPDATE mcq_batches SET subject_id=NULL, chapter_id=NULL WHERE subject_id=?', [id]);
    const [res] = (await pool.execute('DELETE FROM subjects WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async createChapter(subjectId: number, name: string, chapterNumber = '', description = '') {
    const pool = this.getPool();
    const clean = normalizeText(name);
    await pool.execute(
      'INSERT IGNORE INTO chapters (subject_id, name, chapter_number, description) VALUES (?, ?, ?, ?)',
      [subjectId, clean, chapterNumber.trim(), description.trim()]
    );
    const [rows] = (await pool.query('SELECT * FROM chapters WHERE subject_id = ? AND LOWER(name) = LOWER(?)', [subjectId, clean])) as any;
    return rows[0];
  }

  public async deleteChapter(id: number): Promise<boolean> {
    const pool = this.getPool();
    await pool.execute('UPDATE mcq_batches SET chapter_id=NULL WHERE chapter_id=?', [id]);
    const [res] = (await pool.execute('DELETE FROM chapters WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async getLibraryTree(): Promise<CourseNode[]> {
    const pool = this.getPool();
    const [courses] = (await pool.query('SELECT * FROM courses ORDER BY id ASC')) as any;
    const [subjects] = (await pool.query('SELECT * FROM subjects ORDER BY id ASC')) as any;
    const [chapters] = (await pool.query('SELECT * FROM chapters ORDER BY id ASC')) as any;
    const batches = await this.listMcqBatches(300);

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
      const node: ChapterNode = {
        id: Number(ch.id),
        subject_id: Number(ch.subject_id),
        name: ch.name,
        chapter_number: ch.chapter_number || '',
        description: ch.description || '',
        created_at: toIsoString(ch.created_at),
        batches: chBatches,
        totalQuestions: chBatches.reduce((acc, item) => acc + item.total_questions, 0),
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
        created_at: toIsoString(s.created_at),
        chapters: chaptersBySubject.get(Number(s.id)) || [],
      };
      const list = subjectsByCourse.get(node.course_id) || [];
      list.push(node);
      subjectsByCourse.set(node.course_id, list);
    }

    return courses.map((c: any) => ({
      id: Number(c.id),
      name: c.name,
      tag: c.tag || 'NCERT',
      description: c.description || '',
      created_at: toIsoString(c.created_at),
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
      created_at: toIsoString(row.created_at),
      updated_at: toIsoString(row.updated_at || row.created_at),
    };
  };

  public async saveMcqBatch(input: {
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
  }): Promise<McqBatchRecord> {
    const pool = this.getPool();
    const sourceContent = input.source_content || input.payload.sourceContent || '';
    const status = input.status || 'completed';
    const processedCount = input.processed_count ?? input.total_questions;
    const totalCount = input.total_count ?? input.total_questions;
    const [res] = (await pool.execute(
      `INSERT INTO mcq_batches
       (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, ollama_hits, active_engines, error_msg, created_by_user_id, created_by_name, source_content, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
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
        JSON.stringify(input.payload),
      ]
    )) as any;
    const [rows] = (await pool.query('SELECT * FROM mcq_batches WHERE id = ?', [res.insertId])) as any;
    return this.mapBatchRow(rows[0]);
  }

  public async getMcqBatchById(id: number): Promise<McqBatchRecord | null> {
    const [rows] = (await this.getPool().query('SELECT * FROM mcq_batches WHERE id = ?', [id])) as any;
    return rows.length ? this.mapBatchRow(rows[0]) : null;
  }

  public async updateMcqBatchCheckpoint(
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
  ): Promise<McqBatchRecord | null> {
    const pool = this.getPool();
    const sets: string[] = [];
    const values: any[] = [];
    if (patch.status !== undefined) { sets.push('status = ?'); values.push(patch.status); }
    if (patch.processed_count !== undefined) { sets.push('processed_count = ?'); values.push(patch.processed_count); }
    if (patch.total_count !== undefined) { sets.push('total_count = ?'); values.push(patch.total_count); }
    if (patch.total_questions !== undefined) { sets.push('total_questions = ?'); values.push(patch.total_questions); }
    if (patch.cache_hits !== undefined) { sets.push('cache_hits = ?'); values.push(patch.cache_hits); }
    if (patch.gemini_hits !== undefined) { sets.push('gemini_hits = ?'); values.push(patch.gemini_hits); }
    if (patch.ollama_hits !== undefined) { sets.push('ollama_hits = ?'); values.push(patch.ollama_hits); }
    if (patch.active_engines !== undefined) { sets.push('active_engines = ?'); values.push(patch.active_engines); }
    if (patch.error_msg !== undefined) { sets.push('error_msg = ?'); values.push(patch.error_msg); }
    if (patch.payload !== undefined) { sets.push('payload_json = ?'); values.push(JSON.stringify(patch.payload)); }
    if (sets.length === 0) return this.getMcqBatchById(id);
    values.push(id);
    await pool.execute(`UPDATE mcq_batches SET ${sets.join(', ')} WHERE id = ?`, values);
    return this.getMcqBatchById(id);
  }

  public async autoLearnFromEditedPairs(payload: ProcessedChapter, subject = 'GENERAL'): Promise<number> {
    if (!Array.isArray(payload.bilingualPairs) || payload.bilingualPairs.length === 0) return 0;
    let learned = 0;
    const isEnText = (s: string) => /[A-Za-z]/.test(s) && !/[\u0A80-\u0AFF]/.test(s);
    const isGuText = (s: string) => /[\u0A80-\u0AFF]/.test(s);
    for (const pair of payload.bilingualPairs) {
      const en = pair.en;
      const gu = pair.gu;
      if (!en || !gu) continue;
      for (const [eVal, gVal] of [
        [en.subtopic, gu.subtopic],
        [en.practice, gu.practice],
        [en.chapter, gu.chapter],
        [en.option1, gu.option1],
        [en.option2, gu.option2],
        [en.option3, gu.option3],
        [en.option4, gu.option4],
      ]) {
        const cleanE = String(eVal || '').trim();
        const cleanG = String(gVal || '').trim();
        if (
          cleanE.length >= 2 && cleanE.length <= 60 &&
          cleanG.length >= 2 && cleanG.length <= 80 &&
          !cleanE.includes('__MATH_') && !cleanG.includes('__MATH_') &&
          !cleanE.includes('$') && !cleanG.includes('$') &&
          isEnText(cleanE) && isGuText(cleanG)
        ) {
          await this.upsertGlossaryTerm({
            english_term: cleanE,
            gujarati_term: cleanG,
            subject: (en.subjectname || subject || 'GENERAL').toUpperCase(),
            chapter: en.chapter || '',
            verified: true,
          });
          learned++;
        }
      }
    }
    return learned;
  }

  public async updateMcqBatchPayload(id: number, payload: ProcessedChapter): Promise<McqBatchRecord | null> {
    const pool = this.getPool();
    const existing = await this.getMcqBatchById(id);
    if (!existing) return null;
    await pool.execute(
      'UPDATE mcq_batches SET payload_json = ?, total_questions = ? WHERE id = ?',
      [JSON.stringify(payload), payload.questions?.length || existing.total_questions, id]
    );
    if (Array.isArray(payload.bilingualPairs) && payload.bilingualPairs.length > 0) {
      for (const pair of payload.bilingualPairs) {
        await this.saveMcqSolution({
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
    }
    return this.getMcqBatchById(id);
  }

  public async listMcqBatches(limit = 50, courseId?: number): Promise<McqBatchRecord[]> {
    const where = courseId ? 'WHERE course_id = ?' : '';
    const args = courseId ? [courseId, limit] : [limit];
    const [rows] = (await this.getPool().query(
      `SELECT * FROM mcq_batches ${where} ORDER BY id DESC LIMIT ?`,
      args
    )) as any;
    return rows.map(this.mapBatchRow);
  }

  public async deleteMcqBatch(id: number): Promise<boolean> {
    const [res] = (await this.getPool().execute('DELETE FROM mcq_batches WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async exportFullDatabaseSnapshot() {
    const pool = this.getPool();
    const safeKeys = [
      'execution_mode', 'ollama_url', 'ollama_translate_model', 'ollama_solve_model',
      'chunk_size', 'parallel_workers', 'default_model', 'available_models',
    ];
    const settings: Record<string, string> = {};
    for (const k of safeKeys) {
      const v = this.getSetting(k);
      if (v !== null) settings[k] = v;
    }
    const [chRows] = (await pool.query('SELECT id FROM chapters')) as any;
    const chIds = new Set(chRows.map((c: any) => Number(c.id)));
    const [bRows] = (await pool.query('SELECT * FROM mcq_batches ORDER BY id ASC')) as any;
    const allBatches = bRows.map(this.mapBatchRow);
    const unlinkedBatches = allBatches.filter((b: McqBatchRecord) => !b.chapter_id || !chIds.has(Number(b.chapter_id)));
    const [mRows] = (await pool.query('SELECT * FROM mcq_solutions ORDER BY id ASC')) as any;
    const [tmRows] = (await pool.query('SELECT * FROM translation_memory ORDER BY id ASC')) as any;
    const [gRows] = (await pool.query('SELECT * FROM glossary_terms ORDER BY id ASC')) as any;
    return {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      stats: await this.getStats(),
      libraryTree: await this.getLibraryTree(),
      unlinkedBatches,
      mcqSolutions: mRows.map(this.mapMcqRow),
      translationMemory: tmRows.map(this.mapMemoryRow),
      glossaryTerms: gRows.map(this.mapGlossaryRow),
      settings,
    };
  }

  public async importFullDatabaseSnapshot(rawSnapshot: any, options?: { mode?: 'merge' | 'replace' }) {
    if (!rawSnapshot || typeof rawSnapshot !== 'object') {
      throw new Error('Invalid backup file: expected a JSON object.');
    }
    const hasRecognized =
      Array.isArray(rawSnapshot.libraryTree) ||
      Array.isArray(rawSnapshot.unlinkedBatches) ||
      Array.isArray(rawSnapshot.mcqSolutions) ||
      Array.isArray(rawSnapshot.translationMemory) ||
      Array.isArray(rawSnapshot.glossaryTerms);
    if (!hasRecognized) {
      throw new Error('Backup JSON is missing recognized sections.');
    }

    const mode: 'merge' | 'replace' = options?.mode === 'replace' ? 'replace' : 'merge';
    const pool = this.getPool();
    const conn = await pool.getConnection();
    let coursesCount = 0, subjectsCount = 0, chaptersCount = 0, batchesCount = 0;
    let mcqSolutionsCount = 0, translationMemoryCount = 0, glossaryTermsCount = 0, settingsRestored = 0;

    try {
      await conn.beginTransaction();
      if (mode === 'replace') {
        await conn.query('DELETE FROM mcq_batches');
        await conn.query('DELETE FROM chapters');
        await conn.query('DELETE FROM subjects');
        await conn.query('DELETE FROM courses');
        await conn.query('DELETE FROM mcq_solutions');
        await conn.query('DELETE FROM translation_memory');
        await conn.query('DELETE FROM glossary_terms');
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    const courseIdMap = new Map<number, number>();
    const subjectIdMap = new Map<number, number>();
    const chapterIdMap = new Map<number, number>();

    const insertBatchRecord = async (b: any, mappedIds: { courseId: number | null; subjectId: number | null; chapterId: number | null; courseName: string }) => {
      const rawPayload = typeof b.payload_json === 'string' ? JSON.parse(b.payload_json) : b.payload_json;
      if (!rawPayload) return;
      const fileName = String(b.file_name || rawPayload.fileName || 'imported.json');
      const batchMode = String(b.mode || rawPayload.mode || 'translate');
      const direction = String(b.direction || rawPayload.direction || 'en-to-gu');
      const totalQ = Number(b.total_questions ?? rawPayload.questions?.length ?? 0);
      if (mode === 'merge') {
        const [dup] = (await pool.query(
          `SELECT id FROM mcq_batches WHERE COALESCE(chapter_id, 0)=COALESCE(?, 0) AND file_name=? AND mode=? AND direction=? AND total_questions=? LIMIT 1`,
          [mappedIds.chapterId, fileName, batchMode, direction, totalQ]
        )) as any;
        if (dup.length) return;
      }
      const saved = await this.saveMcqBatch({
        file_name: fileName,
        chapter_name: String(b.chapter_name || rawPayload.chapterName || 'Chapter'),
        course_id: mappedIds.courseId,
        subject_id: mappedIds.subjectId,
        chapter_id: mappedIds.chapterId,
        course_name: mappedIds.courseName || b.course_name || '',
        mode: batchMode,
        direction,
        subject: String(b.subject || 'GENERAL').toUpperCase(),
        total_questions: totalQ,
        cache_hits: Number(b.cache_hits ?? 0),
        status: b.status || 'completed',
        processed_count: Number(b.processed_count ?? totalQ),
        total_count: Number(b.total_count ?? totalQ),
        gemini_hits: Number(b.gemini_hits ?? 0),
        ollama_hits: Number(b.ollama_hits ?? 0),
        active_engines: String(b.active_engines || ''),
        error_msg: String(b.error_msg || ''),
        source_content: String(b.source_content || rawPayload.sourceContent || ''),
        payload: { ...rawPayload, courseId: mappedIds.courseId ?? undefined, subjectId: mappedIds.subjectId ?? undefined, chapterId: mappedIds.chapterId ?? undefined },
      });
      await pool.execute('UPDATE mcq_batches SET payload_json = ? WHERE id = ?', [JSON.stringify({ ...saved.payload_json, batchId: saved.id }), saved.id]);
      batchesCount++;
    };

    if (Array.isArray(rawSnapshot.libraryTree)) {
      for (const course of rawSnapshot.libraryTree) {
        if (!course?.name) continue;
        const c = await this.createCourse(String(course.name), String(course.description || ''), String(course.tag || 'NCERT'));
        if (course.id) courseIdMap.set(Number(course.id), Number(c.id));
        coursesCount++;
        for (const subj of course.subjects || []) {
          if (!subj?.name) continue;
          const s = await this.createSubject(c.id, String(subj.name));
          if (subj.id) subjectIdMap.set(Number(subj.id), Number(s.id));
          subjectsCount++;
          for (const ch of subj.chapters || []) {
            if (!ch?.name) continue;
            const createdCh = await this.createChapter(s.id, String(ch.name), String(ch.chapter_number || ''), String(ch.description || ''));
            if (ch.id) chapterIdMap.set(Number(ch.id), Number(createdCh.id));
            chaptersCount++;
            for (const batch of ch.batches || []) {
              await insertBatchRecord(batch, { courseId: c.id, subjectId: s.id, chapterId: createdCh.id, courseName: c.name });
            }
          }
        }
      }
    }
    for (const batch of rawSnapshot.unlinkedBatches || []) {
      await insertBatchRecord(batch, {
        courseId: batch.course_id ? (courseIdMap.get(Number(batch.course_id)) ?? null) : null,
        subjectId: batch.subject_id ? (subjectIdMap.get(Number(batch.subject_id)) ?? null) : null,
        chapterId: batch.chapter_id ? (chapterIdMap.get(Number(batch.chapter_id)) ?? null) : null,
        courseName: String(batch.course_name || ''),
      });
    }
    for (const item of rawSnapshot.mcqSolutions || []) {
      const primaryQ = item.gu_json || item.en_json;
      if (!primaryQ) continue;
      await this.saveMcqSolution({
        questionHash: String(item.question_hash || computeQuestionHash(item.en_json || primaryQ)),
        enQuestion: item.en_json || null,
        guQuestion: item.gu_json || null,
        primaryQuestion: primaryQ,
        editedBySme: Boolean(item.edited_by_sme),
        courseId: item.course_id ? (courseIdMap.get(Number(item.course_id)) ?? null) : null,
        subjectId: item.subject_id ? (subjectIdMap.get(Number(item.subject_id)) ?? null) : null,
        chapterId: item.chapter_id ? (chapterIdMap.get(Number(item.chapter_id)) ?? null) : null,
        courseName: String(item.course_name || ''),
      });
      mcqSolutionsCount++;
    }
    for (const m of rawSnapshot.translationMemory || []) {
      if (!m?.source_text || !m?.translated_text) continue;
      await this.saveTranslationMemory({
        source_text: String(m.source_text),
        translated_text: String(m.translated_text),
        direction: m.direction === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu',
        subject: String(m.subject || 'GENERAL').toUpperCase(),
        provider: m.provider || 'local-memory',
        model: String(m.model || ''),
        edited_by_sme: Boolean(m.edited_by_sme),
      });
      translationMemoryCount++;
    }
    if (Array.isArray(rawSnapshot.glossaryTerms)) {
      glossaryTermsCount = await this.bulkImportGlossary(
        rawSnapshot.glossaryTerms.map((g: any) => ({
          english_term: g.english_term || g.english || '',
          gujarati_term: g.gujarati_term || g.gujarati || '',
          subject: g.subject,
          ncert_class: g.ncert_class,
          chapter: g.chapter,
          verified: g.verified !== 0 && g.verified !== false,
        }))
      );
    }
    if (rawSnapshot.settings && typeof rawSnapshot.settings === 'object') {
      const allowed = new Set(['execution_mode', 'ollama_url', 'ollama_translate_model', 'ollama_solve_model', 'chunk_size', 'parallel_workers', 'default_model', 'available_models']);
      for (const [k, v] of Object.entries(rawSnapshot.settings)) {
        if (allowed.has(k) && typeof v === 'string' && v.trim()) {
          await this.setSetting(k, v);
          settingsRestored++;
        }
      }
    }
    if (mode === 'replace' && glossaryTermsCount === 0) await this.seedNcertMasterGlossary();
    await this.refreshGlossaryCache();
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
      stats: await this.getStats(),
    };
  }

  public getSetting(key: string): string | null {
    return this.settingsCache.has(key) ? this.settingsCache.get(key)! : null;
  }

  public async setSetting(key: string, value: string): Promise<void> {
    this.settingsCache.set(key, value);
    await this.getPool().execute(
      `INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, value]
    );
  }

  public async syncApiKeyWithProcessEnv(): Promise<void> {
    const envKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
    const dbKey = (this.getSetting('gemini_api_key') || '').trim();
    if (envKey && envKey !== dbKey) {
      await this.setSetting('gemini_api_key', envKey);
    } else if (dbKey && !envKey) {
      process.env.GEMINI_API_KEY = dbKey;
    }
    const saved = this.getSetting('default_model');
    if (!saved || saved === 'gemini-2.5-flash') {
      await this.setSetting('default_model', 'gemini-3.5-flash-lite');
    }
  }

  public getDefaultModel(): string {
    const saved = this.getSetting('default_model');
    return !saved || saved === 'gemini-2.5-flash' ? 'gemini-3.5-flash-lite' : saved;
  }

  public getAvailableModels(): string[] {
    const raw = this.getSetting('available_models');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {
        // ignore
      }
    }
    return ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.1-pro-preview'];
  }

  public getEngineConfig(): EngineConfig {
    const rawMode = this.getSetting('execution_mode');
    const executionMode: ExecutionMode =
      rawMode === 'hybrid-parallel' || rawMode === 'smart-fallback' || rawMode === 'cloud-only' || rawMode === 'local-only'
        ? rawMode
        : 'smart-fallback';
    return {
      executionMode,
      ollamaUrl: (this.getSetting('ollama_url') || 'http://localhost:11434').trim().replace(/\/+$/, ''),
      ollamaTranslateModel: (this.getSetting('ollama_translate_model') || 'translategemma:4b').trim(),
      ollamaSolveModel: (this.getSetting('ollama_solve_model') || 'gemma4:e4b').trim(),
      chunkSize: Math.min(20, Math.max(1, Number(this.getSetting('chunk_size') || 10))),
      parallelWorkers: Math.min(8, Math.max(1, Number(this.getSetting('parallel_workers') || 3))),
    };
  }

  public async setEngineConfig(patch: Partial<EngineConfig>): Promise<EngineConfig> {
    if (patch.executionMode) await this.setSetting('execution_mode', patch.executionMode);
    if (patch.ollamaUrl !== undefined) await this.setSetting('ollama_url', patch.ollamaUrl.trim().replace(/\/+$/, '') || 'http://localhost:11434');
    if (patch.ollamaTranslateModel) await this.setSetting('ollama_translate_model', patch.ollamaTranslateModel.trim());
    if (patch.ollamaSolveModel) await this.setSetting('ollama_solve_model', patch.ollamaSolveModel.trim());
    if (patch.chunkSize !== undefined) await this.setSetting('chunk_size', String(Math.min(20, Math.max(1, Math.round(Number(patch.chunkSize) || 10)))));
    if (patch.parallelWorkers !== undefined) await this.setSetting('parallel_workers', String(Math.min(8, Math.max(1, Math.round(Number(patch.parallelWorkers) || 3)))));
    return this.getEngineConfig();
  }

  public async getStats(): Promise<StoreStats> {
    const pool = this.getPool();
    const [[g]]: any = await pool.query('SELECT COUNT(*) AS total, SUM(CASE WHEN verified = 1 THEN 1 ELSE 0 END) AS verified, COALESCE(SUM(hit_count), 0) AS hits FROM glossary_terms');
    const [[m]]: any = await pool.query('SELECT COUNT(*) AS total, COALESCE(SUM(hit_count), 0) AS hits FROM translation_memory');
    const [[mcq]]: any = await pool.query('SELECT COUNT(*) AS total, COALESCE(SUM(hit_count), 0) AS hits FROM mcq_solutions');
    const [[batches]]: any = await pool.query('SELECT COUNT(*) AS total FROM mcq_batches');
    const rawKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || this.getSetting('gemini_api_key') || '').trim();
    const maskedApiKey = rawKey.length > 8 ? `${rawKey.slice(0, 4)}••••${rawKey.slice(-4)}` : rawKey ? '••••' : '';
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
      dbPath: this.dbLabel,
    };
  }

  private mapUserRow = (row: any): UserAccount => {
    const role = (['admin', 'sme_editor', 'translator', 'viewer'].includes(row.role) ? row.role : 'viewer') as UserRole;
    let parsedPerms: Partial<RolePermissions> | null = null;
    try { parsedPerms = JSON.parse(row.permissions_json || '{}'); } catch { parsedPerms = null; }
    return {
      id: Number(row.id),
      username: String(row.username),
      displayName: String(row.display_name),
      role,
      permissions: normalizePermissions(role, parsedPerms, this.getRolePresets()),
      isActive: Number(row.is_active) === 1,
      lastLoginAt: row.last_login_at ? toIsoString(row.last_login_at) : null,
      createdAt: toIsoString(row.created_at),
    };
  };

  private invalidateUserCache(userId: number): void {
    this.userCache.delete(userId);
    for (const [k, v] of this.sessionCache.entries()) {
      if (v.userId === userId) this.sessionCache.delete(k);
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
          if (parsed?.[r]) result[r] = normalizePermissions(r, parsed[r]);
        }
      } catch {
        // ignore
      }
    }
    return result;
  }

  public async updateRolePreset(role: UserRole, permissions: Partial<RolePermissions>, applyToExistingUsers = false) {
    const presets = this.getRolePresets();
    const updated = normalizePermissions(role, permissions, presets);
    if (role === 'admin') { updated.canManageUsers = true; updated.canManageSettings = true; }
    presets[role] = updated;
    await this.setSetting('role_presets_json', JSON.stringify(presets));
    if (applyToExistingUsers) {
      const pool = this.getPool();
      await pool.execute('UPDATE users SET permissions_json = ? WHERE role = ?', [JSON.stringify(updated), role]);
      const [affected] = (await pool.query('SELECT id FROM users WHERE role = ?', [role])) as any;
      affected.forEach((u: any) => this.invalidateUserCache(Number(u.id)));
    }
    return presets;
  }

  public async getUsersCount(): Promise<number> {
    const [[row]]: any = await this.getPool().query('SELECT COUNT(*) AS cnt FROM users');
    return Number(row?.cnt || 0);
  }

  public async needsInitialSetup(): Promise<boolean> {
    return (await this.getUsersCount()) === 0;
  }

  public async listUsers(): Promise<UserAccount[]> {
    const [rows] = (await this.getPool().query('SELECT * FROM users ORDER BY id ASC')) as any;
    return rows.map(this.mapUserRow);
  }

  public async getUserById(id: number): Promise<UserAccount | null> {
    const cached = this.userCache.get(id);
    if (cached) return cached;
    const [rows] = (await this.getPool().query('SELECT * FROM users WHERE id = ?', [id])) as any;
    if (!rows.length) return null;
    const user = this.mapUserRow(rows[0]);
    this.userCache.set(user.id, user);
    return user;
  }

  public async createUser(input: { username: string; displayName: string; password: string; role: UserRole; permissions?: Partial<RolePermissions>; isActive?: boolean }): Promise<UserAccount> {
    const cleanUsername = input.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!cleanUsername || cleanUsername.length < 2) throw new Error('Username must be at least 2 alphanumeric characters.');
    if (!input.password || input.password.length < 4) throw new Error('Password must be at least 4 characters long.');
    const role = (['admin', 'sme_editor', 'translator', 'viewer'].includes(input.role) ? input.role : 'translator') as UserRole;
    const pool = this.getPool();
    const [existing] = (await pool.query('SELECT id FROM users WHERE username = ?', [cleanUsername])) as any;
    if (existing.length) throw new Error(`Username "${cleanUsername}" already exists.`);
    const perms = normalizePermissions(role, input.permissions, this.getRolePresets());
    const [res] = (await pool.execute(
      'INSERT INTO users (username, display_name, role, permissions_json, password_hash, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [cleanUsername, (input.displayName || cleanUsername).trim(), role, JSON.stringify(perms), hashPassword(input.password), input.isActive === false ? 0 : 1]
    )) as any;
    return (await this.getUserById(Number(res.insertId)))!;
  }

  public async updateUser(id: number, patch: { displayName?: string; role?: UserRole; permissions?: Partial<RolePermissions>; password?: string; isActive?: boolean }): Promise<UserAccount | null> {
    const pool = this.getPool();
    const [rows] = (await pool.query('SELECT * FROM users WHERE id = ?', [id])) as any;
    if (!rows.length) return null;
    const current = this.mapUserRow(rows[0]);
    const nextRole = patch.role || current.role;
    const nextActive = patch.isActive !== undefined ? patch.isActive : current.isActive;
    if (current.role === 'admin' && (nextRole !== 'admin' || !nextActive)) {
      const [[other]]: any = await pool.query("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?", [id]);
      if (Number(other?.cnt || 0) === 0) throw new Error('Cannot disable or demote the last active Admin account.');
    }
    const presets = this.getRolePresets();
    const nextPerms = patch.permissions
      ? normalizePermissions(nextRole, { ...current.permissions, ...patch.permissions }, presets)
      : patch.role && patch.role !== current.role
        ? { ...presets[nextRole] }
        : current.permissions;
    const sets = ['role = ?', 'permissions_json = ?', 'is_active = ?'];
    const args: any[] = [nextRole, JSON.stringify(nextPerms), nextActive ? 1 : 0];
    if (patch.displayName?.trim()) { sets.push('display_name = ?'); args.push(patch.displayName.trim()); }
    if (patch.password?.trim()) {
      if (patch.password.trim().length < 4) throw new Error('New password must be at least 4 characters long.');
      sets.push('password_hash = ?');
      args.push(hashPassword(patch.password.trim()));
    }
    args.push(id);
    await pool.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, args);
    if (!nextActive) await pool.execute('DELETE FROM user_sessions WHERE user_id = ?', [id]);
    this.invalidateUserCache(id);
    return this.getUserById(id);
  }

  public async deleteUser(id: number): Promise<boolean> {
    const pool = this.getPool();
    const [rows] = (await pool.query('SELECT * FROM users WHERE id = ?', [id])) as any;
    if (!rows.length) return false;
    if (rows[0].role === 'admin') {
      const [[other]]: any = await pool.query("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?", [id]);
      if (Number(other?.cnt || 0) === 0) throw new Error('Cannot delete the last active Admin account.');
    }
    this.invalidateUserCache(id);
    const [res] = (await pool.execute('DELETE FROM users WHERE id = ?', [id])) as any;
    return Number(res.affectedRows) > 0;
  }

  public async authenticateUser(username: string, password: string) {
    const pool = this.getPool();
    const [rows] = (await pool.query('SELECT * FROM users WHERE username = ?', [username.trim().toLowerCase()])) as any;
    if (!rows.length || Number(rows[0].is_active) !== 1 || !verifyPassword(password, rows[0].password_hash)) return null;
    await pool.execute('DELETE FROM user_sessions WHERE expires_at <= NOW()');
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(sessionToken);
    const expiresDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const expiresAtSql = expiresDate.toISOString().slice(0, 19).replace('T', ' ');
    await pool.execute('INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [tokenHash, Number(rows[0].id), expiresAtSql]);
    await pool.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [Number(rows[0].id)]);
    this.invalidateUserCache(Number(rows[0].id));
    const user = (await this.getUserById(Number(rows[0].id)))!;
    this.sessionCache.set(tokenHash, { userId: user.id, expiresAtMs: expiresDate.getTime() });
    return { user, sessionToken, expiresAt: expiresDate.toISOString() };
  }

  public async getSessionUser(rawToken?: string | null): Promise<UserAccount | null> {
    if (!rawToken) return null;
    const tokenHash = hashSessionToken(rawToken);
    const cached = this.sessionCache.get(tokenHash);
    if (cached) {
      if (Date.now() > cached.expiresAtMs) {
        this.sessionCache.delete(tokenHash);
        this.getPool().execute('DELETE FROM user_sessions WHERE token_hash = ?', [tokenHash]).catch(() => null);
        return null;
      }
      const u = await this.getUserById(cached.userId);
      return u && u.isActive ? u : null;
    }
    const [rows] = (await this.getPool().query('SELECT user_id, expires_at FROM user_sessions WHERE token_hash = ?', [tokenHash])) as any;
    if (!rows.length) return null;
    const expMs = new Date(rows[0].expires_at).getTime();
    if (!Number.isFinite(expMs) || Date.now() > expMs) {
      await this.getPool().execute('DELETE FROM user_sessions WHERE token_hash = ?', [tokenHash]);
      return null;
    }
    const user = await this.getUserById(Number(rows[0].user_id));
    if (!user || !user.isActive) return null;
    this.sessionCache.set(tokenHash, { userId: user.id, expiresAtMs: expMs });
    return user;
  }

  public async revokeSession(rawToken?: string | null): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashSessionToken(rawToken);
    this.sessionCache.delete(tokenHash);
    await this.getPool().execute('DELETE FROM user_sessions WHERE token_hash = ?', [tokenHash]);
  }
}

export const mysqlStore = new MySqlStore();
