import { GoogleGenAI, Type } from '@google/genai';
import type {
  ExtractedTermPair,
  GlossaryTerm,
  QuestionData,
  TranslateResponse,
  TranslationDirection,
} from '../types';
import {
  computeQuestionHash,
  normalizeText,
} from './localStore';
import { activeStore as localStore } from './storeProvider';

export const DEFAULT_TRANSLATION_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_SOLVER_MODEL = 'gemini-3.5-flash-lite';

const PREFERRED_MODEL_ORDER = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-2.5-flash-lite',
];

export function getGeminiClient(overrideApiKey?: string): GoogleGenAI {
  const apiKey =
    overrideApiKey?.trim() ||
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    localStore.getSetting('gemini_api_key') ||
    '';
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function ensureApiKey(): string {
  const apiKey =
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    localStore.getSetting('gemini_api_key') ||
    '';
  if (!apiKey) {
    throw new Error(
      'Gemini API key is not configured. Go to Settings tab and paste your GEMINI_API_KEY.'
    );
  }
  return apiKey;
}

function isModelNotFoundError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('404') ||
    msg.includes('not_found') ||
    msg.includes('not found') ||
    msg.includes('no longer available') ||
    msg.includes('not supported')
  );
}

/**
 * Discovers live, non-deprecated Gemini models from the user's API key
 * and updates the local SQLite model list & default model automatically.
 */
export async function discoverActiveGeminiModels(overrideApiKey?: string): Promise<{
  models: string[];
  recommendedModel: string;
}> {
  const ai = getGeminiClient(overrideApiKey);
  const discovered: string[] = [];

  try {
    const pager = await ai.models.list({ config: { pageSize: 50 } });
    for await (const item of pager) {
      const rawName = String(item?.name || '');
      const shortName = rawName.replace(/^models\//, '').trim();
      const lower = shortName.toLowerCase();
      if (!lower.startsWith('gemini-')) continue;
      if (
        lower.includes('embedding') ||
        lower.includes('imagen') ||
        lower.includes('veo') ||
        lower.includes('tts') ||
        lower.includes('audio') ||
        lower.includes('image') ||
        lower.includes('robotics') ||
        lower.includes('lyria') ||
        lower.includes('gemini-1.') ||
        lower.includes('gemini-2.0') ||
        lower === 'gemini-2.5-flash'
      ) {
        continue;
      }
      const actions = (item as any).supportedActions || (item as any).supportedGenerationMethods;
      if (Array.isArray(actions) && actions.length > 0 && !actions.includes('generateContent')) {
        continue;
      }
      if (!discovered.includes(shortName)) {
        discovered.push(shortName);
      }
    }
  } catch {
    // Fallback to curated modern list if listModels isn't allowed
  }

  const ordered = [
    ...PREFERRED_MODEL_ORDER.filter((m) => discovered.includes(m)),
    ...discovered.filter((m) => !PREFERRED_MODEL_ORDER.includes(m)),
  ];

  const finalModels = ordered.length > 0 ? ordered : [...PREFERRED_MODEL_ORDER.slice(0, 4)];
  const recommendedModel = finalModels[0];

  await localStore.setSetting('available_models', JSON.stringify(finalModels));
  await localStore.setSetting('default_model', recommendedModel);

  return { models: finalModels, recommendedModel };
}

/**
 * Calls Gemini generateContent with automatic model fallback & auto-update
 * if the requested model was deprecated or unavailable on the user's API key.
 */
export async function generateContentSmart(params: {
  ai?: GoogleGenAI;
  model?: string;
  contents: any;
  config?: any;
}): Promise<{ response: any; modelUsed: string }> {
  const ai = params.ai || getGeminiClient();
  const requested =
    params.model && params.model !== 'gemini-2.5-flash'
      ? params.model
      : localStore.getDefaultModel();

  const initialCandidates = Array.from(
    new Set([
      requested,
      localStore.getDefaultModel(),
      ...localStore.getAvailableModels(),
      ...PREFERRED_MODEL_ORDER,
    ].filter((m) => m && m !== 'gemini-2.5-flash'))
  );

  let lastError: any = null;
  let didDiscover = false;

  const tryList = async (candidates: string[]) => {
    for (const candidate of candidates) {
      try {
        const response = await ai.models.generateContent({
          model: candidate,
          contents: params.contents,
          config: params.config,
        });
        // Persist working model if requested one failed or was updated
        if (candidate !== localStore.getDefaultModel() && didDiscover) {
          await localStore.setSetting('default_model', candidate);
        }
        return { response, modelUsed: candidate };
      } catch (err: any) {
        lastError = err;
        if (!isModelNotFoundError(err)) {
          throw err;
        }
      }
    }
    return null;
  };

  const firstAttempt = await tryList(initialCandidates);
  if (firstAttempt) return firstAttempt;

  // Last resort: live-discover models from user's API key and retry
  didDiscover = true;
  const { models } = await discoverActiveGeminiModels();
  const remaining = models.filter((m) => !initialCandidates.includes(m));
  if (remaining.length > 0) {
    const secondAttempt = await tryList(remaining);
    if (secondAttempt) return secondAttempt;
  }

  throw lastError || new Error('No working Gemini model found for this API key.');
}

export interface ProtectedText {
  masked: string;
  tokens: Map<string, string>;
}

/**
 * Masks LaTeX math expressions, chemistry blocks, and HTML tags so the LLM
 * does not alter mathematical symbols, variables, or HTML markup during translation.
 */
export function protectTokens(input: string): ProtectedText {
  const tokens = new Map<string, string>();
  let index = 0;

  // Order matters: block math first, then inline math, chem \ce{...}, then HTML tags
  const pattern =
    /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$|\\ce\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|<\/?[a-zA-Z][^>]*?>)/g;

  const masked = input.replace(pattern, (match) => {
    const isTag = match.startsWith('<');
    const key = isTag ? `__TAG_${index}__` : `__MATH_${index}__`;
    index += 1;
    tokens.set(key, match);
    return key;
  });

  return { masked, tokens };
}

