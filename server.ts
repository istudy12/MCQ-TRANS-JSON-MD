import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { Type } from '@google/genai';
import type { PermissionKey, QuestionData, TranslationDirection, UserAccount, UserRole } from './types';
import {
  computeQuestionHash,
} from './services/localStore';
import { activeStore as localStore } from './services/storeProvider';
import {
  cleanJsonFence,
  DEFAULT_SOLVER_MODEL,
  DEFAULT_TRANSLATION_MODEL,
  detectLanguageScript,
  discoverActiveGeminiModels,
  ensureApiKey,
  generateContentSmart,
  getGeminiClient,
  normalizeQuestionRecord,
  translateGenericJsonValue,
  translateMarkdownDocument,
  translateMcqQuestion,
  translateText,
} from './services/translationEngine';
import {
  activeBatchControllers,
  launchBackgroundBatchJob,
  splitMarkdownIntoMcqSegments,
  testOllamaConnection,
  translateMcqsHybridBatch,
} from './services/hybridAiRouter';

// Load local .env if present (Node 24 built-in)
const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore malformed .env lines
  }
}

// Initialize active database (MySQL via phpMyAdmin when DB_HOST/DB_NAME set, else local SQLite)
await localStore.init();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

const SME_SYSTEM_INSTRUCTION = `You are an elite Subject Matter Expert (SME) and Author for NCERT, NEET, JEE, KCET, and EAPCET entrance exams.
Your task is to analyze questions and output a structured solution bank adhering strictly to the national NEET/JEE standard JSON schema.

SCHEMA SPECIFICATION (MANDATORY FOR EACH QUESTION):
- "question": The exact question stem (excluding the options). Wrap formulas in LaTeX \\( ... \\) or $...$, and use <strong> tags for headers like <strong>Assertion : </strong> or <strong>Reason : </strong> if present.
- "question_images": Array of image URLs (empty array [] if none).
- "option1": Text for option 1 / (A).
- "option1_images": []
- "option2": Text for option 2 / (B).
- "option2_images": []
- "option3": Text for option 3 / (C).
- "option3_images": []
- "option4": Text for option 4 / (D).
- "option4_images": []
- "Answer": Correct option number as string ("1", "2", "3", or "4").
- "Explanation": Complete pedagogical solution with LaTeX formulas and HTML <br> tags between steps.
- "explanation_images": []
- "course": e.g. "NEET, JEE, KCET, EAPCET, PHYSICS (EXCLUSIVE)"
- "subjectname": "PHYSICS", "CHEMISTRY", "BIOLOGY", or "MATHEMATICS" in uppercase.
- "chapter": NCERT Chapter name in uppercase (e.g. "MOTION IN A PLANE").
- "practice": NCERT Topic / Practice Area in uppercase (e.g. "ADDITION & SUBTRACTION OF VECTORS").
- "subtopic": Specific Subtopic in uppercase (e.g. "TRIANGULAR LAW", "PARALLELOGRAM LAW").
- "medium": Language of the question ("English" or "ગુજરાતી" or other language).
- "difficulty": "Easy", "Medium", or "Hard".
- "category": "Numerical", "Assertion and Reason", "Conceptual", or "Theoretical".
- "question_type": "MCQs".
- "marks": "4".

PROACTIVE LATEX RULES:
- Replace '\\myline' or '\\mc' with '$\\underline{\\hspace{3em}}$'.
- Use '$\\AA$' for Ångström symbol.
- STRICTLY ensure all subscripts and superscripts in math mode use curly braces (e.g. $10^{-4}$, $x_{2}$).
- Wrap chemical formulas in '\\ce{...}'.
- Backslashes in JSON output must be properly escaped.`;

// ============================================================================
// Authentication, Session Cookie & Role Permission Guards
// ============================================================================

const SESSION_COOKIE_NAME = 'sme_session';

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === SESSION_COOKIE_NAME) {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
  }
  return null;
}

function setSessionCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 60 * 60}`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function getCurrentUser(req: Request): UserAccount | null {
  return ((req as any).currentUser as UserAccount | null) || null;
}

function requirePermission(perm: PermissionKey) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = getCurrentUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!user.permissions?.[perm]) {
      return res.status(403).json({
        error: `Permission denied: "${user.role}" account lacks "${perm}" access.`,
      });
    }
    return next();
  };
}

app.use('/api', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = extractSessionToken(req);
    const user = await localStore.getSessionUser(token);
    (req as any).currentUser = user;
    (req as any).sessionToken = token;

    // Health & Auth routes are public; all other /api/* routes require authenticated session
    if (req.path === '/health' || req.path.startsWith('/auth')) {
      return next();
    }
    if (!user) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
});

app.get('/api/auth/status', async (req: Request, res: Response) => {
  const user = getCurrentUser(req);
  res.json({
    needsInitialSetup: await localStore.needsInitialSetup(),
    authenticated: Boolean(user),
    user,
    rolePresets: localStore.getRolePresets(),
  });
});

app.post('/api/auth/setup', async (req: Request, res: Response) => {
  try {
    if (!(await localStore.needsInitialSetup())) {
      return res.status(403).json({ error: 'Initial admin account already exists. Please sign in.' });
    }
    const { username = 'admin', displayName = 'Administrator', password = '' } = req.body || {};
    await localStore.createUser({
      username: String(username),
      displayName: String(displayName),
      password: String(password),
      role: 'admin',
    });
    const auth = await localStore.authenticateUser(String(username), String(password));
    if (!auth) {
      return res.status(500).json({ error: 'Account created but auto-login failed.' });
    }
    setSessionCookie(res, auth.sessionToken);
    return res.json({ ok: true, user: auth.user });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Admin setup failed.' });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  const { username = '', password = '' } = req.body || {};
  if (!String(username).trim() || !String(password)) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  const auth = await localStore.authenticateUser(String(username), String(password));
  if (!auth) {
    return res.status(401).json({ error: 'Invalid username/password or account is disabled.' });
  }
  setSessionCookie(res, auth.sessionToken);
  return res.json({ ok: true, user: auth.user });
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  await localStore.revokeSession((req as any).sessionToken);
  clearSessionCookie(res);
  return res.json({ ok: true });
});

// Admin User & Role Marks Management
app.get('/api/users', requirePermission('canManageUsers'), async (_req: Request, res: Response) => {
  res.json({
    users: await localStore.listUsers(),
    rolePresets: localStore.getRolePresets(),
  });
});

app.post('/api/users', requirePermission('canManageUsers'), async (req: Request, res: Response) => {
  try {
    const { username, displayName, password, role = 'translator', permissions, isActive = true } = req.body || {};
    const user = await localStore.createUser({
      username: String(username || ''),
      displayName: String(displayName || ''),
      password: String(password || ''),
      role: role as UserRole,
      permissions,
      isActive: Boolean(isActive),
    });
    return res.json({ user });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to create user.' });
  }
});

app.put('/api/users/:id', requirePermission('canManageUsers'), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid user id.' });
    const updated = await localStore.updateUser(id, req.body || {});
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to update user.' });
  }
});

app.delete('/api/users/:id', requirePermission('canManageUsers'), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const me = getCurrentUser(req);
    if (me && me.id === id) {
      return res.status(400).json({ error: 'You cannot delete your own currently signed-in account.' });
    }
    const deleted = await localStore.deleteUser(id);
    return res.json({ deleted });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to delete user.' });
  }
});

app.put('/api/roles/:role', requirePermission('canManageUsers'), async (req: Request, res: Response) => {
  try {
    const role = req.params.role as UserRole;
    if (!['admin', 'sme_editor', 'translator', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role name.' });
    }
    const { permissions, applyToExistingUsers = false } = req.body || {};
    const rolePresets = await localStore.updateRolePreset(role, permissions || {}, Boolean(applyToExistingUsers));
    return res.json({ rolePresets, users: await localStore.listUsers() });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to update role checkboxes.' });
  }
});

// Health & storage stats
app.get('/api/health', async (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    needsInitialSetup: await localStore.needsInitialSetup(),
    serverTime: new Date().toISOString(),
    stats: await localStore.getStats(),
  });
});

app.get('/api/stats', async (_req: Request, res: Response) => {
  res.json(await localStore.getStats());
});

// Teacher Library Hierarchy: Course -> Subject -> Chapter -> Saved Batches
app.get('/api/library/tree', async (_req: Request, res: Response) => {
  res.json({ courses: await localStore.getLibraryTree() });
});

app.post('/api/library/courses', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  try {
    const { name, description, tag } = req.body || {};
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Course name is required.' });
    }
    const course = await localStore.createCourse(name, description || '', tag || 'NCERT');
    return res.json({ course });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to create course.' });
  }
});

app.delete('/api/library/courses/:id', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  const deleted = await localStore.deleteCourse(Number(req.params.id));
  res.json({ deleted });
});

app.post('/api/library/subjects', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  try {
    const { courseId, name } = req.body || {};
    if (!courseId || !name?.trim()) {
      return res.status(400).json({ error: 'courseId and subject name are required.' });
    }
    const subject = await localStore.createSubject(Number(courseId), name);
    return res.json({ subject });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to create subject.' });
  }
});

app.delete('/api/library/subjects/:id', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  const deleted = await localStore.deleteSubject(Number(req.params.id));
  res.json({ deleted });
});

app.post('/api/library/chapters', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  try {
    const { subjectId, name, chapterNumber, description } = req.body || {};
    if (!subjectId || !name?.trim()) {
      return res.status(400).json({ error: 'subjectId and chapter name are required.' });
    }
    const chapter = await localStore.createChapter(
      Number(subjectId),
      name,
      chapterNumber || '',
      description || ''
    );
    return res.json({ chapter });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to create chapter.' });
  }
});

app.delete('/api/library/chapters/:id', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  const deleted = await localStore.deleteChapter(Number(req.params.id));
  res.json({ deleted });
});

// Save Gemini API key into local .env + SQLite, auto-discover models, and verify live
app.post('/api/settings/api-key', requirePermission('canManageSettings'), async (req: Request, res: Response) => {
  try {
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (!rawKey) {
      return res.status(400).json({ error: 'Please enter a valid GEMINI_API_KEY.' });
    }

    const existingLines = fs.existsSync(envPath)
      ? fs.readFileSync(envPath, 'utf8').split(/\r?\n/)
      : [];
    const filtered = existingLines.filter(
      (line) => !line.startsWith('GEMINI_API_KEY=') && line.trim() !== ''
    );
    filtered.unshift(`GEMINI_API_KEY=${rawKey}`);
    if (!filtered.some((line) => line.startsWith('PORT='))) {
      filtered.push(`PORT=${PORT}`);
    }
    fs.writeFileSync(envPath, filtered.join('\n') + '\n', 'utf8');

    process.env.GEMINI_API_KEY = rawKey;
    await localStore.setSetting('gemini_api_key', rawKey);

    try {
      const { recommendedModel } = await discoverActiveGeminiModels(rawKey);
      const ai = getGeminiClient(rawKey);
      const { response, modelUsed } = await generateContentSmart({
        ai,
        model: recommendedModel,
        contents: 'Reply with exact word: OK',
      });
      await localStore.setSetting('default_model', modelUsed);
      return res.json({
        saved: true,
        verified: true,
        modelUsed,
        reply: (response.text || 'OK').trim(),
        stats: await localStore.getStats(),
      });
    } catch (verifyErr: any) {
      return res.json({
        saved: true,
        verified: false,
        error: verifyErr?.message || 'Saved key, but verification failed.',
        stats: await localStore.getStats(),
      });
    }
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to save API key.' });
  }
});

// Test Gemini API key live and auto-update active model list
app.post('/api/settings/test-api-key', requirePermission('canManageSettings'), async (req: Request, res: Response) => {
  try {
    const candidateKey =
      (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) ||
      process.env.GEMINI_API_KEY ||
      process.env.API_KEY ||
      localStore.getSetting('gemini_api_key') ||
      '';

    if (!candidateKey) {
      return res.status(400).json({
        ok: false,
        error: 'No API key found. Enter your GEMINI_API_KEY first.',
      });
    }

    const { recommendedModel } = await discoverActiveGeminiModels(candidateKey);
    const requestedModel =
      typeof req.body?.model === 'string' &&
      req.body.model.trim() &&
      req.body.model.trim() !== 'gemini-2.5-flash'
        ? req.body.model.trim()
        : recommendedModel;

    const ai = getGeminiClient(candidateKey);
    const { response, modelUsed } = await generateContentSmart({
      ai,
      model: requestedModel,
      contents: 'Reply with exact word: OK',
    });

    await localStore.setSetting('default_model', modelUsed);
    return res.json({
      ok: true,
      modelUsed,
      reply: (response.text || 'OK').trim(),
      stats: await localStore.getStats(),
    });
  } catch (error: any) {
    return res.status(400).json({
      ok: false,
      error: error?.message || 'API key verification failed.',
    });
  }
});

// Auto-refresh active Gemini models from user's API key
app.post('/api/settings/refresh-models', requirePermission('canManageSettings'), async (_req: Request, res: Response) => {
  try {
    ensureApiKey();
    const { models, recommendedModel } = await discoverActiveGeminiModels();
    return res.json({
      ok: true,
      models,
      recommendedModel,
      stats: await localStore.getStats(),
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to refresh models.' });
  }
});

// Save preferred active model in DB
app.post('/api/settings/model', requirePermission('canManageSettings'), async (req: Request, res: Response) => {
  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
  if (!model) {
    return res.status(400).json({ error: 'Model name is required.' });
  }
  await localStore.setSetting('default_model', model);
  return res.json({ saved: true, stats: await localStore.getStats() });
});

app.get('/api/settings/ollama-status', async (req: Request, res: Response) => {
  const customUrl = typeof req.query.url === 'string' ? req.query.url : undefined;
  const status = await testOllamaConnection(customUrl);
  res.json(status);
});

app.post('/api/settings/engine', requirePermission('canManageSettings'), async (req: Request, res: Response) => {
  try {
    const engineConfig = await localStore.setEngineConfig(req.body || {});
    return res.json({ saved: true, engineConfig, stats: await localStore.getStats() });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to save engine settings.' });
  }
});

// Single / Instant Word & Text Translation (EN <-> GU)
app.post('/api/translate', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  try {
    const {
      text,
      direction = 'en-to-gu',
      subject = 'GENERAL',
      model = DEFAULT_TRANSLATION_MODEL,
      bypassCache = false,
    } = req.body || {};

    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Please provide non-empty text to translate.' });
    }

    let resolvedDirection: TranslationDirection;
    if (direction === 'auto') {
      resolvedDirection = detectLanguageScript(text) === 'gu' ? 'gu-to-en' : 'en-to-gu';
    } else if (direction === 'en-to-gu' || direction === 'gu-to-en') {
      resolvedDirection = direction;
    } else {
      return res.status(400).json({ error: 'Invalid direction. Use "en-to-gu", "gu-to-en", or "auto".' });
    }

    const result = await translateText({
      text,
      direction: resolvedDirection,
      subject,
      model,
      bypassCache: Boolean(bypassCache),
    });

    return res.json(result);
  } catch (error: any) {
    console.error('Translation error:', error);
    return res.status(500).json({ error: error?.message || 'Translation failed.' });
  }
});

// Batch MCQ / JSON Question Bank Translation (EN <-> GU)
app.post('/api/translate/batch', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  try {
    const {
      questions,
      chapterName = 'NCERT Question Bank',
      fileName = 'translated_ncert_mcqs.json',
      direction = 'en-to-gu',
      model = DEFAULT_TRANSLATION_MODEL,
      bypassCache = false,
      courseId = null,
      subjectId = null,
      chapterId = null,
      courseName = '',
      subjectName = '',
      sourceContent = '',
    } = req.body || {};

    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Missing questions array for batch translation.' });
    }
    if (direction !== 'en-to-gu' && direction !== 'gu-to-en') {
      return res.status(400).json({ error: 'Invalid direction. Use "en-to-gu" or "gu-to-en".' });
    }

    const normalizedSource = questions.map((q: any, idx: number) => {
      const rec = normalizeQuestionRecord(q, idx, chapterName);
      if (courseName) rec.course = courseName;
      if (subjectName) rec.subjectname = subjectName.toUpperCase();
      if (chapterName && (!q.chapter || chapterId)) rec.chapter = chapterName;
      return rec;
    });

    const resolvedSubject = subjectName || normalizedSource[0]?.subjectname || 'GENERAL';
    const hybridResult = await translateMcqsHybridBatch({
      questions: normalizedSource,
      direction,
      subject: resolvedSubject,
      model,
      bypassCache: Boolean(bypassCache),
      courseId,
      subjectId,
      chapterId,
      courseName,
    });

    const translatedQuestions = hybridResult.questions;
    const bilingualPairs = hybridResult.bilingualPairs.map((pair) => ({
      ...pair,
      cacheHit: Boolean(pair.gu?.cacheHit && pair.en?.cacheHit),
    }));
    const fullQuestionCacheHits = translatedQuestions.filter((q) => q.cacheHit).length;

    const finalChapter = chapterId ? chapterName : translatedQuestions[0]?.chapter || chapterName;
    const payload = {
      fileName,
      chapterName: finalChapter,
      courseName,
      subjectName: resolvedSubject,
      courseId,
      subjectId,
      chapterId,
      questions: translatedQuestions,
      bilingualPairs,
      cacheHits: Math.max(fullQuestionCacheHits, hybridResult.cacheHits),
      geminiHits: hybridResult.geminiHits,
      ollamaHits: hybridResult.ollamaHits,
      activeEngines: hybridResult.activeEngines,
      status: 'completed' as const,
      processedCount: translatedQuestions.length,
      totalCount: translatedQuestions.length,
      mode: 'translate' as const,
      direction: direction as TranslationDirection,
    };

    const rawInputText = sourceContent || JSON.stringify(questions, null, 2);
    const currentUser = getCurrentUser(req);
    const savedBatch = await localStore.saveMcqBatch({
      file_name: fileName,
      chapter_name: finalChapter,
      course_id: courseId,
      subject_id: subjectId,
      chapter_id: chapterId,
      course_name: courseName,
      mode: 'translate',
      direction,
      subject: resolvedSubject,
      total_questions: translatedQuestions.length,
      cache_hits: fullQuestionCacheHits,
      status: 'completed',
      processed_count: translatedQuestions.length,
      total_count: translatedQuestions.length,
      gemini_hits: hybridResult.geminiHits,
      ollama_hits: hybridResult.ollamaHits,
      active_engines: hybridResult.activeEngines,
      created_by_user_id: currentUser?.id ?? null,
      created_by_name: currentUser?.displayName || '',
      source_content: rawInputText,
      payload: { ...payload, sourceContent: rawInputText },
    });

    return res.json(savedBatch.payload_json);
  } catch (error: any) {
    console.error('Batch translation error:', error);
    return res.status(500).json({ error: error?.message || 'Batch translation failed.' });
  }
});

// Translate an uploaded .md or .json file directly (EN <-> GU)
app.post('/api/translate/document', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  try {
    const {
      content,
      fileName = 'document.md',
      fileType,
      direction = 'en-to-gu',
      subject = 'GENERAL',
      model = DEFAULT_TRANSLATION_MODEL,
      bypassCache = false,
      courseId = null,
      subjectId = null,
      chapterId = null,
      courseName = '',
      subjectName = '',
      chapterName = '',
    } = req.body || {};

    if (typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ error: 'Uploaded file content is empty.' });
    }

    let resolvedDirection: TranslationDirection;
    if (direction === 'auto') {
      resolvedDirection = detectLanguageScript(content) === 'gu' ? 'gu-to-en' : 'en-to-gu';
    } else if (direction === 'en-to-gu' || direction === 'gu-to-en') {
      resolvedDirection = direction;
    } else {
      return res.status(400).json({ error: 'Invalid direction.' });
    }

    const lowerName = String(fileName).toLowerCase();
    const isJson = fileType === 'json' || lowerName.endsWith('.json');
    const currentUser = getCurrentUser(req);

    if (isJson) {
      let parsed: any;
      try {
        parsed = JSON.parse(content);
      } catch {
        return res.status(400).json({ error: 'Invalid JSON file format.' });
      }

      const rawList = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.questions)
          ? parsed.questions
          : null;

      // If MCQ JSON, use structured MCQ translator
      if (rawList && rawList.length > 0 && rawList.some((q: any) => q && typeof q === 'object' && ('question' in q || 'option1' in q))) {
        const chap = parsed.chapterName || rawList[0]?.chapter || fileName.replace(/\.json$/i, '');
        const normalized = rawList.map((q: any, idx: number) =>
          normalizeQuestionRecord(q, idx, chap)
        );
        const translatedQuestions: QuestionData[] = [];
        const bilingualPairs: Array<{ en: QuestionData; gu: QuestionData; cacheHit: boolean }> = [];
        let fullHits = 0;

        for (const q of normalized) {
          const { translated, cacheHits, totalFields } = await translateMcqQuestion({
            question: q,
            direction: resolvedDirection,
            model,
            bypassCache: Boolean(bypassCache),
          });
          const isFullHit = totalFields > 0 && cacheHits === totalFields;
          if (isFullHit) fullHits++;
          translatedQuestions.push(translated);
          bilingualPairs.push({
            en: resolvedDirection === 'en-to-gu' ? q : translated,
            gu: resolvedDirection === 'en-to-gu' ? translated : q,
            cacheHit: isFullHit,
          });
        }

        const cleanOutput = translatedQuestions.map((q) => ({
          question: q.question,
          question_images: q.question_images || [],
          option1: q.option1,
          option1_images: q.option1_images || [],
          option2: q.option2,
          option2_images: q.option2_images || [],
          option3: q.option3,
          option3_images: q.option3_images || [],
          option4: q.option4,
          option4_images: q.option4_images || [],
          Answer: q.Answer,
          Explanation: q.Explanation,
          explanation_images: q.explanation_images || [],
          course: q.course,
          subjectname: q.subjectname,
          chapter: q.chapter,
          practice: q.practice,
          subtopic: q.subtopic,
          medium: q.medium,
          difficulty: q.difficulty,
          category: q.category,
          question_type: q.question_type,
          marks: q.marks,
        }));

        const mcqBatch = {
          fileName,
          chapterName: chapterName || translatedQuestions[0]?.chapter || chap,
          courseName,
          subjectName: subjectName || normalized[0]?.subjectname || subject,
          courseId: courseId ?? undefined,
          subjectId: subjectId ?? undefined,
          chapterId: chapterId ?? undefined,
          questions: translatedQuestions,
          bilingualPairs,
          cacheHits: fullHits,
          mode: 'translate' as const,
          direction: resolvedDirection,
          sourceContent: content,
        };

        const savedDocBatch = await localStore.saveMcqBatch({
          file_name: fileName,
          chapter_name: mcqBatch.chapterName,
          course_id: courseId,
          subject_id: subjectId,
          chapter_id: chapterId,
          course_name: courseName,
          mode: 'translate',
          direction: resolvedDirection,
          subject: subjectName || normalized[0]?.subjectname || subject,
          total_questions: translatedQuestions.length,
          cache_hits: fullHits,
          created_by_user_id: currentUser?.id ?? null,
          created_by_name: currentUser?.displayName || currentUser?.username || '',
          source_content: content,
          payload: mcqBatch,
        });

        return res.json({
          batchId: savedDocBatch.id,
          fileName,
          fileType: 'json',
          isMcqJson: true,
          direction: resolvedDirection,
          translatedContent: JSON.stringify(cleanOutput, null, 2),
          totalBlocks: translatedQuestions.length,
          cacheHits: fullHits,
          mcqBatch: savedDocBatch.payload_json,
        });
      }

      // Generic JSON file translation
      const startedAt = Date.now();
      const counters = { total: 0, cacheHits: 0 };
      const translatedJson = await translateGenericJsonValue(parsed, {
        direction: resolvedDirection,
        subject,
        model,
        bypassCache: Boolean(bypassCache),
        counters,
      });
      const translatedJsonText = JSON.stringify(translatedJson, null, 2);
      const jsonElapsed = Math.max(1, Date.now() - startedAt);
      const docChapter = chapterName || fileName.replace(/\.json$/i, '');

      const savedJsonBatch = await localStore.saveMcqBatch({
        file_name: fileName,
        chapter_name: docChapter,
        course_id: courseId,
        subject_id: subjectId,
        chapter_id: chapterId,
        course_name: courseName,
        mode: 'translate-doc',
        direction: resolvedDirection,
        subject: subjectName || subject,
        total_questions: 0,
        cache_hits: counters.cacheHits,
        status: 'completed',
        processed_count: counters.total,
        total_count: counters.total,
        created_by_user_id: currentUser?.id ?? null,
        created_by_name: currentUser?.displayName || currentUser?.username || '',
        source_content: content,
        payload: {
          fileName,
          chapterName: docChapter,
          courseName,
          subjectName: subjectName || subject,
          courseId: courseId ?? undefined,
          subjectId: subjectId ?? undefined,
          chapterId: chapterId ?? undefined,
          questions: [],
          mode: 'translate-doc',
          direction: resolvedDirection,
          cacheHits: counters.cacheHits,
          translatedContent: translatedJsonText,
          fileType: 'json',
          totalBlocks: counters.total,
          elapsedMs: jsonElapsed,
        },
      });

      return res.json({
        batchId: savedJsonBatch.id,
        fileName,
        fileType: 'json',
        isMcqJson: false,
        direction: resolvedDirection,
        translatedContent: translatedJsonText,
        totalBlocks: counters.total,
        cacheHits: counters.cacheHits,
        elapsedMs: jsonElapsed,
      });
    }

    // Markdown (.md / .markdown) file translation
    const mdRes = await translateMarkdownDocument({
      content,
      direction: resolvedDirection,
      subject,
      model,
      bypassCache: Boolean(bypassCache),
    });

    const mdChapter = chapterName || fileName.replace(/\.(md|markdown)$/i, '');
    const savedMdBatch = await localStore.saveMcqBatch({
      file_name: fileName,
      chapter_name: mdChapter,
      course_id: courseId,
      subject_id: subjectId,
      chapter_id: chapterId,
      course_name: courseName,
      mode: 'translate-doc',
      direction: resolvedDirection,
      subject: subjectName || subject,
      total_questions: 0,
      cache_hits: mdRes.cacheHits,
      status: 'completed',
      processed_count: mdRes.totalBlocks,
      total_count: mdRes.totalBlocks,
      created_by_user_id: currentUser?.id ?? null,
      created_by_name: currentUser?.displayName || currentUser?.username || '',
      source_content: content,
      payload: {
        fileName,
        chapterName: mdChapter,
        courseName,
        subjectName: subjectName || subject,
        courseId: courseId ?? undefined,
        subjectId: subjectId ?? undefined,
        chapterId: chapterId ?? undefined,
        questions: [],
        mode: 'translate-doc',
        direction: resolvedDirection,
        cacheHits: mdRes.cacheHits,
        translatedContent: mdRes.translatedContent,
        fileType: 'md',
        totalBlocks: mdRes.totalBlocks,
        elapsedMs: mdRes.elapsedMs,
      },
    });

    return res.json({
      batchId: savedMdBatch.id,
      fileName,
      fileType: 'md',
      isMcqJson: false,
      direction: resolvedDirection,
      translatedContent: mdRes.translatedContent,
      totalBlocks: mdRes.totalBlocks,
      cacheHits: mdRes.cacheHits,
      elapsedMs: mdRes.elapsedMs,
    });
  } catch (error: any) {
    console.error('Document translation error:', error);
    return res.status(500).json({ error: error?.message || 'Document translation failed.' });
  }
});

// Helper to persist & optionally translate solved questions
async function finalizeSolvedQuestions(params: {
  questions: QuestionData[];
  chapterName: string;
  fileName: string;
  mode: 'solve' | 'solve-and-translate';
  direction: TranslationDirection;
  translationModel: string;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
  subjectName?: string;
  sourceContent?: string;
}) {
  const {
    questions,
    chapterName,
    fileName,
    mode,
    direction,
    translationModel,
    courseId = null,
    subjectId = null,
    chapterId = null,
    courseName = '',
    subjectName = '',
    sourceContent = '',
  } = params;

  for (const q of questions) {
    if (courseName) q.course = courseName;
    if (subjectName) q.subjectname = subjectName.toUpperCase();
    if (chapterId && chapterName) q.chapter = chapterName;

    await localStore.saveMcqSolution({
      questionHash: computeQuestionHash(q),
      enQuestion: q.medium === 'English' ? q : null,
      guQuestion: q.medium === 'ગુજરાતી' ? q : null,
      primaryQuestion: q,
      courseId,
      subjectId,
      chapterId,
      courseName,
    });
  }

  if (mode === 'solve-and-translate') {
    const finalSubject = subjectName || questions[0]?.subjectname || 'GENERAL';
    const hybridResult = await translateMcqsHybridBatch({
      questions,
      direction,
      subject: finalSubject,
      model: translationModel,
      courseId,
      subjectId,
      chapterId,
      courseName,
    });

    const translatedQuestions = hybridResult.questions;
    const bilingualPairs = hybridResult.bilingualPairs.map((pair) => ({
      ...pair,
      cacheHit: Boolean(pair.gu?.cacheHit && pair.en?.cacheHit),
    }));
    const cacheHits = translatedQuestions.filter((q) => q.cacheHit).length;

    const finalChapter = chapterId ? chapterName : translatedQuestions[0]?.chapter || chapterName;
    const payload = {
      fileName,
      chapterName: finalChapter,
      courseName,
      subjectName: finalSubject,
      courseId,
      subjectId,
      chapterId,
      questions: translatedQuestions,
      bilingualPairs,
      cacheHits,
      geminiHits: hybridResult.geminiHits,
      ollamaHits: hybridResult.ollamaHits,
      activeEngines: hybridResult.activeEngines,
      status: 'completed' as const,
      processedCount: translatedQuestions.length,
      totalCount: translatedQuestions.length,
      mode,
      direction,
    };

    const savedBatch = await localStore.saveMcqBatch({
      file_name: fileName,
      chapter_name: finalChapter,
      course_id: courseId,
      subject_id: subjectId,
      chapter_id: chapterId,
      course_name: courseName,
      mode,
      direction,
      subject: finalSubject,
      total_questions: translatedQuestions.length,
      cache_hits: cacheHits,
      status: 'completed',
      processed_count: translatedQuestions.length,
      total_count: translatedQuestions.length,
      gemini_hits: hybridResult.geminiHits,
      ollama_hits: hybridResult.ollamaHits,
      active_engines: hybridResult.activeEngines,
      source_content: sourceContent,
      payload: { ...payload, sourceContent },
    });

    return savedBatch.payload_json;
  }

  const finalChapter = chapterId ? chapterName : questions[0]?.chapter || chapterName;
  const finalSubject = subjectName || questions[0]?.subjectname || 'GENERAL';
  const cacheHits = questions.filter((q) => q.cacheHit).length;
  const payload = {
    fileName,
    chapterName: finalChapter,
    courseName,
    subjectName: finalSubject,
    courseId,
    subjectId,
    chapterId,
    questions,
    cacheHits,
    mode,
    direction,
  };

  const savedBatch = await localStore.saveMcqBatch({
    file_name: fileName,
    chapter_name: finalChapter,
    course_id: courseId,
    subject_id: subjectId,
    chapter_id: chapterId,
    course_name: courseName,
    mode,
    direction,
    subject: finalSubject,
    total_questions: questions.length,
    cache_hits: cacheHits,
    source_content: sourceContent,
    payload: { ...payload, sourceContent },
  });

  return savedBatch.payload_json;
}

// Process NEET/JEE/NCERT Markdown or JSON endpoint (Solve + Optional Bilingual Translation)
const handleProcess = async (req: Request, res: Response) => {
  try {
    const {
      markdownContent,
      mode = 'solve',
      direction = 'en-to-gu',
      targetMedium = 'auto',
      solverModel = DEFAULT_SOLVER_MODEL,
      translationModel = DEFAULT_TRANSLATION_MODEL,
      fileName = 'sme_mcq_session.json',
      courseId = null,
      subjectId = null,
      chapterId = null,
      courseName = '',
      subjectName = '',
      chapterName = '',
    } = req.body || {};

    if (!markdownContent || typeof markdownContent !== 'string') {
      return res.status(400).json({ error: 'Missing or invalid markdownContent in request body.' });
    }

    const resolvedMode: 'solve' | 'solve-and-translate' =
      mode === 'solve-and-translate' ? 'solve-and-translate' : 'solve';
    const resolvedDirection: TranslationDirection =
      direction === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu';

    // Check if input is already solved JSON
    const trimmed = markdownContent.trim();
    if (trimmed.startsWith('[') || (trimmed.startsWith('{') && trimmed.includes('"question"'))) {
      try {
        const directJson = JSON.parse(trimmed);
        let questionsList: any[] = [];
        let chap = 'NEET/JEE Solutions';
        if (Array.isArray(directJson)) {
          questionsList = directJson;
        } else if (directJson.questions && Array.isArray(directJson.questions)) {
          questionsList = directJson.questions;
          if (directJson.chapterName) chap = directJson.chapterName;
        }

        if (questionsList.length > 0 && questionsList.every((q: any) => q.Explanation || q.explanation)) {
          const normalized = questionsList.map((q: any, idx: number) =>
            normalizeQuestionRecord(q, idx, chap)
          );
          const payload = await finalizeSolvedQuestions({
            questions: normalized,
            chapterName: chapterName || normalized[0]?.chapter || chap,
            fileName,
            mode: resolvedMode,
            direction: resolvedDirection,
            translationModel,
            courseId,
            subjectId,
            chapterId,
            courseName,
            subjectName,
            sourceContent: markdownContent,
          });
          return res.json(payload);
        }
      } catch {
        // Proceed with AI solving
      }
    }

    ensureApiKey();
    const ai = getGeminiClient();

    const languageRule =
      targetMedium === 'English'
        ? '5. Write question, options, and Explanation in academic English (medium: "English").'
        : targetMedium === 'ગુજરાતી'
          ? '5. Write question, options, and Explanation in standard NCERT Gujarati (medium: "ગુજરાતી").'
          : '5. Solution language must match question language (set medium to "English" or "ગુજરાતી").';

    const { response } = await generateContentSmart({
      ai,
      model: solverModel || DEFAULT_SOLVER_MODEL,
      contents: `Analyze this NCERT/NEET/JEE content and provide full solutions with options in the standard JSON schema.
