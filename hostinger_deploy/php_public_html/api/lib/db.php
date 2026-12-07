<?php
declare(strict_types=1);

function load_db_config(): array
{
    $configFile = dirname(__DIR__) . '/config.php';
    $cfg = file_exists($configFile) ? require $configFile : [];
    if (!is_array($cfg)) {
        $cfg = [];
    }
    $host = trim((string)($cfg['DB_HOST'] ?? getenv('DB_HOST') ?: 'localhost'));
    $port = (int)($cfg['DB_PORT'] ?? (getenv('DB_PORT') ?: 3306));
    $name = trim((string)($cfg['DB_NAME'] ?? getenv('DB_NAME') ?: ''));
    $user = trim((string)($cfg['DB_USER'] ?? getenv('DB_USER') ?: ''));
    $pass = (string)($cfg['DB_PASSWORD'] ?? getenv('DB_PASSWORD') ?: '');
    $geminiKey = trim((string)($cfg['GEMINI_API_KEY'] ?? getenv('GEMINI_API_KEY') ?: ''));

    return [
        'DB_HOST' => $host,
        'DB_PORT' => $port > 0 ? $port : 3306,
        'DB_NAME' => $name,
        'DB_USER' => $user,
        'DB_PASSWORD' => $pass,
        'GEMINI_API_KEY' => $geminiKey,
    ];
}