export function restoreTokens(text: string, tokens: Map<string, string>): string {
  let restored = text;
  for (const [key, original] of tokens.entries()) {
    const bare = key.replace(/^__/, '').replace(/__$/, '');
    const tolerantRegex = new RegExp(`__\\s*${bare}\\s*__`, 'g');
    restored = restored.replace(tolerantRegex, () => original);
  }
  return restored;
}

export function detectLanguageScript(text: string): 'gu' | 'en' {
  const guMatches = text.match(/[\u0A80-\u0AFF]/g) || [];
  const enMatches = text.match(/[a-zA-Z]/g) || [];
  return guMatches.length > enMatches.length ? 'gu' : 'en';
}

function buildGlossaryHint(terms: GlossaryTerm[], direction: TranslationDirection): string {
  if (terms.length === 0) return 'None.';
  return terms
    .map((t) =>
      direction === 'en-to-gu'
        ? `- "${t.english_term}" => "${t.gujarati_term}"`
        : `- "${t.gujarati_term}" => "${t.english_term}"`
    )
    .join('\n');
}

function annotateExtractedTerms(
  pairs: Array<{ english?: string; gujarati?: string }>,
  subject: string
): ExtractedTermPair[] {
  const seen = new Set<string>();
  const result: ExtractedTermPair[] = [];

  for (const item of pairs) {
    const english = normalizeText(item.english || '');
    const gujarati = normalizeText(item.gujarati || '');
    if (!english || !gujarati) continue;
    const dedup = `${english.toLowerCase()}::${gujarati}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    const inGlossary = Boolean(
      localStore.lookupExactGlossary(english, 'en-to-gu', subject)
    );
    result.push({
      english,
      gujarati,
      subject,
      alreadyInGlossary: inGlossary,
    });
  }

  return result;
}

export async function translateText(params: {
  text: string;
  direction: TranslationDirection;
  subject?: string;
  model?: string;
  bypassCache?: boolean;
}): Promise<TranslateResponse> {
  const startedAt = Date.now();
  const sourceText = params.text ?? '';
  const direction = params.direction;
  const subject = (params.subject || 'GENERAL').toUpperCase();
  const model = params.model || DEFAULT_TRANSLATION_MODEL;

  const trimmed = sourceText.trim();
  if (!trimmed) {
    return {
      sourceText,
      translatedText: '',
      direction,
      subject,
      provider: 'local-glossary',
      model,
      elapsedMs: 0,
      cacheHit: true,
      matchedGlossary: [],
      extractedTerms: [],
    };
  }

  const matchedGlossary = localStore.findMatchingGlossaryTerms(
    trimmed,
    direction,
    subject,
    25
  );

  // Tier 1A: Exact NCERT Glossary Word / Phrase Match (< 2 ms)
  if (!params.bypassCache) {
    const exactGlossary = localStore.lookupExactGlossary(trimmed, direction, subject);
    if (exactGlossary) {
      const translatedText =
        direction === 'en-to-gu'
          ? exactGlossary.gujarati_term
          : exactGlossary.english_term;

      return {
        sourceText,
        translatedText,
        direction,
        subject,
        provider: 'local-glossary',
        model: 'local-sqlite-glossary',
        elapsedMs: Math.max(1, Date.now() - startedAt),
        cacheHit: true,
        matchedGlossary: matchedGlossary.length ? matchedGlossary : [exactGlossary],
        extractedTerms: [],
      };
    }

    // Tier 1B: Exact Translation Memory Match (< 2 ms)
    const cachedMemory = await localStore.lookupTranslationMemory(trimmed, direction, subject);
    if (cachedMemory) {
      return {
        sourceText,
        translatedText: cachedMemory.translated_text,
        direction,
        subject,
        provider: 'local-memory',
        model: cachedMemory.model || 'local-sqlite-cache',
        elapsedMs: Math.max(1, Date.now() - startedAt),
        cacheHit: true,
        matchedGlossary,
        extractedTerms: [],
        memoryId: cachedMemory.id,
      };
    }
  }

  // Tier 2 & Tier 3: Hybrid Engine (Gemini API + Local Ollama with auto-failover)
  const { masked, tokens } = protectTokens(sourceText);
  const { routeTextHybrid } = await import('./hybridAiRouter');

  const routed = await routeTextHybrid({
    maskedText: masked,
    direction,
    subject,
    matchedGlossary,
    model,
  });

  const restored = restoreTokens(routed.translatedText, tokens);

  const savedMemory = await localStore.saveTranslationMemory({
    source_text: trimmed,
    translated_text: restored,
    direction,
    subject,
    provider: routed.provider,
    model: routed.modelUsed,
  });

  const extractedTerms = annotateExtractedTerms(routed.extractedTerms, subject);

  return {
    sourceText,
    translatedText: restored,
    direction,
    subject,
    provider: routed.provider,
    model: routed.modelUsed,
    elapsedMs: Math.max(1, Date.now() - startedAt),
    cacheHit: false,
    matchedGlossary,
    extractedTerms,
    memoryId: savedMemory.id,
  };
}

export async function translateMcqQuestion(params: {
  question: QuestionData;
  direction: TranslationDirection;
  model?: string;
  bypassCache?: boolean;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
}): Promise<{ translated: QuestionData; cacheHits: number; totalFields: number }> {
  const q = params.question;
  const direction = params.direction;
  const subject = (q.subjectname || 'GENERAL').toUpperCase();
  const model = params.model || DEFAULT_TRANSLATION_MODEL;

  const fieldsToTranslate = [
    'question',
    'option1',
    'option2',
    'option3',
    'option4',
    'Explanation',
    'chapter',
    'practice',
    'subtopic',
  ] as const;

  type TranslatableField = (typeof fieldsToTranslate)[number];

  const sourceMap: Record<TranslatableField, string> = {
    question: q.question || q.originalText || '',
    option1: q.option1 || '',
    option2: q.option2 || '',
    option3: q.option3 || '',
    option4: q.option4 || '',
    Explanation: q.Explanation || q.explanation || '',
    chapter: q.chapter || '',
    practice: q.practice || q.ncertTopic || '',
    subtopic: q.subtopic || '',
  };

  const resolvedMap: Partial<Record<TranslatableField, string>> = {};
  const missingFields: TranslatableField[] = [];
  let cacheHits = 0;
  let totalFields = 0;

  for (const field of fieldsToTranslate) {
    const val = sourceMap[field].trim();
    if (!val) {
      resolvedMap[field] = '';
      continue;
    }
    totalFields++;

    if (!params.bypassCache) {
      const exactGlossary = localStore.lookupExactGlossary(val, direction, subject);
      if (exactGlossary) {
        resolvedMap[field] =
          direction === 'en-to-gu'
            ? exactGlossary.gujarati_term
            : exactGlossary.english_term;
        cacheHits++;
        continue;
      }

      const cached = await localStore.lookupTranslationMemory(val, direction, subject);
      if (cached) {
        resolvedMap[field] = cached.translated_text;
        cacheHits++;
        continue;
      }
    }

    missingFields.push(field);
  }

  if (missingFields.length > 0) {
    const { translateMcqsHybridBatch } = await import('./hybridAiRouter');
    const batchRes = await translateMcqsHybridBatch({
      questions: [q],
      direction,
      subject,
      model,
      bypassCache: params.bypassCache,
      courseId: params.courseId,
      subjectId: params.subjectId,
      chapterId: params.chapterId,
      courseName: params.courseName,
    });
    const outQ = batchRes.questions[0] || q;
    return { translated: outQ, cacheHits: Math.max(cacheHits, batchRes.cacheHits), totalFields };
  }

  const targetMedium = direction === 'en-to-gu' ? 'ગુજરાતી' : 'English';
  const translatedQuestion: QuestionData = {
    ...q,
    question: resolvedMap.question ?? q.question,
    option1: resolvedMap.option1 ?? q.option1,
    option2: resolvedMap.option2 ?? q.option2,
    option3: resolvedMap.option3 ?? q.option3,
    option4: resolvedMap.option4 ?? q.option4,
    Explanation: resolvedMap.Explanation ?? q.Explanation,
    explanation: resolvedMap.Explanation ?? q.Explanation,
    chapter: resolvedMap.chapter || q.chapter,
    practice: resolvedMap.practice || q.practice,
    subtopic: resolvedMap.subtopic || q.subtopic,
    ncertTopic: resolvedMap.practice || resolvedMap.subtopic || q.ncertTopic || '',
    medium: targetMedium,
    originalText: `${resolvedMap.question ?? q.question}\n(1) ${resolvedMap.option1 ?? q.option1}\n(2) ${resolvedMap.option2 ?? q.option2}\n(3) ${resolvedMap.option3 ?? q.option3}\n(4) ${resolvedMap.option4 ?? q.option4}`,
    cacheHit: missingFields.length === 0,
  };

  // Persist bilingual pair into mcq_solutions store
  const qHash = computeQuestionHash(q);
  await localStore.saveMcqSolution({
    questionHash: qHash,
    enQuestion: direction === 'gu-to-en' ? translatedQuestion : q,
    guQuestion: direction === 'en-to-gu' ? translatedQuestion : q,
    primaryQuestion: translatedQuestion,
    courseId: params.courseId ?? null,
    subjectId: params.subjectId ?? null,
    chapterId: params.chapterId ?? null,
    courseName: params.courseName || q.course || '',
  });

  return { translated: translatedQuestion, cacheHits, totalFields };
}

export function sanitizeMathJaxText(input: string): string {
  if (!input) return '';
  let text = String(input);

  // Convert explicit fill-in-the-blank math blocks like $\____$, $____$, \(\____\) cleanly
  text = text.replace(/\$\s*(?:\\?_){2,}\s*\$/g, '$\\underline{\\hspace{3em}}$');
  text = text.replace(/\\\(\s*(?:\\?_){2,}\s*\\\)/g, '$\\underline{\\hspace{3em}}$');
  text = text.replace(/\\(?:myline|mc)\b/g, '\\underline{\\hspace{3em}}');

  // Inside any remaining math span ($...$, $$...$$, \(...\), \[...\]), repair blank underscores & dangling _/^
  text = text.replace(
    /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+?\$)/g,
    (mathBlock) => {
      let fixed = mathBlock.replace(/(?:\\?_){2,}/g, '\\underline{\\hspace{3em}}');
      fixed = fixed.replace(/([_^])\s*(?=[$)\]}]|\\[)\]])/g, '$1{}');
      return fixed;
    }
  );

  return text;
}

export function normalizeQuestionRecord(q: any, idx: number, fallbackChapter = 'NEET/JEE Solutions'): QuestionData {
  const answer = String(q.Answer || q.answerKey || '1');
  const explanation = sanitizeMathJaxText(q.Explanation || q.explanation || '');
  const questionText = sanitizeMathJaxText(q.question || q.originalText || '');
  const opt1 = sanitizeMathJaxText(q.option1 || '');
  const opt2 = sanitizeMathJaxText(q.option2 || '');
  const opt3 = sanitizeMathJaxText(q.option3 || '');
  const opt4 = sanitizeMathJaxText(q.option4 || '');
  const originalText = sanitizeMathJaxText(
    q.originalText || `${questionText}\n(1) ${opt1}\n(2) ${opt2}\n(3) ${opt3}\n(4) ${opt4}`
  );

  return {
    id: q.id || String(idx + 1),
    question: questionText,
    question_images: q.question_images || [],
    option1: opt1,
    option1_images: q.option1_images || [],
    option2: opt2,
    option2_images: q.option2_images || [],
    option3: opt3,
    option3_images: q.option3_images || [],
    option4: opt4,
    option4_images: q.option4_images || [],
    Answer: answer,
    answerKey: answer,
    Explanation: explanation,
    explanation: explanation,
    explanation_images: q.explanation_images || [],
    course: q.course || `NEET, JEE, KCET, EAPCET, ${q.subjectname || 'PHYSICS'} (EXCLUSIVE)`,
    subjectname: q.subjectname || 'PHYSICS',
    chapter: q.chapter || fallbackChapter,
    practice: q.practice || q.ncertTopic || '',
    subtopic: q.subtopic || q.ncertTopic || '',
    ncertTopic: q.ncertTopic || q.practice || q.subtopic || '',
    medium: q.medium || 'English',
    difficulty: q.difficulty || 'Medium',
    category: q.category || 'Numerical',
    question_type: q.question_type || 'MCQs',
    marks: q.marks || '4',
    originalText,
    cacheHit: Boolean(q.cacheHit),
  };
}

export function cleanJsonFence(text: string): string {
  let cleanText = text.trim();
  if (cleanText.startsWith('```json')) {
    cleanText = cleanText.replace(/^```json\s*/, '').replace(/\s*```$/, '');
  } else if (cleanText.startsWith('```')) {
    cleanText = cleanText.replace(/^```\s*/, '').replace(/\s*```$/, '');
  }
  return cleanText;
}

