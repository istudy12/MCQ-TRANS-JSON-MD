import { Type } from '@google/genai';
import type {
  BilingualQuestionPair,
  EngineConfig,
  GlossaryTerm,
  OllamaStatus,
  ProcessedChapter,
  QuestionData,
  TranslationDirection,
} from '../types';
import {
  computeQuestionHash,
  normalizeText,
} from './localStore';
import { activeStore as localStore } from './storeProvider';
import {
  cleanJsonFence,
  generateContentSmart,
  normalizeQuestionRecord,
  protectTokens,
  restoreTokens,
  safeParseJsonWithLatexRepair,
  sanitizeMathJaxText,
} from './translationEngine';

export const MANDATORY_NCERT_SYSTEM_PROMPT = `Act as a senior textbook translator and academic editor for GCERT (Gujarat Council of Educational Research and Training), GSEB (Gujarat Secondary and Higher Secondary Education Board), and NCERT for Class 9 to 12 Science and Mathematics (including GUJCET, NEET, and JEE).
Your ONLY goal is to produce 100% accurate, natural, textbook-grade translations between English and Gujarati (EN <-> GU) by following these strict linguistic and academic rules:

1. OFFICIAL TEXTBOOK TERMINOLOGY (શુદ્ધ પાઠ્યપુસ્તક પરિભાષા):
- Always use exact GCERT / GSEB / NCERT Gujarati textbook terms instead of literal Google-style or spoken Gujarati words.
- Standards: Force = બળ (never તાકાત/જોર), Velocity = વેગ, Speed = ઝડપ, Displacement = સ્થાનાંતર (use વિસ્થાપન strictly for chemical displacement reaction = વિસ્થાપન પ્રક્રિયા), Acceleration = પ્રવેગ, Retardation = પ્રતિપ્રવેગ, Momentum = વેગમાન, Impulse = આઘાત, Torque = ટોર્ક / બળની ચાકમાત્રા, Moment of Inertia = જડત્વની ચાકમાત્રા, Electric Charge = વિદ્યુતભાર, Current = વિદ્યુતપ્રવાહ, Potential Difference = વિદ્યુતસ્થિતિમાનનો તફાવત, Thermodynamics = ઉષ્માગતિકી, Equilibrium = સંતુલન, Stoichiometry = તત્વયોગમિતિ, Mole Fraction = મોલ અંશ, Oxidation = ઓક્સિડેશન / ઉપચયન, Reduction = રિડક્શન / અપચયન, Mitosis = સમભાજન, Meiosis = અર્ધીકરણ, Heredity = આનુવંશિકતા, Evolution = ઉદ્વિકાસ, Differentiation = વિકલન, Integration = સંકલન, Matrix = શ્રેણિક, Determinant = નિશ્ચાયક, Probability = સંભાવના.

2. GSEB & GCERT TRANSLITERATION RULE (અંગ્રેજી વૈજ્ઞાનિક શબ્દોનું લિપ્યંતરણ):
- Keep standard Gujarati script transliterations used in GCERT/GSEB textbooks instead of forced unfamiliar Sanskritized words: કેપેસિટર (Capacitor), ડાયોડ (Diode), ટ્રાન્ઝિસ્ટર (Transistor), ફોટોન (Photon), ઇલેક્ટ્રોન (Electron), પ્રોટોન (Proton), ન્યુટ્રોન (Neutron), લિગેન્ડ (Ligand), બફર (Buffer), એન્ઝાઇમ / ઉત્સેચક (Enzyme), હોર્મોન / અંતઃસ્ત્રાવ (Hormone), જનીન (Gene), રંગસૂત્ર (Chromosome), એન્ટ્રોપી (Entropy), એન્થાલ્પી (Enthalpy).

3. NATURAL GUJARATI SENTENCE STRUCTURE & PHRASING (વાક્યરચના):
- Rewrite sentences into natural, formal Gujarati textbook syntax (Subject + Object + Verb) while preserving exact scientific meaning:
  * "Find the value of..." -> "...નું મૂલ્ય શોધો."
  * "Calculate the..." -> "...ની ગણતરી કરો."
  * "Which of the following statements is incorrect?" -> "નીચેનામાંથી કયું વિધાન અસત્ય છે?"
  * "Choose the correct option:" -> "સાચો વિકલ્પ પસંદ કરો:"
  * "Match Column-I with Column-II:" -> "કૉલમ-I ને કૉલમ-II સાથે યોગ્ય રીતે જોડો:"
  * "Assertion (A)" / "Reason (R)" -> "વિધાન (A)" / "કારણ (R)"
  * "Both Assertion and Reason are true and Reason is the correct explanation of Assertion." -> "વિધાન અને કારણ બંને સત્ય છે અને કારણ એ વિધાનની સાચી સમજૂતી છે."
  * "Assertion is true but Reason is false." -> "વિધાન સત્ય છે પરંતુ કારણ અસત્ય છે."
  * "Directly proportional to" -> "...ના સમપ્રમાણમાં" | "Inversely proportional to" -> "...ના વ્યસ્ત પ્રમાણમાં"
  * "At rest" -> "સ્થિર અવસ્થામાં" | "Negligible" -> "અવગણ્ય" | "None of these" -> "આપેલ પૈકી એકપણ નહીં" | "All of the above" -> "આપેલ તમામ"
- For GU -> EN, convert Gujarati academic phrasing back into crisp, standard NCERT English.

4. SYMBOLS, EQUATIONS, UNITS & PLACEHOLDERS PROTECTION:
- Keep ALL mathematical equations ($...$, $$...$$, \\(...\\), \\[...\\]), chemical formulas (\\ce{...}, H2SO4, CO2), SI units (m/s, kg, N, J, V, Ω, Hz, mol), variable names (x, y, A, B, P, Q, R), and system placeholders (__MATH_0__, __TAG_1__) 100% unchanged.
- Never convert English digits (0-9) inside equations, options, or chemical formulas into Gujarati numerals (૦-૯).

5. OUTPUT DISCIPLINE:
- Provide ONLY valid JSON/text matching the exact requested format. Never add conversational remarks, notes, or alternative meanings.`;

export function formatInjectedGlossaryPairs(
  terms: GlossaryTerm[],
  direction: TranslationDirection
): string {
  if (!terms || terms.length === 0) return 'None.';
  return terms
    .slice(0, 35)
    .map((t) =>
      direction === 'en-to-gu'
        ? `- "${t.english_term}" = "${t.gujarati_term}"`
        : `- "${t.gujarati_term}" = "${t.english_term}"`
    )
    .join('\n');
}