function get_pdo(bool $forceReconnect = false): PDO
{
    static $pdo = null;
    if ($forceReconnect) {
        $pdo = null;
    }
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $cfg = load_db_config();
    if ($cfg['DB_NAME'] === '' || $cfg['DB_USER'] === '' || $cfg['DB_PASSWORD'] === 'CHANGE_ME_STRONG_PASSWORD') {
        fail_out('Database not configured yet. Create api/config.php with Hostinger MySQL credentials.', 503);
    }

    $dsn = sprintf(
        'mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4',
        $cfg['DB_HOST'],
        $cfg['DB_PORT'],
        $cfg['DB_NAME']
    );

    try {
        $pdo = new PDO($dsn, $cfg['DB_USER'], $cfg['DB_PASSWORD'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        @$pdo->exec('SET SESSION wait_timeout = 300');
    } catch (Throwable $e) {
        fail_out('MySQL connection failed: ' . $e->getMessage(), 503);
    }

    return $pdo;
}

function ensure_pdo_alive(PDO $pdo): PDO
{
    try {
        $pdo->query('SELECT 1');
        return $pdo;
    } catch (Throwable $e) {
        return get_pdo(true);
    }
}

function get_db_label(): string
{
    $cfg = load_db_config();
    return sprintf('mysql://%s:%d/%s', $cfg['DB_HOST'], $cfg['DB_PORT'], $cfg['DB_NAME']);
}

function get_setting(PDO $pdo, string $key, string $default = ''): string
{
    $stmt = $pdo->prepare('SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1');
    $stmt->execute([$key]);
    $val = $stmt->fetchColumn();
    return $val !== false ? (string)$val : $default;
}

function set_setting(PDO $pdo, string $key, string $value): void
{
    $stmt = $pdo->prepare(
        'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)'
    );
    $stmt->execute([$key, $value]);
}

function mask_api_key(string $key): string
{
    $clean = trim($key);
    if ($clean === '') {
        return '';
    }
    if (strlen($clean) <= 10) {
        return str_repeat('*', strlen($clean));
    }
    return substr($clean, 0, 6) . '...' . substr($clean, -4);
}

function get_effective_api_key(PDO $pdo): string
{
    $saved = trim(get_setting($pdo, 'gemini_api_key', ''));
    if ($saved !== '') {
        return $saved;
    }
    $cfg = load_db_config();
    return $cfg['GEMINI_API_KEY'];
}

function get_engine_config(PDO $pdo): array
{
    $mode = get_setting($pdo, 'execution_mode', 'api-only');
    if (!in_array($mode, ['smart-fallback', 'local-only', 'api-only'], true)) {
        $mode = 'api-only';
    }
    $chunkSize = max(1, min(50, (int)get_setting($pdo, 'chunk_size', '10')));
    $parallel = max(1, min(10, (int)get_setting($pdo, 'parallel_workers', '3')));

    return [
        'executionMode' => $mode,
        'ollamaUrl' => get_setting($pdo, 'ollama_url', 'http://127.0.0.1:11434'),
        'ollamaTranslateModel' => get_setting($pdo, 'ollama_translate_model', 'translategemma:latest'),
        'ollamaSolveModel' => get_setting($pdo, 'ollama_solve_model', 'gemma4:latest'),
        'chunkSize' => $chunkSize,
        'parallelWorkers' => $parallel,
    ];
}

function set_engine_config(PDO $pdo, array $patch): array
{
    if (isset($patch['executionMode']) && in_array($patch['executionMode'], ['smart-fallback', 'local-only', 'api-only'], true)) {
        set_setting($pdo, 'execution_mode', (string)$patch['executionMode']);
    }
    if (isset($patch['ollamaUrl'])) {
        set_setting($pdo, 'ollama_url', trim((string)$patch['ollamaUrl']));
    }
    if (isset($patch['ollamaTranslateModel'])) {
        set_setting($pdo, 'ollama_translate_model', trim((string)$patch['ollamaTranslateModel']));
    }
    if (isset($patch['ollamaSolveModel'])) {
        set_setting($pdo, 'ollama_solve_model', trim((string)$patch['ollamaSolveModel']));
    }
    if (isset($patch['chunkSize'])) {
        $c = max(1, min(50, (int)$patch['chunkSize']));
        set_setting($pdo, 'chunk_size', (string)$c);
    }
    if (isset($patch['parallelWorkers'])) {
        $p = max(1, min(10, (int)$patch['parallelWorkers']));
        set_setting($pdo, 'parallel_workers', (string)$p);
    }
    return get_engine_config($pdo);
}

function get_stats(PDO $pdo): array
{
    $glossaryCount = (int)$pdo->query('SELECT COUNT(*) FROM glossary_terms')->fetchColumn();
    $verifiedCount = (int)$pdo->query('SELECT COUNT(*) FROM glossary_terms WHERE verified = 1')->fetchColumn();
    $memoryCount = (int)$pdo->query('SELECT COUNT(*) FROM translation_memory')->fetchColumn();
    $hitsMem = (int)$pdo->query('SELECT COALESCE(SUM(hit_count), 0) FROM translation_memory')->fetchColumn();
    $hitsGl = (int)$pdo->query('SELECT COALESCE(SUM(hit_count), 0) FROM glossary_terms')->fetchColumn();
    $mcqCount = (int)$pdo->query('SELECT COUNT(*) FROM mcq_solutions')->fetchColumn();
    $batchCount = (int)$pdo->query('SELECT COUNT(*) FROM mcq_batches')->fetchColumn();

    $apiKey = get_effective_api_key($pdo);
    $activeModel = get_setting($pdo, 'default_model', DEFAULT_TRANSLATION_MODEL);
    $modelsRaw = get_setting($pdo, 'available_models', '');
    $models = [];
    if ($modelsRaw !== '') {
        $decoded = json_decode($modelsRaw, true);
        if (is_array($decoded)) {
            $models = array_values(array_filter(array_map('strval', $decoded)));
        }
    }
    if (empty($models)) {
        $models = PREFERRED_MODEL_ORDER;
    }

    return [
        'glossaryCount' => $glossaryCount,
        'verifiedGlossaryCount' => $verifiedCount,
        'memoryCount' => $memoryCount,
        'totalCacheHits' => $hitsMem + $hitsGl,
        'mcqSolutionsCount' => $mcqCount,
        'mcqBatchesCount' => $batchCount,
        'apiKeyConfigured' => $apiKey !== '',
        'maskedApiKey' => mask_api_key($apiKey),
        'activeModel' => $activeModel,
        'availableModels' => $models,
        'engineConfig' => get_engine_config($pdo),
        'dbPath' => get_db_label(),
    ];
}

// ---------- Auth, Users & Dynamic Role Checkboxes ----------

function get_role_presets(PDO $pdo): array
{
    $presets = ROLE_PERMISSIONS_MAP;
    $raw = get_setting($pdo, 'role_presets_json', '');
    if ($raw !== '') {
        $decoded = json_decode($raw, true);
        if (is_array($decoded)) {
            foreach (['admin', 'sme_editor', 'translator', 'viewer'] as $role) {
                if (isset($decoded[$role]) && is_array($decoded[$role])) {
                    $presets[$role] = normalize_permissions($role, $decoded[$role]);
                }
            }
        }
    }
    return $presets;
}

function format_user_row(array $row, array $presets): array
{
    $role = (string)$row['role'];
    $rawPerms = json_decode((string)$row['permissions_json'], true);
    $perms = normalize_permissions($role, is_array($rawPerms) ? $rawPerms : null, $presets);

    return [
        'id' => (int)$row['id'],
        'username' => (string)$row['username'],
        'displayName' => (string)$row['display_name'],
        'role' => $role,
        'permissions' => $perms,
        'isActive' => (bool)$row['is_active'],
        'lastLoginAt' => $row['last_login_at'] ? (string)$row['last_login_at'] : null,
        'createdAt' => (string)$row['created_at'],
    ];
}

function get_session_token_from_cookie(): string
{
    return isset($_COOKIE['sme_session']) ? trim((string)$_COOKIE['sme_session']) : '';
}

function set_session_cookie(string $token, int $ttlSeconds): void
{
    $isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
    setcookie('sme_session', $token, [
        'expires' => time() + $ttlSeconds,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
        'secure' => $isHttps,
    ]);
}

function clear_session_cookie(): void
{
    setcookie('sme_session', '', [
        'expires' => time() - 3600,
        'path' => '/',
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function get_authenticated_user(PDO $pdo): ?array
{
    $token = get_session_token_from_cookie();
    if ($token === '') {
        return null;
    }
    $hash = hash('sha256', $token);
    $stmt = $pdo->prepare(
        'SELECT u.* FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() AND u.is_active = 1
         LIMIT 1'
    );
    $stmt->execute([$hash]);
    $row = $stmt->fetch();
    if (!$row) {
        return null;
    }
    return format_user_row($row, get_role_presets($pdo));
}

function get_auth_status(PDO $pdo): array
{
    $userCount = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
    $presets = get_role_presets($pdo);
    $user = $userCount > 0 ? get_authenticated_user($pdo) : null;

    return [
        'needsInitialSetup' => $userCount === 0,
        'authenticated' => $user !== null,
        'user' => $user,
        'rolePresets' => $presets,
    ];
}

function create_session_for_user(PDO $pdo, int $userId): string
{
    $token = bin2hex(random_bytes(32));
    $hash = hash('sha256', $token);
    $ttl = 7 * 24 * 3600;
    $expiresAt = gmdate('Y-m-d H:i:s', time() + $ttl);
    $stmt = $pdo->prepare('INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)');
    $stmt->execute([$hash, $userId, $expiresAt]);
    $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?')->execute([$userId]);
    set_session_cookie($token, $ttl);
    return $token;
}

function verify_user_password(string $password, string $storedHash): bool
{
    if (str_starts_with($storedHash, '$2y$') || str_starts_with($storedHash, '$2a$') || str_starts_with($storedHash, '$argon2')) {
        return password_verify($password, $storedHash);
    }
    return false;
}

function setup_initial_admin(PDO $pdo, string $username, string $displayName, string $password): array
{
    $count = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
    if ($count > 0) {
        fail_out('Initial admin setup is already completed. Please log in.', 409);
    }
    $cleanUser = trim($username);
    $cleanName = trim($displayName) !== '' ? trim($displayName) : $cleanUser;
    if (strlen($cleanUser) < 3 || strlen($password) < 4) {
        fail_out('Username (>= 3 chars) and password (>= 4 chars) are required.', 400);
    }
    $presets = get_role_presets($pdo);
    $perms = $presets['admin'];
    $hash = password_hash($password, PASSWORD_BCRYPT);

    $stmt = $pdo->prepare(
        'INSERT INTO users (username, display_name, role, permissions_json, password_hash, is_active)
         VALUES (?, ?, ?, ?, ?, 1)'
    );
    $stmt->execute([$cleanUser, $cleanName, 'admin', json_encode($perms, JSON_UNESCAPED_UNICODE), $hash]);
    $id = (int)$pdo->lastInsertId();
    create_session_for_user($pdo, $id);

    $row = $pdo->query("SELECT * FROM users WHERE id = {$id}")->fetch();
    return format_user_row($row, $presets);
}

function login_with_credentials(PDO $pdo, string $username, string $password): array
{
    $stmt = $pdo->prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1');
    $stmt->execute([trim($username)]);
    $row = $stmt->fetch();
    if (!$row || !(bool)$row['is_active']) {
        fail_out('Invalid username or inactive account.', 401);
    }
    if (!verify_user_password($password, (string)$row['password_hash'])) {
        fail_out('Invalid username or password.', 401);
    }
    create_session_for_user($pdo, (int)$row['id']);
    return format_user_row($row, get_role_presets($pdo));
}

function require_auth(PDO $pdo): array
{
    $count = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
    if ($count === 0) {
        fail_out('Authentication setup required.', 401);
    }
    $user = get_authenticated_user($pdo);
    if ($user === null) {
        fail_out('Please log in to continue.', 401);
    }
    return $user;
}

function require_permission(PDO $pdo, string $permission): array
{
    $user = require_auth($pdo);
    if (empty($user['permissions'][$permission])) {
        fail_out("Access denied: missing permission '{$permission}'.", 403);
    }
    return $user;
}

// ---------- Curriculum Library ----------

function get_library_tree(PDO $pdo): array
{
    $courses = $pdo->query('SELECT * FROM courses ORDER BY id ASC')->fetchAll();
    $subjects = $pdo->query('SELECT * FROM subjects ORDER BY id ASC')->fetchAll();
    $chapters = $pdo->query('SELECT * FROM chapters ORDER BY id ASC')->fetchAll();
    $batchRows = $pdo->query('SELECT * FROM mcq_batches ORDER BY id DESC LIMIT 300')->fetchAll();

    $batchesByChapter = [];
    foreach ($batchRows as $bRow) {
        $formatted = format_batch_row($bRow);
        if (!empty($formatted['chapter_id'])) {
            $batchesByChapter[(int)$formatted['chapter_id']][] = $formatted;
        }
    }

    $chaptersBySub = [];
    foreach ($chapters as $ch) {
        $sid = (int)$ch['subject_id'];
        $cid = (int)$ch['id'];
        $chBatches = $batchesByChapter[$cid] ?? [];
        $totalQs = 0;
        foreach ($chBatches as $bItem) {
            $totalQs += (int)($bItem['total_questions'] ?? 0);
        }
        $chaptersBySub[$sid][] = [
            'id' => $cid,
            'subject_id' => $sid,
            'name' => (string)$ch['name'],
            'chapter_number' => (string)$ch['chapter_number'],
            'description' => (string)$ch['description'],
            'created_at' => (string)$ch['created_at'],
            'batches' => $chBatches,
            'totalQuestions' => $totalQs,
        ];
    }

    $subsByCourse = [];
    foreach ($subjects as $s) {
        $courseId = (int)$s['course_id'];
        $sid = (int)$s['id'];
        $subsByCourse[$courseId][] = [
            'id' => $sid,
            'course_id' => $courseId,
            'name' => (string)$s['name'],
            'created_at' => (string)$s['created_at'],
            'chapters' => $chaptersBySub[$sid] ?? [],
        ];
    }

    $tree = [];
    foreach ($courses as $c) {
        $cid = (int)$c['id'];
        $tree[] = [
            'id' => $cid,
            'name' => (string)$c['name'],
            'tag' => (string)$c['tag'],
            'description' => (string)$c['description'],
            'created_at' => (string)$c['created_at'],
            'subjects' => $subsByCourse[$cid] ?? [],
        ];
    }
    return $tree;
}

// ---------- Glossary & Memory & MCQ Storage ----------

function match_glossary_terms(PDO $pdo, string $text, string $direction, string $subject = 'GENERAL', int $limit = 35): array
{
    $sql = 'SELECT * FROM glossary_terms WHERE verified = 1';
    $params = [];
    $upperSub = strtoupper(trim($subject));
    if ($upperSub !== '' && $upperSub !== 'GENERAL') {
        $sql .= ' AND (UPPER(subject) = ? OR UPPER(subject) = "GENERAL")';
        $params[] = $upperSub;
    }
    $sql .= ' ORDER BY CHAR_LENGTH(english_term) DESC LIMIT 400';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();

    $haystack = $direction === 'gu-to-en' ? normalize_gu_key($text) : normalize_en_key($text);
    $matched = [];
    foreach ($rows as $row) {
        $needle = $direction === 'gu-to-en' ? (string)$row['gujarati_norm'] : (string)$row['english_norm'];
        if ($needle !== '' && mb_strpos($haystack, $needle, 0, 'UTF-8') !== false) {
            $matched[] = [
                'id' => (int)$row['id'],
                'english_term' => (string)$row['english_term'],
                'gujarati_term' => (string)$row['gujarati_term'],
                'subject' => (string)$row['subject'],
                'ncert_class' => (string)$row['ncert_class'],
                'chapter' => (string)$row['chapter'],
                'verified' => (bool)$row['verified'],
                'hit_count' => (int)$row['hit_count'],
                'created_at' => (string)$row['created_at'],
                'updated_at' => (string)$row['updated_at'],
            ];
            if (count($matched) >= $limit) {
                break;
            }
        }
    }
    return $matched;
}

function upsert_glossary_term(PDO $pdo, array $entry): ?array
{
    $en = normalize_text((string)($entry['english_term'] ?? ''));
    $gu = normalize_text((string)($entry['gujarati_term'] ?? ''));
    if ($en === '' || $gu === '') {
        return null;
    }
    $enNorm = normalize_en_key($en);
    $guNorm = normalize_gu_key($gu);
    $subject = strtoupper(trim((string)($entry['subject'] ?? 'GENERAL'))) ?: 'GENERAL';
    $ncertClass = trim((string)($entry['ncert_class'] ?? ''));
    $chapter = trim((string)($entry['chapter'] ?? ''));
    $verified = !empty($entry['verified']) ? 1 : 0;

    $stmt = $pdo->prepare(
        'INSERT INTO glossary_terms (english_term, gujarati_term, english_norm, gujarati_norm, subject, ncert_class, chapter, verified)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           english_term = VALUES(english_term),
           gujarati_term = VALUES(gujarati_term),
           verified = GREATEST(verified, VALUES(verified))'
    );
    $stmt->execute([$en, $gu, $enNorm, $guNorm, $subject, $ncertClass, $chapter, $verified]);

    $sel = $pdo->prepare('SELECT * FROM glossary_terms WHERE english_norm = ? AND gujarati_norm = ? AND subject = ? LIMIT 1');
    $sel->execute([$enNorm, $guNorm, $subject]);
    $row = $sel->fetch();
    if (!$row) {
        return null;
    }
    return [
        'id' => (int)$row['id'],
        'english_term' => (string)$row['english_term'],
        'gujarati_term' => (string)$row['gujarati_term'],
        'subject' => (string)$row['subject'],
        'ncert_class' => (string)$row['ncert_class'],
        'chapter' => (string)$row['chapter'],
        'verified' => (bool)$row['verified'],
        'hit_count' => (int)$row['hit_count'],
        'created_at' => (string)$row['created_at'],
        'updated_at' => (string)$row['updated_at'],
    ];
}

function save_mcq_solution(
    PDO $pdo,
    array $q,
    string $lang,
    ?array $pair,
    array $ctx = []
): void {
    $enQ = $pair['en'] ?? ($lang === 'en' ? $q : null);
    $guQ = $pair['gu'] ?? ($lang === 'gu' ? $q : null);
    $hashBase = $enQ ?? $q;
    $qHash = compute_question_hash($hashBase);

    $courseId = isset($ctx['courseId']) && $ctx['courseId'] ? (int)$ctx['courseId'] : null;
    $subjectId = isset($ctx['subjectId']) && $ctx['subjectId'] ? (int)$ctx['subjectId'] : null;
    $chapterId = isset($ctx['chapterId']) && $ctx['chapterId'] ? (int)$ctx['chapterId'] : null;

    $enJson = $enQ ? json_encode($enQ, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
    $guJson = $guQ ? json_encode($guQ, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;

    $stmt = $pdo->prepare(
        'INSERT INTO mcq_solutions
           (question_hash, course_id, subject_id, chapter_id, course_name, subject, chapter, practice, subtopic, difficulty, category, answer, medium, en_json, gu_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           course_id = COALESCE(VALUES(course_id), course_id),
           subject_id = COALESCE(VALUES(subject_id), subject_id),
           chapter_id = COALESCE(VALUES(chapter_id), chapter_id),
           course_name = IF(VALUES(course_name) <> "", VALUES(course_name), course_name),
           en_json = COALESCE(VALUES(en_json), en_json),
           gu_json = COALESCE(VALUES(gu_json), gu_json),
           hit_count = hit_count + 1'
    );
    $stmt->execute([
        $qHash,
        $courseId,
        $subjectId,
        $chapterId,
        (string)($ctx['courseName'] ?? $q['course'] ?? ''),
        strtoupper((string)($ctx['subjectName'] ?? $q['subjectname'] ?? 'GENERAL')),
        (string)($ctx['chapterName'] ?? $q['chapter'] ?? ''),
        (string)($q['practice'] ?? ''),
        (string)($q['subtopic'] ?? ''),
        (string)($q['difficulty'] ?? 'Medium'),
        (string)($q['category'] ?? 'Conceptual'),
        (string)($q['Answer'] ?? '1'),
        (string)($q['medium'] ?? ($lang === 'gu' ? 'ગુજરાતી' : 'English')),
        $enJson,
        $guJson,
    ]);
}

function format_mcq_solution_row(array $row): array
{
    $en = null;
    if (!empty($row['en_json'])) {
        $dec = json_decode((string)$row['en_json'], true);
        if (is_array($dec)) {
            $en = $dec;
        }
    }
    $gu = null;
    if (!empty($row['gu_json'])) {
        $dec = json_decode((string)$row['gu_json'], true);
        if (is_array($dec)) {
            $gu = $dec;
        }
    }
    return [
        'id' => (int)$row['id'],
        'question_hash' => (string)$row['question_hash'],
        'course_id' => $row['course_id'] !== null ? (int)$row['course_id'] : null,
        'subject_id' => $row['subject_id'] !== null ? (int)$row['subject_id'] : null,
        'chapter_id' => $row['chapter_id'] !== null ? (int)$row['chapter_id'] : null,
        'course_name' => (string)$row['course_name'],
        'subject' => (string)$row['subject'],
        'chapter' => (string)$row['chapter'],
        'practice' => (string)$row['practice'],
        'subtopic' => (string)$row['subtopic'],
        'difficulty' => (string)$row['difficulty'],
        'category' => (string)$row['category'],
        'answer' => (string)$row['answer'],
        'medium' => (string)$row['medium'],
        'en_json' => $en,
        'gu_json' => $gu,
        'hit_count' => (int)$row['hit_count'],
        'edited_by_sme' => (bool)$row['edited_by_sme'],
        'created_at' => (string)$row['created_at'],
        'updated_at' => (string)$row['updated_at'],
    ];
}

function format_batch_row(array $row): array
{
    $decodedPayload = json_decode((string)($row['payload_json'] ?? '{}'), true);
    if (!is_array($decodedPayload)) {
        $decodedPayload = [
            'fileName' => (string)$row['file_name'],
            'chapterName' => (string)$row['chapter_name'],
            'questions' => [],
        ];
    }
    unset($decodedPayload['_queueItems']);
    if (!isset($decodedPayload['questions']) || !is_array($decodedPayload['questions'])) {
        $decodedPayload['questions'] = [];
    }

    return [
        'id' => (int)$row['id'],
        'file_name' => (string)$row['file_name'],
        'chapter_name' => (string)$row['chapter_name'],
        'course_id' => $row['course_id'] !== null ? (int)$row['course_id'] : null,
        'subject_id' => $row['subject_id'] !== null ? (int)$row['subject_id'] : null,
        'chapter_id' => $row['chapter_id'] !== null ? (int)$row['chapter_id'] : null,
        'course_name' => (string)$row['course_name'],
        'mode' => (string)$row['mode'],
        'direction' => (string)$row['direction'],
        'subject' => (string)$row['subject'],
        'total_questions' => (int)$row['total_questions'],
        'cache_hits' => (int)$row['cache_hits'],
        'status' => (string)$row['status'],
        'processed_count' => (int)$row['processed_count'],
        'total_count' => (int)$row['total_count'],
        'gemini_hits' => (int)$row['gemini_hits'],
        'ollama_hits' => (int)$row['ollama_hits'],
        'active_engines' => (string)$row['active_engines'],
        'error_msg' => (string)$row['error_msg'],
        'created_by_user_id' => $row['created_by_user_id'] !== null ? (int)$row['created_by_user_id'] : null,
        'created_by_name' => (string)$row['created_by_name'],
        'source_content' => (string)$row['source_content'],
        'payload_json' => $decodedPayload,
        'created_at' => (string)$row['created_at'],
        'updated_at' => (string)($row['updated_at'] ?? $row['created_at']),
    ];
}

// ---------- Full Database Backup Export & Merge/Replace Import ----------

function export_full_snapshot(PDO $pdo): array
{
    $settingsRows = $pdo->query('SELECT setting_key, setting_value FROM app_settings')->fetchAll();
    $settings = [];
    foreach ($settingsRows as $r) {
        if ($r['setting_key'] === 'gemini_api_key') {
            continue;
        }
        $settings[$r['setting_key']] = $r['setting_value'];
    }

    return [
        'version' => 'sme-studio-backup-v1',
        'exportedAt' => gmdate('c'),
        'sourceDb' => get_db_label(),
        'counts' => [
            'courses' => (int)$pdo->query('SELECT COUNT(*) FROM courses')->fetchColumn(),
            'subjects' => (int)$pdo->query('SELECT COUNT(*) FROM subjects')->fetchColumn(),
            'chapters' => (int)$pdo->query('SELECT COUNT(*) FROM chapters')->fetchColumn(),
            'batches' => (int)$pdo->query('SELECT COUNT(*) FROM mcq_batches')->fetchColumn(),
            'mcqSolutions' => (int)$pdo->query('SELECT COUNT(*) FROM mcq_solutions')->fetchColumn(),
            'translationMemory' => (int)$pdo->query('SELECT COUNT(*) FROM translation_memory')->fetchColumn(),
            'glossaryTerms' => (int)$pdo->query('SELECT COUNT(*) FROM glossary_terms')->fetchColumn(),
        ],
        'data' => [
            'courses' => $pdo->query('SELECT * FROM courses ORDER BY id ASC')->fetchAll(),
            'subjects' => $pdo->query('SELECT * FROM subjects ORDER BY id ASC')->fetchAll(),
            'chapters' => $pdo->query('SELECT * FROM chapters ORDER BY id ASC')->fetchAll(),
            'mcqBatches' => $pdo->query('SELECT * FROM mcq_batches ORDER BY id ASC')->fetchAll(),
            'mcqSolutions' => $pdo->query('SELECT * FROM mcq_solutions ORDER BY id ASC')->fetchAll(),
            'translationMemory' => $pdo->query('SELECT * FROM translation_memory ORDER BY id ASC')->fetchAll(),
            'glossaryTerms' => $pdo->query('SELECT * FROM glossary_terms ORDER BY id ASC')->fetchAll(),
            'settings' => $settings,
        ],
    ];
}

function import_full_snapshot(PDO $pdo, array $snapshot, string $mode = 'merge'): array
{
    $data = $snapshot['data'] ?? $snapshot;
    if (!is_array($data)) {
        fail_out('Invalid backup snapshot structure.', 400);
    }

    $pdo->beginTransaction();
    try {
        if ($mode === 'replace') {
            $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
            $pdo->exec('TRUNCATE TABLE mcq_batches');
            $pdo->exec('TRUNCATE TABLE mcq_solutions');
            $pdo->exec('TRUNCATE TABLE chapters');
            $pdo->exec('TRUNCATE TABLE subjects');
            $pdo->exec('TRUNCATE TABLE courses');
            $pdo->exec('TRUNCATE TABLE translation_memory');
            $pdo->exec('TRUNCATE TABLE glossary_terms');
            $pdo->exec('SET FOREIGN_KEY_CHECKS = 1');
        }

        $counts = [
            'mode' => $mode === 'replace' ? 'replace' : 'merge',
            'courses' => 0,
            'subjects' => 0,
            'chapters' => 0,
            'batches' => 0,
            'mcqSolutions' => 0,
            'translationMemory' => 0,
            'glossaryTerms' => 0,
            'settingsRestored' => 0,
        ];

        $courseMap = [];
        foreach (($data['courses'] ?? []) as $c) {
            if (empty($c['name'])) {
                continue;
            }
            $stmt = $pdo->prepare(
                'INSERT INTO courses (name, tag, description) VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE tag = VALUES(tag), description = VALUES(description)'
            );
            $stmt->execute([(string)$c['name'], (string)($c['tag'] ?? 'NCERT'), (string)($c['description'] ?? '')]);
            $sel = $pdo->prepare('SELECT id FROM courses WHERE name = ? LIMIT 1');
            $sel->execute([(string)$c['name']]);
            $newId = (int)$sel->fetchColumn();
            if (isset($c['id'])) {
                $courseMap[(int)$c['id']] = $newId;
            }
            $counts['courses']++;
        }

        $subjectMap = [];
        foreach (($data['subjects'] ?? []) as $s) {
            $mappedCourse = isset($s['course_id']) ? ($courseMap[(int)$s['course_id']] ?? (int)$s['course_id']) : 0;
            if ($mappedCourse <= 0 || empty($s['name'])) {
                continue;
            }
            $stmt = $pdo->prepare('INSERT IGNORE INTO subjects (course_id, name) VALUES (?, ?)');
            $stmt->execute([$mappedCourse, (string)$s['name']]);
            $sel = $pdo->prepare('SELECT id FROM subjects WHERE course_id = ? AND name = ? LIMIT 1');
            $sel->execute([$mappedCourse, (string)$s['name']]);
            $newId = (int)$sel->fetchColumn();
            if (isset($s['id'])) {
                $subjectMap[(int)$s['id']] = $newId;
            }
            $counts['subjects']++;
        }

        $chapterMap = [];
        foreach (($data['chapters'] ?? []) as $ch) {
            $mappedSub = isset($ch['subject_id']) ? ($subjectMap[(int)$ch['subject_id']] ?? (int)$ch['subject_id']) : 0;
            if ($mappedSub <= 0 || empty($ch['name'])) {
                continue;
            }
            $stmt = $pdo->prepare(
                'INSERT INTO chapters (subject_id, name, chapter_number, description) VALUES (?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE chapter_number = VALUES(chapter_number), description = VALUES(description)'
            );
            $stmt->execute([$mappedSub, (string)$ch['name'], (string)($ch['chapter_number'] ?? ''), (string)($ch['description'] ?? '')]);
            $sel = $pdo->prepare('SELECT id FROM chapters WHERE subject_id = ? AND name = ? LIMIT 1');
            $sel->execute([$mappedSub, (string)$ch['name']]);
            $newId = (int)$sel->fetchColumn();
            if (isset($ch['id'])) {
                $chapterMap[(int)$ch['id']] = $newId;
            }
            $counts['chapters']++;
        }

        foreach (($data['glossaryTerms'] ?? []) as $g) {
            if (upsert_glossary_term($pdo, $g) !== null) {
                $counts['glossaryTerms']++;
            }
        }

        foreach (($data['translationMemory'] ?? []) as $m) {
            $ck = (string)($m['cache_key'] ?? '');
            $src = (string)($m['source_text'] ?? '');
            $tr = (string)($m['translated_text'] ?? '');
            if ($ck === '' || $src === '' || $tr === '') {
                continue;
            }
            $stmt = $pdo->prepare(
                'INSERT INTO translation_memory (cache_key, direction, subject, source_text, translated_text, provider, model, hit_count, edited_by_sme)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE translated_text = VALUES(translated_text)'
            );
            $stmt->execute([
                $ck,
                (string)($m['direction'] ?? 'en-to-gu'),
                (string)($m['subject'] ?? 'GENERAL'),
                $src,
                $tr,
                (string)($m['provider'] ?? 'gemini-api'),
                (string)($m['model'] ?? ''),
                (int)($m['hit_count'] ?? 1),
                !empty($m['edited_by_sme']) ? 1 : 0,
            ]);
            $counts['translationMemory']++;
        }

        foreach (($data['mcqSolutions'] ?? []) as $q) {
            if (empty($q['question_hash'])) {
                continue;
            }
            $stmt = $pdo->prepare(
                'INSERT INTO mcq_solutions
                 (question_hash, course_id, subject_id, chapter_id, course_name, subject, chapter, practice, subtopic, difficulty, category, answer, medium, en_json, gu_json, hit_count, edited_by_sme)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   en_json = COALESCE(VALUES(en_json), en_json),
                   gu_json = COALESCE(VALUES(gu_json), gu_json)'
            );
            $stmt->execute([
                (string)$q['question_hash'],
                isset($q['course_id']) && $q['course_id'] ? ($courseMap[(int)$q['course_id']] ?? (int)$q['course_id']) : null,
                isset($q['subject_id']) && $q['subject_id'] ? ($subjectMap[(int)$q['subject_id']] ?? (int)$q['subject_id']) : null,
                isset($q['chapter_id']) && $q['chapter_id'] ? ($chapterMap[(int)$q['chapter_id']] ?? (int)$q['chapter_id']) : null,
                (string)($q['course_name'] ?? ''),
                (string)($q['subject'] ?? 'GENERAL'),
                (string)($q['chapter'] ?? ''),
                (string)($q['practice'] ?? ''),
                (string)($q['subtopic'] ?? ''),
                (string)($q['difficulty'] ?? 'Medium'),
                (string)($q['category'] ?? 'Numerical'),
                (string)($q['answer'] ?? '1'),
                (string)($q['medium'] ?? 'English'),
                $q['en_json'] ?? null,
                $q['gu_json'] ?? null,
                (int)($q['hit_count'] ?? 1),
                !empty($q['edited_by_sme']) ? 1 : 0,
            ]);
            $counts['mcqSolutions']++;
        }

        foreach (($data['mcqBatches'] ?? []) as $b) {
            if (empty($b['file_name'])) {
                continue;
            }
            $stmt = $pdo->prepare(
                'INSERT INTO mcq_batches
                 (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, ollama_hits, active_engines, error_msg, created_by_user_id, created_by_name, source_content, payload_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                (string)$b['file_name'],
                (string)($b['chapter_name'] ?? 'Chapter'),
                isset($b['course_id']) && $b['course_id'] ? ($courseMap[(int)$b['course_id']] ?? (int)$b['course_id']) : null,
                isset($b['subject_id']) && $b['subject_id'] ? ($subjectMap[(int)$b['subject_id']] ?? (int)$b['subject_id']) : null,
                isset($b['chapter_id']) && $b['chapter_id'] ? ($chapterMap[(int)$b['chapter_id']] ?? (int)$b['chapter_id']) : null,
                (string)($b['course_name'] ?? ''),
                (string)($b['mode'] ?? 'solve'),
                (string)($b['direction'] ?? 'en-to-gu'),
                (string)($b['subject'] ?? 'GENERAL'),
                (int)($b['total_questions'] ?? 0),
                (int)($b['cache_hits'] ?? 0),
                (string)($b['status'] ?? 'completed'),
                (int)($b['processed_count'] ?? 0),
                (int)($b['total_count'] ?? 0),
                (int)($b['gemini_hits'] ?? 0),
                (int)($b['ollama_hits'] ?? 0),
                (string)($b['active_engines'] ?? ''),
                (string)($b['error_msg'] ?? ''),
                $b['created_by_user_id'] ?? null,
                (string)($b['created_by_name'] ?? ''),
                (string)($b['source_content'] ?? ''),
                (string)($b['payload_json'] ?? '{}'),
            ]);
            $counts['batches']++;
        }

        if (is_array($data['settings'] ?? null)) {
            foreach ($data['settings'] as $k => $v) {
                if ($k === 'gemini_api_key') {
                    continue;
                }
                set_setting($pdo, (string)$k, (string)$v);
                $counts['settingsRestored']++;
            }
        }

        $pdo->commit();
        return $counts;
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail_out('Database import failed: ' . $e->getMessage(), 500);
    }
    return [];
}