/**
 * Safely parses JSON returned by Gemini or Ollama, automatically repairing
 * unescaped LaTeX backslashes (\frac, \lambda, \propto, \ce, \(, etc.),
 * stray prose fences, and unescaped control characters inside strings.
 */
export function safeParseJsonWithLatexRepair<T = any>(rawText: string): T {
  let text = cleanJsonFence(String(rawText || ''));

  // Extract outermost JSON array or object if wrapped by conversational text
  const firstArr = text.indexOf('[');
  const firstObj = text.indexOf('{');
  const startIdx =
    firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)
      ? firstArr
      : firstObj;
  if (startIdx > 0) {
    text = text.slice(startIdx);
  }
  const lastArr = text.lastIndexOf(']');
  const lastObj = text.lastIndexOf('}');
  const endIdx = Math.max(lastArr, lastObj);
  if (endIdx > 0 && endIdx < text.length - 1) {
    text = text.slice(0, endIdx + 1);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    // Repair unescaped backslashes and literal newlines inside JSON string literals
  }

  const macroStartPrefixes = /^(?:frac|theta|tan|times|text|tilde|tau|to|top|triangle|rightarrow|rho|right|beta|bar|binom|begin|nu|nabla|neq|not|nparallel)/;

  let repaired = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (!inString) {
      if (ch === '"') inString = true;
      repaired += ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      repaired += ch;
      continue;
    }

    if (ch === '\n') {
      repaired += '\\n';
      continue;
    }
    if (ch === '\r') {
      repaired += '\\r';
      continue;
    }
    if (ch === '\t') {
      repaired += '\\t';
      continue;
    }

    if (ch === '\\') {
      const next = text[i + 1];
      if (next === undefined) {
        repaired += '\\\\';
        continue;
      }

      if (next === '"' || next === '\\' || next === '/') {
        repaired += '\\' + next;
        i++;
        continue;
      }

      if (next === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          repaired += '\\u' + hex;
          i += 5;
          continue;
        }
        repaired += '\\\\u';
        i++;
        continue;
      }

      if (next === 'n' || next === 'r' || next === 't' || next === 'b' || next === 'f') {
        // Distinguish JSON escapes (\n newline) from LaTeX macros (\frac, \theta, \right, \beta, \nu)
        const tail = text.slice(i + 1, i + 15);
        if (macroStartPrefixes.test(tail)) {
          repaired += '\\\\' + next;
          i++;
          continue;
        }
        repaired += '\\' + next;
        i++;
        continue;
      }

      // Any other backslash escape (\l, \m, \s, \c, \(, \), \[, \], \v, \p, \d, etc.) -> double-escape it
      repaired += '\\\\' + next;
      i++;
      continue;
    }

    repaired += ch;
  }

  // Strip trailing commas before } or ]
  repaired = repaired.replace(/,(\s*[}\]])/g, '$1');
  return JSON.parse(repaired) as T;
}