1. Replace ALL instances of '\\myline' or '\\mc' with '$\\underline{\\quad\\quad}$'.
2. Ensure Ångström symbols are formatted as '$\\AA$'.
3. STRICTLY ensure all LaTeX subscripts use curly braces (e.g., change $10^-4$ to $10^{-4}$).
4. Wrap all chemical symbols in '$\\ce{...}$'.
${languageRule}
6. Provide each of option1, option2, option3, option4 separately, and set Answer to "1", "2", "3", or "4".
7. Detail step-by-step NCERT-aligned logic in Explanation with LaTeX and <br> line breaks.

Content:\n\n${markdownContent}`,
      config: {
        systemInstruction: SME_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            chapterName: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  question_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option1: { type: Type.STRING },
                  option1_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option2: { type: Type.STRING },
                  option2_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option3: { type: Type.STRING },
                  option3_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  option4: { type: Type.STRING },
                  option4_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  Answer: { type: Type.STRING },
                  Explanation: { type: Type.STRING },
                  explanation_images: { type: Type.ARRAY, items: { type: Type.STRING } },
                  course: { type: Type.STRING },
                  subjectname: { type: Type.STRING },
                  chapter: { type: Type.STRING },
                  practice: { type: Type.STRING },
                  subtopic: { type: Type.STRING },
                  medium: { type: Type.STRING },
                  difficulty: { type: Type.STRING, enum: ['Easy', 'Medium', 'Hard'] },
                  category: { type: Type.STRING },
                  question_type: { type: Type.STRING },
                  marks: { type: Type.STRING },
                },
                required: [
                  'question',
                  'option1',
                  'option2',
                  'option3',
                  'option4',
                  'Answer',
                  'Explanation',
                  'course',
                  'subjectname',
                  'chapter',
                  'practice',
                  'subtopic',
                  'medium',
                  'difficulty',
                  'category',
                  'question_type',
                  'marks',
                ],
              },
            },
          },
          required: ['chapterName', 'questions'],
        },
      },
    });

    const responseText = response.text;
    if (!responseText) {
      return res.status(500).json({ error: 'No response text returned from the Gemini model.' });
    }

    const parsed = JSON.parse(cleanJsonFence(responseText));
    const normalizedQuestions: QuestionData[] = Array.isArray(parsed.questions)
      ? parsed.questions.map((q: any, idx: number) =>
          normalizeQuestionRecord(q, idx, parsed.chapterName || 'NEET/JEE Solutions')
        )
      : [];

    const payload = await finalizeSolvedQuestions({
      questions: normalizedQuestions,
      chapterName: chapterName || parsed.chapterName || normalizedQuestions[0]?.chapter || 'NEET/JEE Solutions',
      fileName,
      mode: resolvedMode,
      direction: resolvedDirection,
      translationModel,
      courseId,
      subjectId,
      chapterId,
      courseName,
      subjectName,
      sourceContent: markdownContent,
    });

    return res.json(payload);
  } catch (error: any) {
    console.error('Error processing NEET/JEE content:', error);
    return res.status(500).json({ error: error?.message || 'Failed to process content.' });
  }
};

app.post('/api/process', requirePermission('canRunAi'), handleProcess);
app.post('/api/gemini/process', requirePermission('canRunAi'), handleProcess);

// Streaming endpoint (preserved)
app.post('/api/gemini/stream', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  try {
    const { prompt, markdownContent } = req.body;
    const content = prompt || markdownContent;
    if (!content) {
      return res.status(400).json({ error: 'Missing content/prompt in request body.' });
    }

    ensureApiKey();
    const ai = getGeminiClient();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const streamResponse = await ai.models.generateContentStream({
      model: DEFAULT_SOLVER_MODEL,
      contents: content,
      config: {
        systemInstruction: SME_SYSTEM_INSTRUCTION,
      },
    });

    for await (const chunk of streamResponse) {
      if (chunk.text) {
        res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`);
      }
    }
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error: any) {
    console.error('Error in streaming endpoint:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: error?.message || 'Streaming failed' });
    }
    res.write(`data: ${JSON.stringify({ error: error?.message || 'Streaming error' })}\n\n`);
    res.end();
  }
});