export function buildNcertPromptHeader(
  matchedGlossary: GlossaryTerm[],
  direction: TranslationDirection
): string {
  const glossaryBlock = formatInjectedGlossaryPairs(matchedGlossary, direction);
  return `{{INJECTED_GLOSSARY_PAIRS}}:\n${glossaryBlock}`;
}

export function isGeminiKeyAvailable(): boolean {
  const key = (
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    localStore.getSetting('gemini_api_key') ||
    ''
  ).trim();
  return key.length > 0;
}

export function isFailoverEligibleError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted') ||
    msg.includes('api key') ||
    msg.includes('not configured') ||
    msg.includes('fetch failed') ||
    msg.includes('econn') ||
    msg.includes('timeout') ||
    msg.includes('network') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('unavailable')
  );
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  retries = 2,
  baseMs = 450
): Promise<T> {
  let lastErr: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      if (attempt === retries) break;
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('not configured') || msg.includes('invalid api key')) {
        break;
      }
      await sleep(baseMs * Math.pow(2, attempt));
    }
  }
  throw lastErr;
}

export async function testOllamaConnection(customUrl?: string): Promise<OllamaStatus> {
  const cfg = localStore.getEngineConfig();
  const baseUrl = (customUrl || cfg.ollamaUrl || 'http://localhost:11434')
    .trim()
    .replace(/\/+$/, '');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    if (!res.ok) {
      return {
        online: false,
        url: baseUrl,
        models: [],
        hasTranslateGemma: false,
        hasGemma4: false,
        error: `HTTP ${res.status}`,
      };
    }
    const data: any = await res.json();
    const models: string[] = Array.isArray(data?.models)
      ? data.models.map((m: any) => String(m?.name || m?.model || '')).filter(Boolean)
      : [];
    const lowerModels = models.map((m) => m.toLowerCase());
    return {
      online: true,
      url: baseUrl,
      models,
      hasTranslateGemma: lowerModels.some((m) => m.includes('translategemma')),
      hasGemma4: lowerModels.some((m) => m.includes('gemma4')),
    };
  } catch (err: any) {
    return {
      online: false,
      url: baseUrl,
      models: [],
      hasTranslateGemma: false,
      hasGemma4: false,
      error: err?.name === 'AbortError' ? 'Connection timed out' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolveOllamaModel(
  preferred: string,
  status: OllamaStatus,
  fallbackList: string[]
): string {
  if (status.models.length === 0) return preferred;
  const exact = status.models.find(
    (m) => m.toLowerCase() === preferred.toLowerCase() || m.toLowerCase().startsWith(`${preferred.toLowerCase()}:`)
  );
  if (exact) return exact;
  for (const fb of fallbackList) {
    const found = status.models.find((m) => m.toLowerCase().includes(fb));
    if (found) return found;
  }
  return status.models[0];
}

export async function ollamaGenerate(params: {
  url: string;
  model: string;
  system: string;
  prompt: string;
  formatJson?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 90000);
  try {
    const body: Record<string, any> = {
      model: params.model,
      messages: [
        ...(params.system ? [{ role: 'system', content: params.system }] : []),
        { role: 'user', content: params.prompt },
      ],
      stream: false,
      options: {
        temperature: 0.1,
      },
    };
    if (params.formatJson) {
      body.format = 'json';
    }
    const res = await fetch(`${params.url.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Ollama error (${res.status}): ${text || res.statusText}`);
    }
    const data: any = await res.json();
    const output = String(data?.message?.content || data?.response || '').trim();
    if (!output) {
      throw new Error('Ollama returned empty response.');
    }
    return output;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Translates an ordered array of masked segments using Ollama (translategemma friendly)
 * with delimited text blocks <<<SEG_0>>> ... <<<END_0>>> so pure translation models never corrupt JSON syntax.
 */
async function ollamaTranslateSegmentsDelimited(params: {
  segments: string[];
  direction: TranslationDirection;
  subject: string;
  matchedGlossary: GlossaryTerm[];
  cfg: EngineConfig;
  ollamaStatus: OllamaStatus;
}): Promise<{ translations: string[]; modelUsed: string }> {
  const model = resolveOllamaModel(
    params.cfg.ollamaTranslateModel || 'translategemma:4b',
    params.ollamaStatus,
    ['translategemma:4b', 'translategemma', 'gemma4', 'gemma']
  );

  const directionLabel =
    params.direction === 'en-to-gu'
      ? 'English to official NCERT/GCERT Gujarati (ગુજરાતી)'
      : 'Gujarati (ગુજરાતી) to official NCERT/GCERT English';

  const system = `${MANDATORY_NCERT_SYSTEM_PROMPT}\n${buildNcertPromptHeader(
    params.matchedGlossary,
    params.direction
  )}`;

  const packedBlocks = params.segments
    .map((seg, i) => `<<<SEG_${i}>>>\n${seg}\n<<<END_${i}>>>`)
    .join('\n\n');

  const prompt = `Translate each segment below from ${directionLabel} (Subject: ${params.subject}).
Keep every delimiter tag <<<SEG_i>>> and <<<END_i>>> EXACTLY unchanged. Keep every __MATH_x__ and __TAG_x__ token untouched. Output ONLY the translated blocks.

${packedBlocks}`;

  const raw = await ollamaGenerate({
    url: params.cfg.ollamaUrl,
    model,
    system,
    prompt,
    formatJson: false,
  });

  const translations: string[] = [];
  let missingCount = 0;
  for (let i = 0; i < params.segments.length; i++) {
    const regex = new RegExp(`<<<SEG_${i}>>>([\\s\\S]*?)<<<END_${i}>>>`, 'i');
    const match = raw.match(regex);
    if (match && match[1].trim()) {
      translations.push(match[1].trim());
    } else {
      missingCount++;
      translations.push('');
    }
  }

  // Fallback for single-segment or slightly missing delimiters
  if (params.segments.length === 1 && !translations[0]) {
    translations[0] = raw
      .replace(/<<<SEG_\d+>>>/gi, '')
      .replace(/<<<END_\d+>>>/gi, '')
      .trim();
  } else if (missingCount > 0) {
    for (let i = 0; i < params.segments.length; i++) {
      if (!translations[i]) {
        const single = await ollamaGenerate({
          url: params.cfg.ollamaUrl,
          model,
          system,
          prompt: `Translate accurately from ${directionLabel}. Keep __MATH_x__ and __TAG_x__ tokens untouched. Return ONLY the translated text.\n\n${params.segments[i]}`,
          formatJson: false,
        });
        translations[i] = single.trim();
      }
    }
  }

  return { translations, modelUsed: `ollama/${model}` };
}

/**
 * Single-text hybrid router supporting executionMode & auto-failover.
 */
export async function routeTextHybrid(params: {
  maskedText: string;
  direction: TranslationDirection;
  subject: string;
  matchedGlossary: GlossaryTerm[];
  model?: string;
}): Promise<{
  translatedText: string;
  extractedTerms: Array<{ english: string; gujarati: string }>;
  provider: 'gemini-api' | 'ollama';
  modelUsed: string;
}> {
  const cfg = localStore.getEngineConfig();
  const directionLabel =
    params.direction === 'en-to-gu'
      ? 'English to standard academic Gujarati (ગુજરાતી)'
      : 'Gujarati (ગુજરાતી) to standard academic English';
  const glossarySection = buildNcertPromptHeader(params.matchedGlossary, params.direction);

  const runGemini = async () => {
    const { response, modelUsed } = await withExponentialBackoff(() =>
      generateContentSmart({
        model: params.model,
        contents: `Translate the following NCERT/GCERT NEET/JEE text from ${directionLabel}.
Subject: ${params.subject}

${glossarySection}

STRICT RULES:
1. Keep ALL placeholders like __MATH_0__, __TAG_1__ EXACTLY unchanged.
2. Preserve units, numbers, and scientific logic.
3. Extract up to 8 key technical NCERT EN-GU term pairs.

Text to translate:
${params.maskedText}`,
        config: {
          systemInstruction: MANDATORY_NCERT_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translatedText: { type: Type.STRING },
              extractedTerms: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    english: { type: Type.STRING },
                    gujarati: { type: Type.STRING },
                  },
                  required: ['english', 'gujarati'],
                },
              },
            },
            required: ['translatedText', 'extractedTerms'],
          },
        },
      })
    );
    const rawText = response.text;
    if (!rawText) throw new Error('Empty response received from Gemini API.');
    const parsed = safeParseJsonWithLatexRepair<any>(rawText);
    return {
      translatedText: String(parsed.translatedText || ''),
      extractedTerms: Array.isArray(parsed.extractedTerms) ? parsed.extractedTerms : [],
      provider: 'gemini-api' as const,
      modelUsed,
    };
  };

  const runOllama = async () => {
    const status = await testOllamaConnection(cfg.ollamaUrl);
    if (!status.online) {
      throw new Error(`Local Ollama (${cfg.ollamaUrl}) is offline: ${status.error || 'unreachable'}`);
    }
    const { translations, modelUsed } = await ollamaTranslateSegmentsDelimited({
      segments: [params.maskedText],
      direction: params.direction,
      subject: params.subject,
      matchedGlossary: params.matchedGlossary,
      cfg,
      ollamaStatus: status,
    });
    return {
      translatedText: translations[0] || params.maskedText,
      extractedTerms: [],
      provider: 'ollama' as const,
      modelUsed,
    };
  };

  if (cfg.executionMode === 'local-only') {
    return runOllama();
  }

  if (cfg.executionMode === 'cloud-only') {
    return runGemini();
  }

  // 'smart-fallback' or 'hybrid-parallel': try Gemini if key present, else Ollama
  if (!isGeminiKeyAvailable()) {
    return runOllama();
  }

  try {
    return await runGemini();
  } catch (err: any) {
    if (isFailoverEligibleError(err)) {
      const ollamaStatus = await testOllamaConnection(cfg.ollamaUrl);
      if (ollamaStatus.online) {
        return runOllama();
      }
    }
    throw err;
  }
}