/**
 * Translates a Markdown document chunk-by-chunk (splitting on blank lines) while
 * checking local glossary/cache per block and preserving LaTeX/HTML/formatting.
 */
export async function translateMarkdownDocument(params: {
  content: string;
  direction: TranslationDirection;
  subject?: string;
  model?: string;
  bypassCache?: boolean;
}): Promise<{ translatedContent: string; totalBlocks: number; cacheHits: number; elapsedMs: number }> {
  const startedAt = Date.now();
  const blocks = params.content.split(/(\r?\n\s*\r?\n)/);
  const translatedParts: string[] = [];
  let totalBlocks = 0;
  let cacheHits = 0;

  for (const part of blocks) {
    if (!part.trim() || /^---+$/.test(part.trim())) {
      translatedParts.push(part);
      continue;
    }

    totalBlocks++;
    const res = await translateText({
      text: part,
      direction: params.direction,
      subject: params.subject || 'GENERAL',
      model: params.model,
      bypassCache: params.bypassCache,
    });

    if (res.cacheHit) cacheHits++;
    translatedParts.push(res.translatedText);
  }

  return {
    translatedContent: translatedParts.join(''),
    totalBlocks,
    cacheHits,
    elapsedMs: Math.max(1, Date.now() - startedAt),
  };
}