// Glossary Word Bank CRUD
app.get('/api/glossary', async (req: Request, res: Response) => {
  const items = await localStore.listGlossary({
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    subject: typeof req.query.subject === 'string' ? req.query.subject : undefined,
    verifiedOnly: req.query.verifiedOnly === 'true',
    limit: req.query.limit ? Number(req.query.limit) : 500,
  });
  res.json({ items, total: items.length });
});

app.post('/api/glossary', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  try {
    const { english_term, gujarati_term, subject, ncert_class, chapter, verified } = req.body || {};
    if (!english_term?.trim() || !gujarati_term?.trim()) {
      return res.status(400).json({ error: 'Both english_term and gujarati_term are required.' });
    }
    const created = await localStore.upsertGlossaryTerm({
      english_term,
      gujarati_term,
      subject,
      ncert_class,
      chapter,
      verified,
    });
    return res.json({ item: created });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to save glossary term.' });
  }
});

app.put('/api/glossary/:id', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { english_term, gujarati_term, subject, ncert_class, chapter, verified } = req.body || {};
    if (!id || !english_term?.trim() || !gujarati_term?.trim()) {
      return res.status(400).json({ error: 'Valid id, english_term, and gujarati_term are required.' });
    }
    const updated = await localStore.upsertGlossaryTerm({
      id,
      english_term,
      gujarati_term,
      subject,
      ncert_class,
      chapter,
      verified,
    });
    return res.json({ item: updated });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to update glossary term.' });
  }
});