// ============================================================================
// High-Throughput 10-MCQ Batch Packing + Pre-Batch Deduplication + Checkpoints
// ============================================================================

export interface ActiveBatchController {
  batchId: number;
  paused: boolean;
  running: boolean;
  startedAt: number;
}

export const activeBatchControllers = new Map<number, ActiveBatchController>();

const TRANSLATABLE_FIELDS = [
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

type TranslatableField = (typeof TRANSLATABLE_FIELDS)[number];

interface UniqueFieldTask {
  normKey: string;
  rawText: string;
  maskedText: string;
  tokens: Map<string, string>;
}

function getFieldValue(q: QuestionData, field: TranslatableField): string {
  switch (field) {
    case 'question':
      return q.question || q.originalText || '';
    case 'Explanation':
      return q.Explanation || q.explanation || '';
    case 'practice':
      return q.practice || q.ncertTopic || '';
    default:
      return String((q as any)[field] || '');
  }
}

function applyTranslatedQuestionFields(
  source: QuestionData,
  resolved: Record<TranslatableField, string>,
  direction: TranslationDirection,
  allCached: boolean
): QuestionData {
  const targetMedium = direction === 'en-to-gu' ? 'ગુજરાતી' : 'English';
  const qText = sanitizeMathJaxText(resolved.question || source.question);
  const o1 = sanitizeMathJaxText(resolved.option1 || source.option1);
  const o2 = sanitizeMathJaxText(resolved.option2 || source.option2);
  const o3 = sanitizeMathJaxText(resolved.option3 || source.option3);
  const o4 = sanitizeMathJaxText(resolved.option4 || source.option4);
  const expText = sanitizeMathJaxText(resolved.Explanation || source.Explanation);
  return {
    ...source,
    question: qText,
    option1: o1,
    option2: o2,
    option3: o3,
    option4: o4,
    Explanation: expText,
    explanation: expText,
    chapter: resolved.chapter || source.chapter,
    practice: resolved.practice || source.practice,
    subtopic: resolved.subtopic || source.subtopic,
    ncertTopic: resolved.practice || resolved.subtopic || source.ncertTopic || '',
    medium: targetMedium,
    originalText: `${qText}\n(1) ${o1}\n(2) ${o2}\n(3) ${o3}\n(4) ${o4}`,
    cacheHit: allCached,
  };
}

/**
 * Translates an array of MCQs using Pre-Batch Deduplication, 10-MCQ Chunk Packing,
 * 70/30 Gemini + Ollama Dual-Lane Parallel Workers, and 5-MCQ SQLite Checkpoints.
 */
export async function translateMcqsHybridBatch(params: {
  questions: QuestionData[];
  direction: TranslationDirection;
  subject: string;
  batchId?: number;
  startIndex?: number;
  initialResolvedQuestions?: QuestionData[];
  initialBilingualPairs?: BilingualQuestionPair[];
  initialCacheHits?: number;
  initialGeminiHits?: number;
  initialOllamaHits?: number;
  model?: string;
  bypassCache?: boolean;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
  controller?: ActiveBatchController;
}): Promise<{
  questions: QuestionData[];
  bilingualPairs: BilingualQuestionPair[];
  cacheHits: number;
  geminiHits: number;
  ollamaHits: number;
  activeEngines: string;
  paused: boolean;
}> {
  const cfg = localStore.getEngineConfig();
  const totalCount = params.questions.length;
  const startIndex = Math.max(0, params.startIndex || 0);
  const translatedList: QuestionData[] = [...(params.initialResolvedQuestions || [])];
  const bilingualPairs: BilingualQuestionPair[] = [...(params.initialBilingualPairs || [])];
  let cacheHits = params.initialCacheHits || 0;
  let geminiHits = params.initialGeminiHits || 0;
  let ollamaHits = params.initialOllamaHits || 0;

  if (startIndex >= totalCount) {
    return {
      questions: translatedList,
      bilingualPairs,
      cacheHits,
      geminiHits,
      ollamaHits,
      activeEngines: 'Cache',
      paused: false,
    };
  }

  const remainingQuestions = params.questions.slice(startIndex);
  const resolvedSegmentCache = new Map<string, string>();
  const dedupTasksMap = new Map<string, UniqueFieldTask>();
  let totalFieldOps = 0;

  // Step 1: Tier 1 Instant Cache (<2ms) + Pre-Batch Deduplication across remaining MCQs
  for (const q of remainingQuestions) {
    const qSubj = (q.subjectname || params.subject || 'GENERAL').toUpperCase();
    for (const field of TRANSLATABLE_FIELDS) {
      const raw = getFieldValue(q, field).trim();
      if (!raw) continue;
      totalFieldOps++;
      const dedupKey = `${qSubj}::${normalizeText(raw)}`;
      if (resolvedSegmentCache.has(dedupKey)) {
        cacheHits++;
        continue;
      }
      if (!params.bypassCache) {
        const exactGlossary = localStore.lookupExactGlossary(raw, params.direction, qSubj);
        if (exactGlossary) {
          resolvedSegmentCache.set(
            dedupKey,
            params.direction === 'en-to-gu'
              ? exactGlossary.gujarati_term
              : exactGlossary.english_term
          );
          cacheHits++;
          continue;
        }
        const memHit = await localStore.lookupTranslationMemory(raw, params.direction, qSubj);
        if (memHit) {
          resolvedSegmentCache.set(dedupKey, memHit.translated_text);
          cacheHits++;
          continue;
        }
      }
      if (!dedupTasksMap.has(dedupKey)) {
        const { masked, tokens } = protectTokens(raw);
        dedupTasksMap.set(dedupKey, {
          normKey: dedupKey,
          rawText: raw,
          maskedText: masked,
          tokens,
        });
      }
    }
  }

  // Step 2: Pack unseen questions into chunks of `cfg.chunkSize` (default 10)
  // while tracking unseen segments per chunk so repeated Assertion-Reason strings execute ONLY ONCE.
  const remainingUnseen = Array.from(dedupTasksMap.values());
  const segmentChunkSize = Math.max(8, cfg.chunkSize * 5); // ~50 unseen unique fields (~10 MCQs worth) per API batch call
  const workChunks: UniqueFieldTask[][] = [];
  for (let i = 0; i < remainingUnseen.length; i += segmentChunkSize) {
    workChunks.push(remainingUnseen.slice(i, i + segmentChunkSize));
  }

  const hasGemini = isGeminiKeyAvailable();
  const ollamaStatus =
    cfg.executionMode === 'cloud-only'
      ? ({
          online: false,
          url: cfg.ollamaUrl,
          models: [],
          hasTranslateGemma: false,
          hasGemma4: false,
        } as OllamaStatus)
      : await testOllamaConnection(cfg.ollamaUrl);

  const canUseGemini = hasGemini && cfg.executionMode !== 'local-only';
  const canUseOllama = ollamaStatus.online && cfg.executionMode !== 'cloud-only';

  if (workChunks.length > 0 && !canUseGemini && !canUseOllama) {
    throw new Error(
      cfg.executionMode === 'local-only'
        ? `100% Offline mode selected, but Local Ollama is unreachable at ${cfg.ollamaUrl}.`
        : 'Neither Gemini API key nor Local Ollama is available for uncached segments.'
    );
  }

  const usedEngines = new Set<string>();
  const directionLabel =
    params.direction === 'en-to-gu'
      ? 'English to official NCERT/GCERT Gujarati (ગુજરાતી)'
      : 'Gujarati (ગુજરાતી) to official NCERT/GCERT English';

  const translateChunkWithGemini = async (chunk: UniqueFieldTask[]) => {
    const matchedGlossary = localStore.findMatchingGlossaryTerms(
      chunk.map((c) => c.rawText).join(' '),
      params.direction,
      params.subject,
      35
    );
    const inputMap: Record<string, string> = {};
    chunk.forEach((t, idx) => {
      inputMap[`s${idx}`] = t.maskedText;
    });

    const { response, modelUsed } = await withExponentialBackoff(() =>
      generateContentSmart({
        model: params.model,
        contents: `Translate ALL string values in this JSON object from ${directionLabel}.
Subject: ${params.subject}
${buildNcertPromptHeader(matchedGlossary, params.direction)}

STRICT RULES:
- Return ONLY a JSON object with the exact same keys ("s0", "s1", ...).
- Keep ALL __MATH_x__ and __TAG_x__ placeholders EXACTLY unchanged.

Input JSON:
${JSON.stringify(inputMap)}`,
        config: {
          systemInstruction: MANDATORY_NCERT_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
        },
      })
    );

    const parsed = safeParseJsonWithLatexRepair<any>(response.text || '{}');
    usedEngines.add(`Gemini (${modelUsed})`);
    geminiHits += chunk.length;

    for (let idx = 0; idx < chunk.length; idx++) {
      const task = chunk[idx];
      const translatedMasked = String(parsed[`s${idx}`] ?? parsed[idx] ?? task.maskedText);
      const restored = restoreTokens(translatedMasked, task.tokens).trim();
      resolvedSegmentCache.set(task.normKey, restored);
      const subj = task.normKey.split('::')[0] || params.subject;
      await localStore.saveTranslationMemory({
        source_text: task.rawText,
        translated_text: restored,
        direction: params.direction,
        subject: subj,
        provider: 'gemini-api',
        model: modelUsed,
      });
    }
  };

  const translateChunkWithOllama = async (chunk: UniqueFieldTask[]) => {
    const matchedGlossary = localStore.findMatchingGlossaryTerms(
      chunk.map((c) => c.rawText).join(' '),
      params.direction,
      params.subject,
      25
    );
    // Sub-batch into manageable 12-segment blocks for local Ollama accuracy
    for (let i = 0; i < chunk.length; i += 12) {
      const slice = chunk.slice(i, i + 12);
      const { translations, modelUsed } = await ollamaTranslateSegmentsDelimited({
        segments: slice.map((s) => s.maskedText),
        direction: params.direction,
        subject: params.subject,
        matchedGlossary,
        cfg,
        ollamaStatus,
      });
      usedEngines.add(modelUsed);
      ollamaHits += slice.length;

      for (let idx = 0; idx < slice.length; idx++) {
        const task = slice[idx];
        const restored = restoreTokens(translations[idx] || task.maskedText, task.tokens).trim();
        resolvedSegmentCache.set(task.normKey, restored);
        const subj = task.normKey.split('::')[0] || params.subject;
        await localStore.saveTranslationMemory({
          source_text: task.rawText,
          translated_text: restored,
          direction: params.direction,
          subject: subj,
          provider: 'ollama',
          model: modelUsed,
        });
      }
    }
  };

  // Step 3: Execute chunks across Dual-Lane Parallel Workers (e.g. 70% Gemini / 30% Ollama in hybrid-parallel)
  if (workChunks.length > 0) {
    let nextChunkIdx = 0;
    const workerCount = Math.min(cfg.parallelWorkers, workChunks.length);

    const runWorker = async (workerIndex: number) => {
      // In hybrid-parallel with >=3 workers, roughly 70% prefer Gemini, 30% prefer Ollama
      const preferOllama =
        cfg.executionMode === 'local-only' ||
        (cfg.executionMode === 'hybrid-parallel' &&
          canUseOllama &&
          (!canUseGemini || (workerIndex % 10 >= 7 || (workerCount >= 2 && workerIndex === workerCount - 1))));

      while (true) {
        if (params.controller?.paused) break;
        const myIdx = nextChunkIdx++;
        if (myIdx >= workChunks.length) break;
        const chunk = workChunks[myIdx];

        try {
          if (preferOllama && canUseOllama) {
            try {
              await translateChunkWithOllama(chunk);
            } catch (err) {
              if (canUseGemini) {
                await translateChunkWithGemini(chunk);
              } else {
                throw err;
              }
            }
          } else if (canUseGemini) {
            try {
              await translateChunkWithGemini(chunk);
            } catch (err) {
              if (cfg.executionMode !== 'cloud-only' && canUseOllama && isFailoverEligibleError(err)) {
                await translateChunkWithOllama(chunk);
              } else {
                throw err;
              }
            }
          } else {
            await translateChunkWithOllama(chunk);
          }
        } catch (err) {
          throw err;
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, (_, wIdx) => runWorker(wIdx)));
  }

  // Step 4: Assemble remaining MCQs + Persist mcq_solutions & Save 5-MCQ SQLite Checkpoints
  const activeEnginesStr =
    usedEngines.size > 0
      ? Array.from(usedEngines).join(' + ')
      : totalCount > 0
        ? 'Local SQLite Cache'
        : '';

  let wasPaused = Boolean(params.controller?.paused);

  for (let i = 0; i < remainingQuestions.length; i++) {
    if (params.controller?.paused) {
      wasPaused = true;
      break;
    }

    const q = remainingQuestions[i];
    const qSubj = (q.subjectname || params.subject || 'GENERAL').toUpperCase();
    const resolvedMap = {} as Record<TranslatableField, string>;
    let allFieldsResolved = true;

    for (const field of TRANSLATABLE_FIELDS) {
      const raw = getFieldValue(q, field).trim();
      if (!raw) {
        resolvedMap[field] = '';
        continue;
      }
      const key = `${qSubj}::${normalizeText(raw)}`;
      const cachedVal = resolvedSegmentCache.get(key);
      if (cachedVal !== undefined) {
        resolvedMap[field] = cachedVal;
      } else {
        resolvedMap[field] = raw;
        allFieldsResolved = false;
      }
    }

    const translatedQ = applyTranslatedQuestionFields(
      q,
      resolvedMap,
      params.direction,
      allFieldsResolved && remainingUnseen.length === 0
    );
    translatedList.push(translatedQ);
    bilingualPairs.push({
      en: params.direction === 'gu-to-en' ? translatedQ : q,
      gu: params.direction === 'en-to-gu' ? translatedQ : q,
    });

    await localStore.saveMcqSolution({
      questionHash: computeQuestionHash(q),
      enQuestion: params.direction === 'gu-to-en' ? translatedQ : q,
      guQuestion: params.direction === 'en-to-gu' ? translatedQ : q,
      primaryQuestion: translatedQ,
      courseId: params.courseId ?? null,
      subjectId: params.subjectId ?? null,
      chapterId: params.chapterId ?? null,
      courseName: params.courseName || q.course || '',
    });

    const processedNow = startIndex + i + 1;
    // Save checkpoint every 5 MCQs (or on final item)
    if (params.batchId && (processedNow % 5 === 0 || processedNow === totalCount)) {
      const currentBatch = await localStore.getMcqBatchById(params.batchId);
      if (currentBatch) {
        await localStore.updateMcqBatchCheckpoint(params.batchId, {
          status: processedNow === totalCount ? 'completed' : 'running',
          processed_count: processedNow,
          total_count: totalCount,
          total_questions: translatedList.length,
          cache_hits: cacheHits,
          gemini_hits: geminiHits,
          ollama_hits: ollamaHits,
          active_engines: activeEnginesStr,
          payload: {
            ...currentBatch.payload_json,
            questions: translatedList,
            bilingualPairs,
            cacheHits,
            geminiHits,
            ollamaHits,
            activeEngines: activeEnginesStr,
            processedCount: processedNow,
            totalCount,
          },
        });
      }
    }
  }

  return {
    questions: translatedList,
    bilingualPairs,
    cacheHits,
    geminiHits,
    ollamaHits,
    activeEngines: activeEnginesStr,
    paused: wasPaused,
  };
}

/**
 * Solves (and optionally translates) raw MCQs in packed 10-MCQ chunks across
 * Gemini / Local Ollama gemma4:e4b with 5-MCQ SQLite checkpoints.
 */
export async function solveMcqsHybridBatch(params: {
  sourceText: string;
  mode: 'solve' | 'solve-and-translate';
  direction: TranslationDirection;
  subject: string;
  chapterName: string;
  courseName?: string;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  model?: string;
  batchId: number;
  startIndex?: number;
  initialResolvedQuestions?: QuestionData[];
  initialBilingualPairs?: BilingualQuestionPair[];
  initialCacheHits?: number;
  initialGeminiHits?: number;
  initialOllamaHits?: number;
  controller?: ActiveBatchController;
}): Promise<{
  questions: QuestionData[];
  bilingualPairs: BilingualQuestionPair[];
  cacheHits: number;
  geminiHits: number;
  ollamaHits: number;
  activeEngines: string;
  paused: boolean;
}> {
  const cfg = localStore.getEngineConfig();
  const segments = splitMarkdownIntoMcqSegments(params.sourceText);
  const totalSegments = Math.max(1, segments.length);
  const startIndex = Math.max(0, params.startIndex || 0);

  const solvedList: QuestionData[] = [...(params.initialResolvedQuestions || [])];
  const bilingualPairs: BilingualQuestionPair[] = [...(params.initialBilingualPairs || [])];
  const cacheHits = params.initialCacheHits || 0;
  let geminiHits = params.initialGeminiHits || 0;
  let ollamaHits = params.initialOllamaHits || 0;

  if (startIndex >= totalSegments) {
    return {
      questions: solvedList,
      bilingualPairs,
      cacheHits,
      geminiHits,
      ollamaHits,
      activeEngines: 'Cache',
      paused: false,
    };
  }

  const remainingSegments = segments.slice(startIndex);
  const chunkSize = Math.max(1, Math.min(cfg.chunkSize || 10, 10));
  const chunks: Array<{ startOffset: number; items: string[] }> = [];
  for (let i = 0; i < remainingSegments.length; i += chunkSize) {
    chunks.push({
      startOffset: startIndex + i,
      items: remainingSegments.slice(i, i + chunkSize),
    });
  }

  const hasGemini = isGeminiKeyAvailable();
  const ollamaStatus =
    cfg.executionMode === 'cloud-only'
      ? ({
          online: false,
          url: cfg.ollamaUrl,
          models: [],
          hasTranslateGemma: false,
          hasGemma4: false,
        } as OllamaStatus)
      : await testOllamaConnection(cfg.ollamaUrl);

  const canUseGemini = hasGemini && cfg.executionMode !== 'local-only';
  const canUseOllama = ollamaStatus.online && cfg.executionMode !== 'cloud-only';

  if (!canUseGemini && !canUseOllama) {
    throw new Error('Neither Gemini API key nor Local Ollama is available to solve MCQs.');
  }

  const usedEngines = new Set<string>();
  const mcqSolveItemSchema = {
    type: Type.OBJECT,
    properties: {
      id: { type: Type.STRING },
      question: { type: Type.STRING },
      question_images: { type: Type.ARRAY, items: { type: Type.STRING } },
      option1: { type: Type.STRING },
      option2: { type: Type.STRING },
      option3: { type: Type.STRING },
      option4: { type: Type.STRING },
      Answer: { type: Type.STRING },
      Explanation: { type: Type.STRING },
      difficulty: { type: Type.STRING },
      chapter: { type: Type.STRING },
      practice: { type: Type.STRING },
      subtopic: { type: Type.STRING },
      subjectname: { type: Type.STRING },
      category: { type: Type.STRING },
      medium: { type: Type.STRING },
    },
    required: ['question', 'option1', 'option2', 'option3', 'option4', 'Answer', 'Explanation'],
  };

  const solveChunk = async (
    chunkItems: string[],
    engine: 'gemini' | 'ollama'
  ): Promise<QuestionData[]> => {
    const combinedText = chunkItems.join('\n\n---\n\n');
    const matchedGlossary = localStore.findMatchingGlossaryTerms(
      combinedText,
      params.direction,
      params.subject,
      30
    );
    const targetLang =
      params.mode === 'solve-and-translate'
        ? params.direction === 'en-to-gu'
          ? 'English'
          : 'ગુજરાતી'
        : params.direction === 'gu-to-en'
          ? 'English'
          : 'ગુજરાતી';

    const promptBody = `Solve EVERY MCQ below accurately as an NCERT/GCERT NEET/JEE Subject Matter Expert.
Chapter: ${params.chapterName}, Subject: ${params.subject}
${buildNcertPromptHeader(matchedGlossary, params.direction)}
Output Mode: ${params.mode} (Output EVERY field in ${targetLang}; translate source text cleanly if it is in another language)

STRICT RULES:
- Return a JSON array with one object per MCQ matching fields:
  id, question, question_images (preserve any image URLs from ![]() tags), option1, option2, option3, option4, Answer ("1"|"2"|"3"|"4"), Explanation (step-by-step with LaTeX $...$), difficulty ("Easy"|"Medium"|"Hard"), chapter, practice, subtopic, subjectname, category ("Numerical"|"Conceptual"|"Assertion-Reason"), medium ("${targetLang}").
- Use $\\ce{...}$ ONLY for chemistry formulas/reactions, NEVER for physics symbols like $V_0$ or $p\\text{-}n$.
- Escape ALL backslashes inside JSON strings (e.g. \\\\frac, \\\\tau, \\\\lambda, \\\\ce{H2O}).
- Output ONLY valid JSON array.

INPUT MCQs:
${combinedText}`;

    const runSingleCall = async () => {
      if (engine === 'gemini') {
        const { response, modelUsed } = await withExponentialBackoff(() =>
          generateContentSmart({
            model: params.model,
            contents: promptBody,
            config: {
              systemInstruction: MANDATORY_NCERT_SYSTEM_PROMPT,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: mcqSolveItemSchema,
              },
            },
          })
        );
        usedEngines.add(`Gemini (${modelUsed})`);
        geminiHits += chunkItems.length;
        const arr = safeParseJsonWithLatexRepair<any>(response.text || '[]');
        return Array.isArray(arr)
          ? arr.map((q, idx) => normalizeQuestionRecord(q, idx, params.chapterName))
          : [];
      } else {
        const solveModel = resolveOllamaModel(
          cfg.ollamaSolveModel || 'gemma4:e4b',
          ollamaStatus,
          ['gemma4', 'translategemma:4b', 'translategemma', 'gemma']
        );
        const raw = await ollamaGenerate({
          url: cfg.ollamaUrl,
          model: solveModel,
          system: MANDATORY_NCERT_SYSTEM_PROMPT,
          prompt: promptBody,
          formatJson: true,
          timeoutMs: 120000,
        });
        usedEngines.add(`ollama/${solveModel}`);
        ollamaHits += chunkItems.length;
        const parsed = safeParseJsonWithLatexRepair<any>(raw);
        const arr = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.questions)
            ? parsed.questions
            : [parsed];
        return arr.map((q: any, idx: number) => normalizeQuestionRecord(q, idx, params.chapterName));
      }
    };

    try {
      return await runSingleCall();
    } catch (chunkErr: any) {
      // Auto-split large chunks on JSON syntax / truncation errors so bulk jobs never halt on 1 tricky item
      const msg = String(chunkErr?.message || chunkErr || '').toLowerCase();
      const isParseOrTruncation =
        msg.includes('json') ||
        msg.includes('unexpected token') ||
        msg.includes('escaped character') ||
        msg.includes('unterminated');
      if (isParseOrTruncation && chunkItems.length > 1) {
        const mid = Math.ceil(chunkItems.length / 2);
        const left = await solveChunk(chunkItems.slice(0, mid), engine);
        const right = await solveChunk(chunkItems.slice(mid), engine);
        return [...left, ...right];
      }
      throw chunkErr;
    }
  };

  let wasPaused = false;
  // Execute chunks sequentially or in controlled worker slots to maintain strict question order checkpoints
  let nextIdx = 0;
  const chunkResults = new Array<QuestionData[]>(chunks.length);
  const workerCount = Math.min(cfg.parallelWorkers, chunks.length);

  const runWorker = async (workerIndex: number) => {
    const preferOllama =
      cfg.executionMode === 'local-only' ||
      (cfg.executionMode === 'hybrid-parallel' &&
        canUseOllama &&
        (!canUseGemini || (workerIndex % 10 >= 7 || (workerCount >= 2 && workerIndex === workerCount - 1))));

    while (true) {
      if (params.controller?.paused) {
        wasPaused = true;
        break;
      }
      const cIdx = nextIdx++;
      if (cIdx >= chunks.length) break;
      const c = chunks[cIdx];

      if (preferOllama && canUseOllama) {
        try {
          chunkResults[cIdx] = await solveChunk(c.items, 'ollama');
        } catch (err) {
          if (canUseGemini) {
            chunkResults[cIdx] = await solveChunk(c.items, 'gemini');
          } else {
            throw err;
          }
        }
      } else if (canUseGemini) {
        try {
          chunkResults[cIdx] = await solveChunk(c.items, 'gemini');
        } catch (err) {
          if (cfg.executionMode !== 'cloud-only' && canUseOllama && isFailoverEligibleError(err)) {
            chunkResults[cIdx] = await solveChunk(c.items, 'ollama');
          } else {
            throw err;
          }
        }
      } else {
        chunkResults[cIdx] = await solveChunk(c.items, 'ollama');
      }

      // Flush contiguous finished chunks to SQLite checkpoint every >= 5 MCQs
      let flushedUpTo = startIndex;
      const orderedQuestions: QuestionData[] = [...(params.initialResolvedQuestions || [])];
      for (let k = 0; k < chunks.length; k++) {
        if (!chunkResults[k]) break;
        orderedQuestions.push(...chunkResults[k]);
        flushedUpTo = Math.min(totalSegments, chunks[k].startOffset + chunks[k].items.length);
      }

      if (
        orderedQuestions.length > solvedList.length &&
        (flushedUpTo % 5 === 0 || flushedUpTo >= totalSegments || orderedQuestions.length - solvedList.length >= 5)
      ) {
        const currentBatch = await localStore.getMcqBatchById(params.batchId);
        if (currentBatch) {
          const activeEnginesStr = Array.from(usedEngines).join(' + ');
          await localStore.updateMcqBatchCheckpoint(params.batchId, {
            status: flushedUpTo >= totalSegments ? 'completed' : 'running',
            processed_count: flushedUpTo,
            total_count: totalSegments,
            total_questions: orderedQuestions.length,
            cache_hits: cacheHits,
            gemini_hits: geminiHits,
            ollama_hits: ollamaHits,
            active_engines: activeEnginesStr,
            payload: {
              ...currentBatch.payload_json,
              questions: orderedQuestions,
              geminiHits,
              ollamaHits,
              activeEngines: activeEnginesStr,
              processedCount: flushedUpTo,
              totalCount: totalSegments,
            },
          });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)));

  const finalQuestions: QuestionData[] = [...(params.initialResolvedQuestions || [])];
  for (const res of chunkResults) {
    if (res) finalQuestions.push(...res);
  }
  // Normalize sequential IDs & persist to mcq_solutions
  for (let idx = 0; idx < finalQuestions.length; idx++) {
    const q = finalQuestions[idx];
    q.id = String(idx + 1);
    await localStore.saveMcqSolution({
      questionHash: computeQuestionHash(q),
      enQuestion: q.medium === 'English' ? q : null,
      guQuestion: q.medium === 'ગુજરાતી' ? q : null,
      primaryQuestion: q,
      courseId: params.courseId ?? null,
      subjectId: params.subjectId ?? null,
      chapterId: params.chapterId ?? null,
      courseName: params.courseName || q.course || '',
    });
  }

  // If mode === 'solve-and-translate', also translate each solved question to pair medium
  let finalPairs: BilingualQuestionPair[] = [...bilingualPairs];
  let extraCacheHits = cacheHits;
  if (params.mode === 'solve-and-translate' && !wasPaused && finalQuestions.length > 0) {
    const startTransIdx = bilingualPairs.length;
    if (startTransIdx < finalQuestions.length) {
      const targetDir = params.direction;
      const transRes = await translateMcqsHybridBatch({
        questions: finalQuestions,
        direction: targetDir,
        subject: params.subject,
        batchId: params.batchId,
        startIndex: startTransIdx,
        initialResolvedQuestions: bilingualPairs.map((p) =>
          targetDir === 'en-to-gu' ? p.gu : p.en
        ),
        initialBilingualPairs: bilingualPairs,
        initialCacheHits: extraCacheHits,
        initialGeminiHits: geminiHits,
        initialOllamaHits: ollamaHits,
        model: params.model,
        courseId: params.courseId,
        subjectId: params.subjectId,
        chapterId: params.chapterId,
        courseName: params.courseName,
        controller: params.controller,
      });
      extraCacheHits = transRes.cacheHits;
      geminiHits = transRes.geminiHits;
      ollamaHits = transRes.ollamaHits;
      finalPairs = transRes.bilingualPairs;
      transRes.questions.forEach((tq, idx) => {
        if (targetDir === 'en-to-gu') {
          // Keep finalQuestions in target medium if bilingual pair generated
          finalQuestions[idx] = tq;
        }
      });
    }
  } else {
    finalPairs = finalQuestions.map((q) => ({ en: q, gu: q }));
  }

  return {
    questions: finalQuestions,
    bilingualPairs: finalPairs,
    cacheHits: extraCacheHits,
    geminiHits,
    ollamaHits,
    activeEngines: Array.from(usedEngines).join(' + ') || 'Hybrid Engine',
    paused: wasPaused,
  };
}

/**
 * Splits markdown / plain text into per-question segments (supporting **Q1.** / Q.1 / Q1) / 1. / ---).
 */
export function splitMarkdownIntoMcqSegments(raw: string): string[] {
  const isHeadingOnly = (block: string): boolean => {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => Boolean(l) && !/^---+$/.test(l));
    if (lines.length === 0) return true;
    const hasMcqMarker = /(?:^|\n)\s*(?:\*{0,2}(?:Q(?:uestion)?\.?\s*\d+|\d+\s*[.)])|\([A-D1-4]\))/im.test(
      block
    );
    if (hasMcqMarker) return false;
    return lines.every((l) => /^#{1,6}\s+/.test(l) || /^\*\*[^*]{2,80}\*\*$/.test(l));
  };

  let trimmed = raw.trim();
  if (!trimmed) return [];

  let rawParts: string[] = [];
  if (/^##\s*Question\s+\d+/im.test(trimmed)) {
    rawParts = trimmed.split(/(?=(?:^|\r?\n)##\s*Question\s+\d+\b)/i);
  } else if (/\r?\n\s*---+\s*\r?\n/.test(trimmed)) {
    rawParts = trimmed.split(/\r?\n\s*---+\s*\r?\n/);
  } else {
    rawParts = trimmed.split(
      /(?=(?:^|\n)\s*(?:\*{0,2}(?:Q(?:uestion)?\.?\s*\d+|\d+\s*[.)])|#{1,3}\s+(?:Practice|Topic|Section|Chapter|Chp?ter)\b))/im
    );
  }

  const segments: string[] = [];
  let pendingHeading = '';
  for (const part of rawParts) {
    const clean = part.trim();
    if (!clean || /^---+$/.test(clean)) continue;
    if (isHeadingOnly(clean)) {
      const headingText = clean.replace(/^#{1,6}\s*/gm, '').trim();
      pendingHeading = pendingHeading ? `${pendingHeading} | ${headingText}` : headingText;
      continue;
    }
    const finalSeg = pendingHeading ? `[Section/Practice Context: ${pendingHeading}]\n${clean}` : clean;
    pendingHeading = '';
    segments.push(finalSeg);
  }

  return segments;
}

export function launchBackgroundBatchJob(batchId: number): void {
  const existing = activeBatchControllers.get(batchId);
  if (existing?.running) return;

  const controller: ActiveBatchController = {
    batchId,
    paused: false,
    running: true,
    startedAt: Date.now(),
  };
  activeBatchControllers.set(batchId, controller);

  setImmediate(async () => {
    try {
      const batch = await localStore.getMcqBatchById(batchId);
      if (!batch) return;

      await localStore.updateMcqBatchCheckpoint(batchId, {
        status: 'running',
        error_msg: '',
      });

      const payload = batch.payload_json;
      const direction = (batch.direction || 'en-to-gu') as TranslationDirection;
      const subject = (batch.subject || 'GENERAL').toUpperCase();
      const rawSource = (batch.source_content || payload.sourceContent || '').trim();

      let parsedQuestions: QuestionData[] = [];
      try {
        const jsonParsed = JSON.parse(cleanJsonFence(rawSource));
        const rawArr = Array.isArray(jsonParsed)
          ? jsonParsed
          : Array.isArray(jsonParsed?.questions)
            ? jsonParsed.questions
            : null;
        if (rawArr) {
          parsedQuestions = rawArr.map((q: any, idx: number) =>
            normalizeQuestionRecord(q, idx, batch.chapter_name)
          );
        }
      } catch {
        // Not pure JSON; handled below
      }

      if (batch.mode === 'translate' && parsedQuestions.length > 0) {
        const res = await translateMcqsHybridBatch({
          questions: parsedQuestions,
          direction,
          subject,
          batchId,
          startIndex: Math.min(batch.processed_count || 0, parsedQuestions.length),
          initialResolvedQuestions: payload.questions || [],
          initialBilingualPairs: payload.bilingualPairs || [],
          initialCacheHits: batch.cache_hits || 0,
          initialGeminiHits: batch.gemini_hits || 0,
          initialOllamaHits: batch.ollama_hits || 0,
          courseId: batch.course_id,
          subjectId: batch.subject_id,
          chapterId: batch.chapter_id,
          courseName: batch.course_name,
          controller,
        });

        await localStore.updateMcqBatchCheckpoint(batchId, {
          status: res.paused ? 'paused' : 'completed',
          processed_count: res.questions.length,
          total_count: parsedQuestions.length,
          total_questions: res.questions.length,
          cache_hits: res.cacheHits,
          gemini_hits: res.geminiHits,
          ollama_hits: res.ollamaHits,
          active_engines: res.activeEngines,
          payload: {
            ...payload,
            questions: res.questions,
            bilingualPairs: res.bilingualPairs,
            cacheHits: res.cacheHits,
            geminiHits: res.geminiHits,
            ollamaHits: res.ollamaHits,
            activeEngines: res.activeEngines,
          },
        });
      } else {
        const res = await solveMcqsHybridBatch({
          sourceText: rawSource,
          mode: batch.mode === 'solve' ? 'solve' : 'solve-and-translate',
          direction,
          subject,
          chapterName: batch.chapter_name,
          courseName: batch.course_name,
          courseId: batch.course_id,
          subjectId: batch.subject_id,
          chapterId: batch.chapter_id,
          batchId,
          startIndex: batch.processed_count || 0,
          initialResolvedQuestions: payload.questions || [],
          initialBilingualPairs: payload.bilingualPairs || [],
          initialCacheHits: batch.cache_hits || 0,
          initialGeminiHits: batch.gemini_hits || 0,
          initialOllamaHits: batch.ollama_hits || 0,
          controller,
        });

        const totalSegments = Math.max(1, splitMarkdownIntoMcqSegments(rawSource).length);
        await localStore.updateMcqBatchCheckpoint(batchId, {
          status: res.paused ? 'paused' : 'completed',
          processed_count: res.paused ? batch.processed_count : totalSegments,
          total_count: totalSegments,
          total_questions: res.questions.length,
          cache_hits: res.cacheHits,
          gemini_hits: res.geminiHits,
          ollama_hits: res.ollamaHits,
          active_engines: res.activeEngines,
          payload: {
            ...payload,
            questions: res.questions,
            bilingualPairs: res.bilingualPairs,
            cacheHits: res.cacheHits,
            geminiHits: res.geminiHits,
            ollamaHits: res.ollamaHits,
            activeEngines: res.activeEngines,
          },
        });
      }
    } catch (err: any) {
      await localStore.updateMcqBatchCheckpoint(batchId, {
        status: 'interrupted',
        error_msg: String(err?.message || err || 'Batch failed'),
      });
    } finally {
      controller.running = false;
      activeBatchControllers.delete(batchId);
    }
  });
}