const NON_TRANSLATABLE_JSON_KEYS = new Set([
  'id',
  'answer',
  'answerkey',
  'marks',
  'question_type',
  'course',
  'difficulty',
  'medium',
  'question_images',
  'option1_images',
  'option2_images',
  'option3_images',
  'option4_images',
  'explanation_images',
]);

/**
 * Recursively translates string values in a generic JSON file using cache-first lookup.
 */
export async function translateGenericJsonValue(
  value: unknown,
  params: {
    direction: TranslationDirection;
    subject?: string;
    model?: string;
    bypassCache?: boolean;
    counters?: { total: number; cacheHits: number };
    currentKey?: string;
  }
): Promise<unknown> {
  const counters = params.counters || { total: 0, cacheHits: 0 };

  if (typeof value === 'string') {
    const trimmed = value.trim();
    const keyLower = (params.currentKey || '').toLowerCase();
    if (
      !trimmed ||
      NON_TRANSLATABLE_JSON_KEYS.has(keyLower) ||
      /^https?:\/\//i.test(trimmed) ||
      /^\d+(\.\d+)?$/.test(trimmed)
    ) {
      return value;
    }
    counters.total++;
    const res = await translateText({
      text: value,
      direction: params.direction,
      subject: params.subject || 'GENERAL',
      model: params.model,
      bypassCache: params.bypassCache,
    });
    if (res.cacheHit) counters.cacheHits++;
    return res.translatedText;
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value) {
      out.push(await translateGenericJsonValue(item, { ...params, counters }));
    }
    return out;
  }

  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'medium') {
        out[k] = params.direction === 'en-to-gu' ? 'ગુજરાતી' : 'English';
        continue;
      }
      out[k] = await translateGenericJsonValue(v, {
        ...params,
        counters,
        currentKey: k,
      });
    }
    return out;
  }

  return value;
}
