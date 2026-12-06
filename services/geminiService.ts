import type {
  AuthStatusResponse,
  BatchStatusResponse,
  ChapterNode,
  CourseNode,
  EngineConfig,
  GlossaryTerm,
  McqBatchRecord,
  McqSolutionRecord,
  OllamaStatus,
  ProcessedChapter,
  QuestionData,
  RolePermissions,
  StoreStats,
  SubjectNode,
  TranslateResponse,
  TranslationDirection,
  TranslationMemoryItem,
  UserAccount,
  UserRole,
} from '../types';

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });

  if (!response.ok) {
    if (response.status === 401 && !url.startsWith('/api/auth/') && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sme-auth-expired'));
    }
    let errorMessage = `Server error (${response.status})`;
    try {
      const errorData = await response.json();
      if (errorData?.error) {
        errorMessage = errorData.error;
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(errorMessage);
  }

  return response.json() as Promise<T>;
}

export const processMarkdownWithGemini = async (
  markdownContent: string,
  options?: {
    mode?: 'solve' | 'solve-and-translate';
    direction?: TranslationDirection;
    targetMedium?: 'auto' | 'English' | 'ગુજરાતી';
    solverModel?: string;
    translationModel?: string;
    fileName?: string;
    courseId?: number | null;
    subjectId?: number | null;
    chapterId?: number | null;
    courseName?: string;
    subjectName?: string;
    chapterName?: string;
  }
): Promise<ProcessedChapter> => {
  const result = await apiRequest<any>('/api/process', {
    method: 'POST',
    body: JSON.stringify({
      markdownContent,
      mode: options?.mode || 'solve',
      direction: options?.direction || 'en-to-gu',
      targetMedium: options?.targetMedium || 'auto',
      solverModel: options?.solverModel,
      translationModel: options?.translationModel,
      fileName: options?.fileName || 'sme_mcq_session.json',
      courseId: options?.courseId ?? null,
      subjectId: options?.subjectId ?? null,
      chapterId: options?.chapterId ?? null,
      courseName: options?.courseName || '',
      subjectName: options?.subjectName || '',
      chapterName: options?.chapterName || '',
    }),
  });

  return {
    batchId: result.batchId,
    fileName: result.fileName || options?.fileName || 'sme_mcq_session.json',
    chapterName: result.chapterName || options?.chapterName || 'NEET/JEE Chapter Analysis',
    courseName: result.courseName || options?.courseName,
    subjectName: result.subjectName || options?.subjectName,
    courseId: result.courseId ?? options?.courseId ?? undefined,
    subjectId: result.subjectId ?? options?.subjectId ?? undefined,
    chapterId: result.chapterId ?? options?.chapterId ?? undefined,
    questions: Array.isArray(result.questions) ? result.questions : [],
    mode: result.mode,
    direction: result.direction,
    cacheHits: result.cacheHits || 0,
    bilingualPairs: Array.isArray(result.bilingualPairs) ? result.bilingualPairs : undefined,
  };
};

export const fetchLibraryTree = () =>
  apiRequest<{ courses: CourseNode[] }>('/api/library/tree');

export const createCourseApi = (name: string, description = '', tag = 'NCERT') =>
  apiRequest<{ course: CourseNode }>('/api/library/courses', {
    method: 'POST',
    body: JSON.stringify({ name, description, tag }),
  });

export const deleteCourseApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/library/courses/${id}`, { method: 'DELETE' });

export const createSubjectApi = (courseId: number, name: string) =>
  apiRequest<{ subject: SubjectNode }>('/api/library/subjects', {
    method: 'POST',
    body: JSON.stringify({ courseId, name }),
  });

export const deleteSubjectApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/library/subjects/${id}`, { method: 'DELETE' });

export const createChapterApi = (
  subjectId: number,
  name: string,
  chapterNumber = '',
  description = ''
) =>
  apiRequest<{ chapter: ChapterNode }>('/api/library/chapters', {
    method: 'POST',
    body: JSON.stringify({ subjectId, name, chapterNumber, description }),
  });