app.delete('/api/glossary/:id', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleted = await localStore.deleteGlossaryTerm(id);
  res.json({ deleted });
});

app.post('/api/glossary/import', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  try {
    const { entries } = req.body || {};
    if (!Array.isArray(entries)) {
      return res.status(400).json({ error: 'Expected entries array.' });
    }
    const imported = await localStore.bulkImportGlossary(entries);
    return res.json({ imported });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to import glossary.' });
  }
});

// Translation Memory (Stored API Outputs) CRUD
app.get('/api/memory', async (req: Request, res: Response) => {
  const items = await localStore.listTranslationMemory({
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    direction: typeof req.query.direction === 'string' ? req.query.direction : undefined,
    subject: typeof req.query.subject === 'string' ? req.query.subject : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 150,
  });
  res.json({ items, total: items.length });
});

app.put('/api/memory/:id', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { translated_text } = req.body || {};
  if (!id || typeof translated_text !== 'string') {
    return res.status(400).json({ error: 'Valid id and translated_text are required.' });
  }
  const updated = await localStore.updateTranslationMemory(id, translated_text);
  if (!updated) {
    return res.status(404).json({ error: 'Translation memory item not found.' });
  }
  return res.json({ item: updated });
});

app.delete('/api/memory/:id', requirePermission('canApproveGlossary'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleted = await localStore.deleteTranslationMemory(id);
  res.json({ deleted });
});

