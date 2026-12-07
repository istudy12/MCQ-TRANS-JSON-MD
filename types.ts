export enum Difficulty {
  EASY = 'Easy',
  MEDIUM = 'Medium',
  HARD = 'Hard'
}

export interface NEETJEEStandardQuestion {
  question: string;
  question_images: string[];
  option1: string;
  option1_images: string[];
  option2: string;
  option2_images: string[];
  option3: string;
  option3_images: string[];
  option4: string;
  option4_images: string[];
  Answer: string;
  Explanation: string;
  explanation_images: string[];
  course: string;
  subjectname: string;
  chapter: string;
  practice: string;
  subtopic: string;
  medium: string;
  difficulty: Difficulty | string;
  category: string;
  question_type: string;
  marks: string;

  // Compatibility / convenience fields
  id?: string;
  originalText?: string;
  answerKey?: string;
  explanation?: string;
  ncertTopic?: string;
  cacheHit?: boolean;
}

export type QuestionData = NEETJEEStandardQuestion;

export interface BilingualQuestionPair {
  en: QuestionData;
  gu: QuestionData;
  cacheHit?: boolean;
}

export type ExecutionMode =
  | 'hybrid-parallel'
  | 'smart-fallback'
  | 'cloud-only'
  | 'local-only';

export type BatchStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'interrupted'
  | 'error';

export interface EngineConfig {
  executionMode: ExecutionMode;
  ollamaUrl: string;
  ollamaTranslateModel: string;
  ollamaSolveModel: string;
  chunkSize: number;
  parallelWorkers: number;
}

export interface OllamaStatus {
  online: boolean;
  url: string;
  models: string[];
  hasTranslateGemma: boolean;
  hasGemma4: boolean;
  error?: string;
}

export interface ProcessedChapter {
  batchId?: number;
  fileName: string;
  chapterName: string;
  courseName?: string;
  subjectName?: string;
  courseId?: number;
  subjectId?: number;
  chapterId?: number;
  sourceContent?: string;
  questions: QuestionData[];
  mode?: 'solve' | 'translate' | 'solve-and-translate' | 'translate-doc';
  direction?: TranslationDirection;
  status?: BatchStatus;
  processedCount?: number;
  totalCount?: number;
  cacheHits?: number;
  geminiHits?: number;
  ollamaHits?: number;
  activeEngines?: string;
  translatedContent?: string;
  fileType?: 'md' | 'json';
  totalBlocks?: number;
  elapsedMs?: number;
  bilingualPairs?: Array<{
    en: QuestionData;
    gu: QuestionData;
    cacheHit?: boolean;
  }>;
}

export type TranslationDirection = 'en-to-gu' | 'gu-to-en';

export type SubjectName =
  | 'GENERAL'
  | 'PHYSICS'
  | 'CHEMISTRY'
  | 'BIOLOGY'
  | 'MATHEMATICS';

export interface GlossaryTerm {
  id: number;
  english_term: string;
  gujarati_term: string;
  subject: string;
  ncert_class: string;
  chapter: string;
  verified: boolean;
  hit_count: number;
  created_at: string;
  updated_at: string;
}

export interface TranslationMemoryItem {
  id: number;
  cache_key: string;
  direction: TranslationDirection;
  subject: string;
  source_text: string;
  translated_text: string;
  provider: 'local-glossary' | 'local-memory' | 'gemini-api' | 'ollama';
  model: string;
  hit_count: number;
  edited_by_sme: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExtractedTermPair {
  english: string;
  gujarati: string;
  subject?: string;
  alreadyInGlossary?: boolean;
}

export interface TranslateResponse {
  sourceText: string;
  translatedText: string;
  direction: TranslationDirection;
  subject: string;
  provider: 'local-glossary' | 'local-memory' | 'gemini-api' | 'ollama';
  model: string;
  elapsedMs: number;
  cacheHit: boolean;
  matchedGlossary: GlossaryTerm[];
  extractedTerms: ExtractedTermPair[];
  memoryId?: number;
}

export interface McqSolutionRecord {
  id: number;
  question_hash: string;
  course_id?: number | null;
  subject_id?: number | null;
  chapter_id?: number | null;
  course_name?: string;
  subject: string;
  chapter: string;
  practice: string;
  subtopic: string;
  difficulty: string;
  category: string;
  answer: string;
  medium: string;
  en_json: QuestionData | null;
  gu_json: QuestionData | null;
  hit_count: number;
  edited_by_sme: boolean;
  created_at: string;
  updated_at: string;
}

export interface McqBatchRecord {
  id: number;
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
  source_content?: string;
  payload_json: ProcessedChapter;
  created_by_user_id?: number | null;
  created_by_name?: string;
  created_at: string;
  updated_at?: string;
}

export type UserRole = 'admin' | 'sme_editor' | 'translator' | 'viewer';

export type PermissionKey =
  | 'canRunAi'
  | 'canEditMcq'
  | 'canManageCourses'
  | 'canApproveGlossary'
  | 'canExportData'
  | 'canManageSettings'
  | 'canBackupRestore'
  | 'canManageUsers';

export type RolePermissions = Record<PermissionKey, boolean>;

export interface UserAccount {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: RolePermissions;
  isActive: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
}

export interface AuthStatusResponse {
  needsInitialSetup: boolean;
  authenticated: boolean;
  user: UserAccount | null;
}

export interface BatchStatusResponse {
  batchId: number;
  fileName: string;
  chapterName: string;
  status: BatchStatus;
  processedCount: number;
  totalCount: number;
  cacheHits: number;
  geminiHits: number;
  ollamaHits: number;
  activeEngines: string;
  mcqsPerMin: number;
  errorMsg?: string;
  payload: ProcessedChapter;
}

export interface ChapterNode {
  id: number;
  subject_id: number;
  name: string;
  chapter_number: string;
  description: string;
  created_at: string;
  batches: McqBatchRecord[];
  totalQuestions: number;
}

export interface SubjectNode {
  id: number;
  course_id: number;
  name: string;
  created_at: string;
  chapters: ChapterNode[];
}

export interface CourseNode {
  id: number;
  name: string;
  tag: string;
  description: string;
  created_at: string;
  subjects: SubjectNode[];
}

export interface StoreStats {
  glossaryCount: number;
  verifiedGlossaryCount: number;
  memoryCount: number;
  totalCacheHits: number;
  mcqSolutionsCount: number;
  mcqBatchesCount: number;
  apiKeyConfigured: boolean;
  maskedApiKey?: string;
  activeModel?: string;
  availableModels?: string[];
  engineConfig?: EngineConfig;
  dbPath: string;
}