export const deleteChapterApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/library/chapters/${id}`, { method: 'DELETE' });

export const fetchStats = () => apiRequest<StoreStats>('/api/stats');

export const saveApiKeySetting = (apiKey: string) =>
  apiRequest<{
    saved: boolean;
    verified?: boolean;
    modelUsed?: string;
    reply?: string;
    error?: string;
    stats: StoreStats;
  }>('/api/settings/api-key', {
    method: 'POST',
    body: JSON.stringify({ apiKey }),
  });

export const testApiKeySetting = (apiKey?: string, model?: string) =>
  apiRequest<{
    ok: boolean;
    modelUsed?: string;
    reply?: string;
    error?: string;
    stats?: StoreStats;
  }>('/api/settings/test-api-key', {
    method: 'POST',
    body: JSON.stringify({ apiKey, model }),
  });

export const refreshModelsSetting = () =>
  apiRequest<{
    ok: boolean;
    models: string[];
    recommendedModel: string;
    stats: StoreStats;
  }>('/api/settings/refresh-models', {
    method: 'POST',
  });

export const savePreferredModelSetting = (model: string) =>
  apiRequest<{ saved: boolean; stats: StoreStats }>('/api/settings/model', {
    method: 'POST',
    body: JSON.stringify({ model }),
  });

export const translateTextApi = (payload: {
  text: string;
  direction: TranslationDirection | 'auto';
  subject: string;
  model?: string;
  bypassCache?: boolean;
}) =>
  apiRequest<TranslateResponse>('/api/translate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const translateBatchApi = (payload: {
  questions: QuestionData[];
  chapterName: string;
  fileName: string;
  direction: TranslationDirection;
  model?: string;
  bypassCache?: boolean;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
  subjectName?: string;
  sourceContent?: string;
}) =>
  apiRequest<ProcessedChapter>('/api/translate/batch', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export interface DocumentTranslationResponse {
  batchId?: number;
  fileName: string;
  fileType: 'md' | 'json';
  isMcqJson: boolean;
  direction: TranslationDirection;
  translatedContent: string;
  totalBlocks: number;
  cacheHits: number;
  elapsedMs?: number;
  mcqBatch?: ProcessedChapter;
}

export const translateDocumentApi = (payload: {
  content: string;
  fileName: string;
  fileType?: 'md' | 'json';
  direction: TranslationDirection | 'auto';
  subject: string;
  model?: string;
  bypassCache?: boolean;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
  subjectName?: string;
  chapterName?: string;
}) =>
  apiRequest<DocumentTranslationResponse>('/api/translate/document', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const fetchGlossary = (params?: {
  search?: string;
  subject?: string;
  verifiedOnly?: boolean;
}) => {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.subject) qs.set('subject', params.subject);
  if (params?.verifiedOnly) qs.set('verifiedOnly', 'true');
  return apiRequest<{ items: GlossaryTerm[]; total: number }>(`/api/glossary?${qs.toString()}`);
};

export const upsertGlossaryApi = (payload: {
  english_term: string;
  gujarati_term: string;
  subject?: string;
  ncert_class?: string;
  chapter?: string;
  verified?: boolean;
}) =>
  apiRequest<{ item: GlossaryTerm }>('/api/glossary', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const updateGlossaryApi = (
  id: number,
  payload: {
    english_term: string;
    gujarati_term: string;
    subject?: string;
    ncert_class?: string;
    chapter?: string;
    verified?: boolean;
  }
) =>
  apiRequest<{ item: GlossaryTerm }>(`/api/glossary/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });

export const deleteGlossaryApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/glossary/${id}`, { method: 'DELETE' });

export const importGlossaryApi = (
  entries: Array<{
    english_term: string;
    gujarati_term: string;
    subject?: string;
    ncert_class?: string;
    chapter?: string;
    verified?: boolean;
  }>
) =>
  apiRequest<{ imported: number }>('/api/glossary/import', {
    method: 'POST',
    body: JSON.stringify({ entries }),
  });

export const fetchMemory = (params?: {
  search?: string;
  direction?: string;
  subject?: string;
}) => {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.direction) qs.set('direction', params.direction);
  if (params?.subject) qs.set('subject', params.subject);
  return apiRequest<{ items: TranslationMemoryItem[]; total: number }>(`/api/memory?${qs.toString()}`);
};

export const updateMemoryApi = (id: number, translated_text: string) =>
  apiRequest<{ item: TranslationMemoryItem }>(`/api/memory/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ translated_text }),
  });

export const deleteMemoryApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/memory/${id}`, { method: 'DELETE' });

export const fetchMcqSolutions = (params?: {
  search?: string;
  subject?: string;
  medium?: string;
  courseId?: number;
}) => {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.subject) qs.set('subject', params.subject);
  if (params?.medium) qs.set('medium', params.medium);
  if (params?.courseId) qs.set('courseId', String(params.courseId));
  return apiRequest<{ items: McqSolutionRecord[]; total: number }>(
    `/api/mcq-solutions?${qs.toString()}`
  );
};

export const updateMcqSolutionApi = (
  id: number,
  lang: 'en' | 'gu',
  question: QuestionData
) =>
  apiRequest<{ item: McqSolutionRecord }>(`/api/mcq-solutions/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ lang, question }),
  });