// Stored MCQ Solutions & Chapter Batches
app.get('/api/mcq-solutions', async (req: Request, res: Response) => {
  const items = await localStore.listMcqSolutions({
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    subject: typeof req.query.subject === 'string' ? req.query.subject : undefined,
    medium: typeof req.query.medium === 'string' ? req.query.medium : undefined,
    courseId: req.query.courseId ? Number(req.query.courseId) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 100,
  });
  res.json({ items, total: items.length });
});

app.put('/api/mcq-solutions/:id', requirePermission('canEditMcq'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { lang = 'en', question } = req.body || {};
  if (!id || !question || (lang !== 'en' && lang !== 'gu')) {
    return res.status(400).json({ error: 'Valid id, lang ("en" | "gu"), and question object required.' });
  }
  const updated = await localStore.updateMcqSolution(id, lang, question);
  if (!updated) {
    return res.status(404).json({ error: 'MCQ solution record not found.' });
  }
  return res.json({ item: updated });
});

app.delete('/api/mcq-solutions/:id', requirePermission('canEditMcq'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleted = await localStore.deleteMcqSolution(id);
  res.json({ deleted });
});

app.get('/api/batches', async (req: Request, res: Response) => {
  const limit = req.query.limit ? Number(req.query.limit) : 50;
  const courseId = req.query.courseId ? Number(req.query.courseId) : undefined;
  const items = await localStore.listMcqBatches(limit, courseId);
  res.json({ items, total: items.length });
});

app.post('/api/batches/start', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  try {
    const {
      sourceContent = '',
      fileName = 'batch_mcqs.json',
      chapterName = 'NCERT Chapter',
      courseId = null,
      subjectId = null,
      chapterId = null,
      courseName = '',
      subjectName = 'GENERAL',
      mode = 'translate',
      direction = 'en-to-gu',
    } = req.body || {};

    if (!String(sourceContent).trim()) {
      return res.status(400).json({ error: 'Input sourceContent is empty.' });
    }

    let totalCount = 0;
    try {
      const parsed = JSON.parse(cleanJsonFence(String(sourceContent)));
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.questions)
          ? parsed.questions
          : null;
      if (arr) totalCount = arr.length;
    } catch {
      totalCount = splitMarkdownIntoMcqSegments(String(sourceContent)).length;
    }
    totalCount = Math.max(1, totalCount);

    const currentUser = getCurrentUser(req);
    const saved = await localStore.saveMcqBatch({
      file_name: fileName,
      chapter_name: chapterName,
      course_id: courseId,
      subject_id: subjectId,
      chapter_id: chapterId,
      course_name: courseName,
      mode,
      direction,
      subject: subjectName || 'GENERAL',
      total_questions: 0,
      cache_hits: 0,
      status: 'queued',
      processed_count: 0,
      total_count: totalCount,
      created_by_user_id: currentUser?.id ?? null,
      created_by_name: currentUser?.displayName || '',
      source_content: String(sourceContent),
      payload: {
        fileName,
        chapterName,
        courseName,
        subjectName: subjectName || 'GENERAL',
        courseId,
        subjectId,
        chapterId,
        questions: [],
        bilingualPairs: [],
        mode,
        direction,
        sourceContent: String(sourceContent),
        status: 'queued',
        processedCount: 0,
        totalCount,
      },
    });

    launchBackgroundBatchJob(saved.id);
    return res.json({
      batchId: saved.id,
      status: 'queued',
      processedCount: 0,
      totalCount,
      payload: saved.payload_json,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message || 'Failed to queue background batch.' });
  }
});