export const deleteMcqSolutionApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/mcq-solutions/${id}`, { method: 'DELETE' });

export const fetchBatches = (courseId?: number) => {
  const qs = new URLSearchParams();
  if (courseId) qs.set('courseId', String(courseId));
  return apiRequest<{ items: McqBatchRecord[]; total: number }>(
    `/api/batches?${qs.toString()}`
  );
};

export const updateMcqBatchApi = (id: number, payload: ProcessedChapter) =>
  apiRequest<{ item: McqBatchRecord; learnedCount?: number }>(`/api/batches/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ payload }),
  });

export const startBatchJobApi = (params: {
  sourceContent: string;
  fileName: string;
  chapterName: string;
  courseId?: number | null;
  subjectId?: number | null;
  chapterId?: number | null;
  courseName?: string;
  subjectName?: string;
  mode: 'solve' | 'translate' | 'solve-and-translate';
  direction: TranslationDirection;
}) =>
  apiRequest<{
    batchId: number;
    status: string;
    processedCount: number;
    totalCount: number;
    payload: ProcessedChapter;
  }>('/api/batches/start', {
    method: 'POST',
    body: JSON.stringify(params),
  });

export const fetchBatchStatusApi = (batchId: number) =>
  apiRequest<BatchStatusResponse>(`/api/batches/${batchId}/status`);

export const pauseBatchApi = (batchId: number) =>
  apiRequest<{ status: string; batch: McqBatchRecord }>(`/api/batches/${batchId}/pause`, {
    method: 'POST',
  });

export const resumeBatchApi = (batchId: number) =>
  apiRequest<{ status: string; batchId: number }>(`/api/batches/${batchId}/resume`, {
    method: 'POST',
  });

export const fetchOllamaStatusApi = (url?: string) => {
  const qs = url ? `?url=${encodeURIComponent(url)}` : '';
  return apiRequest<OllamaStatus>(`/api/settings/ollama-status${qs}`);
};

export const saveEngineConfigApi = (config: Partial<EngineConfig>) =>
  apiRequest<{ saved: boolean; engineConfig: EngineConfig; stats: StoreStats }>(
    '/api/settings/engine',
    {
      method: 'POST',
      body: JSON.stringify(config),
    }
  );

export const deleteBatchApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/batches/${id}`, { method: 'DELETE' });

export const exportDatabaseApi = () => apiRequest<any>('/api/database/export');

export const importDatabaseApi = (snapshot: any, mode: 'merge' | 'replace' = 'merge') =>
  apiRequest<{
    ok: boolean;
    imported: {
      mode: 'merge' | 'replace';
      courses: number;
      subjects: number;
      chapters: number;
      batches: number;
      mcqSolutions: number;
      translationMemory: number;
      glossaryTerms: number;
      settingsRestored: number;
    };
    stats: StoreStats;
  }>('/api/database/import', {
    method: 'POST',
    body: JSON.stringify({ snapshot, mode }),
  });

// Authentication & User / Role Checkboxes APIs
export const fetchAuthStatusApi = () =>
  apiRequest<AuthStatusResponse & { rolePresets?: Record<UserRole, RolePermissions> }>(
    '/api/auth/status'
  );

export const setupInitialAdminApi = (payload: {
  username: string;
  displayName: string;
  password: string;
}) =>
  apiRequest<{ ok: boolean; user: UserAccount }>('/api/auth/setup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const loginApi = (username: string, password: string) =>
  apiRequest<{ ok: boolean; user: UserAccount }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });

export const logoutApi = () =>
  apiRequest<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
  });

export const fetchUsersApi = () =>
  apiRequest<{ users: UserAccount[]; rolePresets: Record<UserRole, RolePermissions> }>(
    '/api/users'
  );

export const createUserApi = (payload: {
  username: string;
  displayName: string;
  password: string;
  role: UserRole;
  permissions?: Partial<RolePermissions>;
  isActive?: boolean;
}) =>
  apiRequest<{ user: UserAccount }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const updateUserApi = (
  id: number,
  patch: {
    displayName?: string;
    role?: UserRole;
    permissions?: Partial<RolePermissions>;
    password?: string;
    isActive?: boolean;
  }
) =>
  apiRequest<{ user: UserAccount }>(`/api/users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });

export const deleteUserApi = (id: number) =>
  apiRequest<{ deleted: boolean }>(`/api/users/${id}`, {
    method: 'DELETE',
  });

export const updateRolePresetApi = (
  role: UserRole,
  permissions: Partial<RolePermissions>,
  applyToExistingUsers = false
) =>
  apiRequest<{
    rolePresets: Record<UserRole, RolePermissions>;
    users: UserAccount[];
  }>(`/api/roles/${role}`, {
    method: 'PUT',
    body: JSON.stringify({ permissions, applyToExistingUsers }),
  });