app.get('/api/batches/:id/status', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const batch = await localStore.getMcqBatchById(id);
  if (!batch) {
    return res.status(404).json({ error: 'Batch record not found.' });
  }
  const ctrl = activeBatchControllers.get(id);
  const elapsedMinutes = ctrl
    ? Math.max(0.05, (Date.now() - ctrl.startedAt) / 60000)
    : Math.max(0.05, (Date.now() - new Date(batch.created_at + 'Z').getTime()) / 60000);
  const processedCount = batch.processed_count || batch.total_questions || 0;
  const mcqsPerMin = Number((processedCount / elapsedMinutes).toFixed(1));

  return res.json({
    batchId: batch.id,
    fileName: batch.file_name,
    chapterName: batch.chapter_name,
    status: batch.status,
    processedCount,
    totalCount: batch.total_count || batch.total_questions || 0,
    cacheHits: batch.cache_hits || 0,
    geminiHits: batch.gemini_hits || 0,
    ollamaHits: batch.ollama_hits || 0,
    activeEngines: batch.active_engines || '',
    mcqsPerMin: Number.isFinite(mcqsPerMin) ? mcqsPerMin : 0,
    errorMsg: batch.error_msg || '',
    payload: batch.payload_json,
  });
});

app.post('/api/batches/:id/pause', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const ctrl = activeBatchControllers.get(id);
  if (ctrl) ctrl.paused = true;
  const updated = await localStore.updateMcqBatchCheckpoint(id, { status: 'paused' });
  if (!updated) {
    return res.status(404).json({ error: 'Batch record not found.' });
  }
  return res.json({ status: updated.status, batch: updated });
});

app.post('/api/batches/:id/resume', requirePermission('canRunAi'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const batch = await localStore.getMcqBatchById(id);
  if (!batch) {
    return res.status(404).json({ error: 'Batch record not found.' });
  }
  launchBackgroundBatchJob(id);
  return res.json({ status: 'running', batchId: id });
});

app.put('/api/batches/:id', requirePermission('canEditMcq'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { payload } = req.body || {};
  if (!id || !payload) {
    return res.status(400).json({ error: 'Valid batch id and payload required.' });
  }
  const updated = await localStore.updateMcqBatchPayload(id, payload);
  if (!updated) {
    return res.status(404).json({ error: 'Batch record not found.' });
  }
  const learnedCount = await localStore.autoLearnFromEditedPairs(payload, updated.subject);
  return res.json({ item: updated, learnedCount });
});

app.delete('/api/batches/:id', requirePermission('canManageCourses'), async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleted = await localStore.deleteMcqBatch(id);
  res.json({ deleted });
});

app.get('/api/database/export', requirePermission('canBackupRestore'), async (req: Request, res: Response) => {
  const snapshot = await localStore.exportFullDatabaseSnapshot();
  if (req.query.download === '1') {
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Disposition', `attachment; filename="sme_ncert_backup_${stamp}.json"`);
  }
  res.json(snapshot);
});

app.post('/api/database/import', requirePermission('canBackupRestore'), async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const mode = body.mode === 'replace' ? 'replace' : 'merge';
    const snapshot = body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : body;
    const result = await localStore.importFullDatabaseSnapshot(snapshot, { mode });
    return res.json({ ok: true, imported: result, stats: result.stats });
  } catch (error: any) {
    return res.status(400).json({ error: error?.message || 'Failed to import database backup.' });
  }
});

// Vite middleware in dev (with fallback to built dist/ if running compiled or native Rollup is blocked)
const isCompiledServer = __dirname.endsWith('dist-server');
const isProduction = process.env.NODE_ENV === 'production' || isCompiledServer;
let servedViaVite = false;

if (!isProduction) {
  try {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    servedViaVite = true;
  } catch (viteErr: any) {
    console.warn('Vite middleware unavailable, falling back to built dist/:', viteErr?.message);
  }
}

if (!servedViaVite) {
  const localDist = path.resolve(__dirname, 'dist');
  const rootDist = path.resolve(process.cwd(), 'dist');
  const distPath = fs.existsSync(localDist) ? localDist : rootDist;
  app.use(express.static(distPath));
  app.use((_req: Request, res: Response) => {
    res.sendFile(path.resolve(distPath, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
