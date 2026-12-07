<?php
declare(strict_types=1);

require_once __DIR__ . '/lib/helpers.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/gemini.php';

@set_time_limit(120);

set_exception_handler(static function (Throwable $e): void {
    $code = (int)$e->getCode();
    $status = ($code >= 400 && $code < 500) ? $code : 500;
    if (str_contains($e->getMessage(), 'Gemini API key is not configured')) {
        $status = 400;
    }
    json_out(['error' => $e->getMessage()], $status);
});

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$rawUri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = preg_replace('#^/api#', '', $rawUri) ?: '/';
$path = '/' . trim($path, '/');

if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Health check (works even before DB setup if we catch PDO gracefully, or shows MySQL status)
if ($method === 'GET' && $path === '/health') {
    try {
        $pdo = get_pdo();
        $pdo->query('SELECT 1');
        json_out([
            'status' => 'ok',
            'runtime' => 'php-mysql',
            'phpVersion' => PHP_VERSION,
            'db' => get_db_label(),
        ]);
    } catch (Throwable $e) {
        json_out([
            'status' => 'setup_required',
            'runtime' => 'php-mysql',
            'error' => $e->getMessage(),
        ], 503);
    }
}

$pdo = get_pdo();

// Public Auth Routes
if ($method === 'GET' && $path === '/auth/status') {
    json_out(get_auth_status($pdo));
}

if ($method === 'POST' && $path === '/auth/setup') {
    $in = json_input();
    $user = setup_initial_admin(
        $pdo,
        (string)($in['username'] ?? ''),
        (string)($in['displayName'] ?? ''),
        (string)($in['password'] ?? '')
    );
    json_out(['ok' => true, 'user' => $user], 201);
}

if ($method === 'POST' && $path === '/auth/login') {
    $in = json_input();
    $user = login_with_credentials(
        $pdo,
        (string)($in['username'] ?? ''),
        (string)($in['password'] ?? '')
    );
    json_out(['ok' => true, 'user' => $user]);
}

if ($method === 'POST' && $path === '/auth/logout') {
    $token = get_session_token_from_cookie();
    if ($token !== '') {
        $pdo->prepare('DELETE FROM user_sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
    }
    clear_session_cookie();
    json_out(['ok' => true]);
}

// All other /api/* routes require authenticated user
$currentUser = require_auth($pdo);

// ---------- Users & Dynamic Role Checkboxes ----------

if ($method === 'GET' && $path === '/users') {
    require_permission($pdo, 'canManageUsers');
    $presets = get_role_presets($pdo);
    $rows = $pdo->query('SELECT * FROM users ORDER BY id ASC')->fetchAll();
    $users = array_map(static fn(array $r): array => format_user_row($r, $presets), $rows);
    json_out(['users' => $users, 'rolePresets' => $presets]);
}

if ($method === 'POST' && $path === '/users') {
    require_permission($pdo, 'canManageUsers');
    $in = json_input();
    $username = trim((string)($in['username'] ?? ''));
    $displayName = trim((string)($in['displayName'] ?? $username));
    $password = (string)($in['password'] ?? '');
    $role = (string)($in['role'] ?? 'translator');
    if (!in_array($role, ['admin', 'sme_editor', 'translator', 'viewer'], true)) {
        fail_out('Invalid role specified.', 400);
    }
    if (strlen($username) < 3 || strlen($password) < 4) {
        fail_out('Username (>= 3 chars) and password (>= 4 chars) are required.', 400);
    }
    $presets = get_role_presets($pdo);
    $perms = normalize_permissions($role, is_array($in['permissions'] ?? null) ? $in['permissions'] : null, $presets);
    $hash = password_hash($password, PASSWORD_BCRYPT);
    $isActive = array_key_exists('isActive', $in) ? (!empty($in['isActive']) ? 1 : 0) : 1;

    try {
        $stmt = $pdo->prepare(
            'INSERT INTO users (username, display_name, role, permissions_json, password_hash, is_active)
             VALUES (?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([$username, $displayName, $role, json_encode($perms, JSON_UNESCAPED_UNICODE), $hash, $isActive]);
        $id = (int)$pdo->lastInsertId();
        $row = $pdo->query("SELECT * FROM users WHERE id = {$id}")->fetch();
        json_out(['user' => format_user_row($row, $presets)], 201);
    } catch (Throwable $e) {
        fail_out('Failed to create user (username may already exist): ' . $e->getMessage(), 400);
    }
}

if (preg_match('#^/users/(\d+)$#', $path, $m)) {
    $uid = (int)$m[1];
    require_permission($pdo, 'canManageUsers');

    if ($method === 'PUT') {
        $in = json_input();
        $presets = get_role_presets($pdo);
        $stmt = $pdo->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
        $stmt->execute([$uid]);
        $existing = $stmt->fetch();
        if (!$existing) {
            fail_out('User not found.', 404);
        }

        $role = isset($in['role']) && in_array($in['role'], ['admin', 'sme_editor', 'translator', 'viewer'], true)
            ? (string)$in['role']
            : (string)$existing['role'];
        $displayName = isset($in['displayName']) ? trim((string)$in['displayName']) : (string)$existing['display_name'];
        $existingPerms = json_decode((string)$existing['permissions_json'], true);
        $permsInput = is_array($in['permissions'] ?? null) ? $in['permissions'] : (is_array($existingPerms) ? $existingPerms : null);
        $perms = normalize_permissions($role, $permsInput, $presets);
        $isActive = array_key_exists('isActive', $in) ? (!empty($in['isActive']) ? 1 : 0) : (int)$existing['is_active'];

        $pwHash = (string)$existing['password_hash'];
        if (!empty($in['password']) && is_string($in['password']) && strlen($in['password']) >= 4) {
            $pwHash = password_hash($in['password'], PASSWORD_BCRYPT);
        }

        $upd = $pdo->prepare(
            'UPDATE users SET display_name = ?, role = ?, permissions_json = ?, password_hash = ?, is_active = ? WHERE id = ?'
        );
        $upd->execute([$displayName, $role, json_encode($perms, JSON_UNESCAPED_UNICODE), $pwHash, $isActive, $uid]);
        $stmt->execute([$uid]);
        json_out(['user' => format_user_row($stmt->fetch(), $presets)]);
    }

    if ($method === 'DELETE') {
        if ($uid === (int)$currentUser['id']) {
            fail_out('Cannot delete the currently logged-in admin account.', 400);
        }
        $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$uid]);
        json_out(['deleted' => true]);
    }
}

if ($method === 'PUT' && preg_match('#^/roles/(admin|sme_editor|translator|viewer)$#', $path, $m)) {
    require_permission($pdo, 'canManageUsers');
    $role = $m[1];
    $in = json_input();
    $presets = get_role_presets($pdo);
    $presets[$role] = normalize_permissions($role, is_array($in['permissions'] ?? null) ? $in['permissions'] : null, $presets);
    set_setting($pdo, 'role_presets_json', json_encode($presets, JSON_UNESCAPED_UNICODE));

    if (!empty($in['applyToExistingUsers'])) {
        $upd = $pdo->prepare('UPDATE users SET permissions_json = ? WHERE role = ?');
        $upd->execute([json_encode($presets[$role], JSON_UNESCAPED_UNICODE), $role]);
    }

    $rows = $pdo->query('SELECT * FROM users ORDER BY id ASC')->fetchAll();
    $users = array_map(static fn(array $r): array => format_user_row($r, $presets), $rows);
    json_out(['rolePresets' => $presets, 'users' => $users]);
}

// ---------- Stats & Library ----------

if ($method === 'GET' && $path === '/stats') {
    json_out(get_stats($pdo));
}

if ($method === 'GET' && $path === '/library/tree') {
    json_out(['courses' => get_library_tree($pdo)]);
}

if ($method === 'POST' && $path === '/library/courses') {
    require_permission($pdo, 'canManageCourses');
    $in = json_input();
    $name = trim((string)($in['name'] ?? ''));
    if ($name === '') {
        fail_out('Course name is required.', 400);
    }
    $tag = trim((string)($in['tag'] ?? 'NCERT')) ?: 'NCERT';
    $desc = trim((string)($in['description'] ?? ''));
    $stmt = $pdo->prepare(
        'INSERT INTO courses (name, tag, description) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE tag = VALUES(tag), description = VALUES(description)'
    );
    $stmt->execute([$name, $tag, $desc]);
    $sel = $pdo->prepare('SELECT * FROM courses WHERE name = ? LIMIT 1');
    $sel->execute([$name]);
    $c = $sel->fetch();
    json_out(['course' => ['id' => (int)$c['id'], 'name' => $c['name'], 'tag' => $c['tag'], 'description' => $c['description'], 'created_at' => $c['created_at'], 'subjects' => []]], 201);
}

if ($method === 'DELETE' && preg_match('#^/library/courses/(\d+)$#', $path, $m)) {
    require_permission($pdo, 'canManageCourses');
    $pdo->prepare('DELETE FROM courses WHERE id = ?')->execute([(int)$m[1]]);
    json_out(['deleted' => true]);
}

if ($method === 'POST' && $path === '/library/subjects') {
    require_permission($pdo, 'canManageCourses');
    $in = json_input();
    $courseId = (int)($in['courseId'] ?? 0);
    $name = strtoupper(trim((string)($in['name'] ?? '')));
    if ($courseId <= 0 || $name === '') {
        fail_out('courseId and subject name are required.', 400);
    }
    $stmt = $pdo->prepare('INSERT IGNORE INTO subjects (course_id, name) VALUES (?, ?)');
    $stmt->execute([$courseId, $name]);
    $sel = $pdo->prepare('SELECT * FROM subjects WHERE course_id = ? AND name = ? LIMIT 1');
    $sel->execute([$courseId, $name]);
    $s = $sel->fetch();
    json_out(['subject' => ['id' => (int)$s['id'], 'course_id' => (int)$s['course_id'], 'name' => $s['name'], 'created_at' => $s['created_at'], 'chapters' => []]], 201);
}

if ($method === 'DELETE' && preg_match('#^/library/subjects/(\d+)$#', $path, $m)) {
    require_permission($pdo, 'canManageCourses');
    $pdo->prepare('DELETE FROM subjects WHERE id = ?')->execute([(int)$m[1]]);
    json_out(['deleted' => true]);
}

if ($method === 'POST' && $path === '/library/chapters') {
    require_permission($pdo, 'canManageCourses');
    $in = json_input();
    $subjectId = (int)($in['subjectId'] ?? 0);
    $name = trim((string)($in['name'] ?? ''));
    if ($subjectId <= 0 || $name === '') {
        fail_out('subjectId and chapter name are required.', 400);
    }
    $num = trim((string)($in['chapterNumber'] ?? ''));
    $desc = trim((string)($in['description'] ?? ''));
    $stmt = $pdo->prepare(
        'INSERT INTO chapters (subject_id, name, chapter_number, description) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE chapter_number = VALUES(chapter_number), description = VALUES(description)'
    );
    $stmt->execute([$subjectId, $name, $num, $desc]);
    $sel = $pdo->prepare('SELECT * FROM chapters WHERE subject_id = ? AND name = ? LIMIT 1');
    $sel->execute([$subjectId, $name]);
    $ch = $sel->fetch();
    json_out(['chapter' => ['id' => (int)$ch['id'], 'subject_id' => (int)$ch['subject_id'], 'name' => $ch['name'], 'chapter_number' => $ch['chapter_number'], 'description' => $ch['description'], 'created_at' => $ch['created_at'], 'batches' => [], 'totalQuestions' => 0]], 201);
}

if ($method === 'DELETE' && preg_match('#^/library/chapters/(\d+)$#', $path, $m)) {
    require_permission($pdo, 'canManageCourses');
    $pdo->prepare('DELETE FROM chapters WHERE id = ?')->execute([(int)$m[1]]);
    json_out(['deleted' => true]);
}

// ---------- Settings ----------

if ($method === 'POST' && $path === '/settings/api-key') {
    require_permission($pdo, 'canManageSettings');
    $in = json_input();
    $apiKey = trim((string)($in['apiKey'] ?? ''));
    if ($apiKey === '') {
        fail_out('Please paste a non-empty Gemini API key.', 400);
    }
    set_setting($pdo, 'gemini_api_key', $apiKey);

    try {
        $models = gemini_list_models($apiKey);
        set_setting($pdo, 'available_models', json_encode($models));
        $preferred = get_setting($pdo, 'default_model', DEFAULT_TRANSLATION_MODEL);
        if (!in_array($preferred, $models, true) && !empty($models)) {
            $preferred = $models[0];
            set_setting($pdo, 'default_model', $preferred);
        }
        $test = gemini_generate_smart($pdo, $preferred, 'Reply with: READY', '', false, $apiKey);
        json_out([
            'saved' => true,
            'verified' => true,
            'modelUsed' => $test['modelUsed'],
            'reply' => trim($test['text']),
            'stats' => get_stats($pdo),
        ]);
    } catch (Throwable $e) {
        json_out([
            'saved' => true,
            'verified' => false,
            'error' => $e->getMessage(),
            'stats' => get_stats($pdo),
        ]);
    }
}

if ($method === 'POST' && $path === '/settings/test-api-key') {
    require_permission($pdo, 'canManageSettings');
    $in = json_input();
    $key = trim((string)($in['apiKey'] ?? '')) ?: get_effective_api_key($pdo);
    $model = trim((string)($in['model'] ?? '')) ?: get_setting($pdo, 'default_model', DEFAULT_TRANSLATION_MODEL);
    if ($key === '') {
        fail_out('No Gemini API key configured.', 400);
    }
    try {
        $test = gemini_generate_smart($pdo, $model, 'Reply with: OK', '', false, $key);
        json_out([
            'ok' => true,
            'modelUsed' => $test['modelUsed'],
            'reply' => trim($test['text']),
            'stats' => get_stats($pdo),
        ]);
    } catch (Throwable $e) {
        json_out(['ok' => false, 'error' => $e->getMessage(), 'stats' => get_stats($pdo)], 400);
    }
}

if ($method === 'POST' && $path === '/settings/refresh-models') {
    require_permission($pdo, 'canManageSettings');
    $key = get_effective_api_key($pdo);
    if ($key === '') {
        fail_out('Configure Gemini API key first.', 400);
    }
    try {
        $models = gemini_list_models($key);
        set_setting($pdo, 'available_models', json_encode($models));
        $rec = $models[0] ?? DEFAULT_TRANSLATION_MODEL;
        json_out(['ok' => true, 'models' => $models, 'recommendedModel' => $rec, 'stats' => get_stats($pdo)]);
    } catch (Throwable $e) {
        fail_out('Failed to fetch models: ' . $e->getMessage(), 500);
    }
}

if ($method === 'POST' && $path === '/settings/model') {
    require_permission($pdo, 'canManageSettings');
    $in = json_input();
    $model = trim((string)($in['model'] ?? ''));
    if ($model === '') {
        fail_out('Model name is required.', 400);
    }
    set_setting($pdo, 'default_model', $model);
    json_out(['saved' => true, 'stats' => get_stats($pdo)]);
}

if ($method === 'GET' && $path === '/settings/ollama-status') {
    $cfg = get_engine_config($pdo);
    json_out([
        'online' => false,
        'url' => (string)($_GET['url'] ?? $cfg['ollamaUrl']),
        'models' => [],
        'hasTranslateGemma' => false,
        'hasGemma4' => false,
        'cloudNotice' => 'Running on Hostinger Cloud PHP + MySQL (Gemini API engine active).',
    ]);
}

if ($method === 'POST' && $path === '/settings/engine') {
    require_permission($pdo, 'canManageSettings');
    $cfg = set_engine_config($pdo, json_input());
    json_out(['saved' => true, 'engineConfig' => $cfg, 'stats' => get_stats($pdo)]);
}

// ---------- Translation & AI Processing ----------

if ($method === 'POST' && $path === '/translate') {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $text = (string)($in['text'] ?? '');
    if (trim($text) === '') {
        fail_out('Please provide non-empty text to translate.', 400);
    }
    $dir = (string)($in['direction'] ?? 'en-to-gu');
    if ($dir === 'auto') {
        $dir = detect_language_script($text) === 'gu' ? 'gu-to-en' : 'en-to-gu';
    }
    $res = translate_text_hybrid(
        $pdo,
        $text,
        $dir,
        (string)($in['subject'] ?? 'GENERAL'),
        (string)($in['model'] ?? DEFAULT_TRANSLATION_MODEL),
        !empty($in['bypassCache'])
    );
    json_out($res);
}

if ($method === 'POST' && $path === '/translate/batch') {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $rawQs = $in['questions'] ?? [];
    if (!is_array($rawQs) || count($rawQs) === 0) {
        fail_out('Missing questions array.', 400);
    }
    $direction = ($in['direction'] ?? 'en-to-gu') === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu';
    $chapterName = (string)($in['chapterName'] ?? 'NCERT Question Bank');
    $fileName = (string)($in['fileName'] ?? 'translated_ncert_mcqs.json');
    $model = (string)($in['model'] ?? DEFAULT_TRANSLATION_MODEL);
    $subjectName = strtoupper((string)($in['subjectName'] ?? 'GENERAL')) ?: 'GENERAL';

    $translated = [];
    $pairs = [];
    foreach ($rawQs as $idx => $rq) {
        if (!is_array($rq)) {
            continue;
        }
        $norm = normalize_question_record($rq, $idx, $chapterName);
        $tr = translate_mcq_question($pdo, $norm, $direction, $norm['subjectname'] ?: $subjectName, $model, !empty($in['bypassCache']));
        $en = $direction === 'en-to-gu' ? $norm : $tr;
        $gu = $direction === 'en-to-gu' ? $tr : $norm;
        save_mcq_solution($pdo, $tr, $direction === 'en-to-gu' ? 'gu' : 'en', ['en' => $en, 'gu' => $gu], [
            'courseId' => $in['courseId'] ?? null,
            'subjectId' => $in['subjectId'] ?? null,
            'chapterId' => $in['chapterId'] ?? null,
            'courseName' => $in['courseName'] ?? '',
            'subjectName' => $subjectName,
            'chapterName' => $chapterName,
        ]);
        $translated[] = $tr;
        $pairs[] = ['en' => $en, 'gu' => $gu, 'cacheHit' => false];
    }

    $payload = [
        'fileName' => $fileName,
        'chapterName' => $chapterName,
        'courseName' => (string)($in['courseName'] ?? ''),
        'subjectName' => $subjectName,
        'courseId' => $in['courseId'] ?? null,
        'subjectId' => $in['subjectId'] ?? null,
        'chapterId' => $in['chapterId'] ?? null,
        'questions' => $translated,
        'mode' => 'translate',
        'direction' => $direction,
        'cacheHits' => 0,
        'bilingualPairs' => $pairs,
    ];

    $pdo = ensure_pdo_alive($pdo);
    $ins = $pdo->prepare(
        'INSERT INTO mcq_batches (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, active_engines, created_by_user_id, created_by_name, source_content, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, "translate", ?, ?, ?, 0, "completed", ?, ?, ?, "gemini-api", ?, ?, ?, ?)'
    );
    $ins->execute([
        $fileName,
        $chapterName,
        $in['courseId'] ?? null,
        $in['subjectId'] ?? null,
        $in['chapterId'] ?? null,
        (string)($in['courseName'] ?? ''),
        $direction,
        $subjectName,
        count($translated),
        count($translated),
        count($translated),
        count($translated),
        $currentUser['id'],
        $currentUser['displayName'],
        (string)($in['sourceContent'] ?? ''),
        json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
    ]);
    $payload['batchId'] = (int)$pdo->lastInsertId();
    json_out($payload);
}

if ($method === 'POST' && $path === '/translate/document') {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $content = (string)($in['content'] ?? '');
    $fileName = (string)($in['fileName'] ?? 'document.md');
    if (trim($content) === '') {
        fail_out('Uploaded file content is empty.', 400);
    }
    if (get_effective_api_key($pdo) === '') {
        fail_out("Gemini API key is not configured. Click 'Setup API' or open Admin & Settings to save your GEMINI_API_KEY.", 400);
    }
    $direction = (string)($in['direction'] ?? 'auto');
    if ($direction === 'auto') {
        $direction = detect_language_script($content) === 'gu' ? 'gu-to-en' : 'en-to-gu';
    }
    $subject = strtoupper((string)($in['subject'] ?? 'GENERAL')) ?: 'GENERAL';
    $model = (string)($in['model'] ?? DEFAULT_TRANSLATION_MODEL);
    $isJson = str_ends_with(strtolower($fileName), '.json') || ($in['fileType'] ?? '') === 'json';

    $res = gemini_translate_document_chunked($pdo, $content, $direction, $subject, $model, !empty($in['bypassCache']));
    $pdo = ensure_pdo_alive($pdo);
    $fileType = $isJson ? 'json' : 'md';
    $chapName = trim((string)($in['chapterName'] ?? '')) ?: preg_replace('/\.(md|markdown|json)$/i', '', $fileName);
    $courseId = isset($in['courseId']) && $in['courseId'] ? (int)$in['courseId'] : null;
    $subjectId = isset($in['subjectId']) && $in['subjectId'] ? (int)$in['subjectId'] : null;
    $chapterId = isset($in['chapterId']) && $in['chapterId'] ? (int)$in['chapterId'] : null;
    $courseName = (string)($in['courseName'] ?? '');
    $subjectName = strtoupper((string)($in['subjectName'] ?? '')) ?: $subject;

    $docPayload = [
        'fileName' => $fileName,
        'chapterName' => $chapName,
        'courseName' => $courseName,
        'subjectName' => $subjectName,
        'courseId' => $courseId,
        'subjectId' => $subjectId,
        'chapterId' => $chapterId,
        'questions' => [],
        'mode' => 'translate-doc',
        'direction' => $direction,
        'cacheHits' => $res['cacheHits'],
        'translatedContent' => $res['translatedContent'],
        'fileType' => $fileType,
        'totalBlocks' => $res['totalBlocks'],
        'elapsedMs' => $res['elapsedMs'],
    ];

    $pdo = ensure_pdo_alive($pdo);
    $ins = $pdo->prepare(
        'INSERT INTO mcq_batches (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, active_engines, created_by_user_id, created_by_name, source_content, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, "translate-doc", ?, ?, 0, ?, "completed", ?, ?, ?, "gemini-api", ?, ?, ?, ?)'
    );
    $ins->execute([
        $fileName,
        $chapName,
        $courseId,
        $subjectId,
        $chapterId,
        $courseName,
        $direction,
        $subjectName,
        $res['cacheHits'],
        $res['totalBlocks'],
        $res['totalBlocks'],
        max(0, $res['totalBlocks'] - $res['cacheHits']),
        $currentUser['id'],
        $currentUser['displayName'],
        $content,
        json_encode($docPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
    ]);
    $batchId = (int)$pdo->lastInsertId();

    json_out([
        'batchId' => $batchId,
        'fileName' => $fileName,
        'fileType' => $fileType,
        'isMcqJson' => false,
        'direction' => $direction,
        'translatedContent' => $res['translatedContent'],
        'totalBlocks' => $res['totalBlocks'],
        'cacheHits' => $res['cacheHits'],
        'elapsedMs' => $res['elapsedMs'],
    ]);
}

if ($method === 'POST' && ($path === '/process' || $path === '/gemini/process')) {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $md = (string)($in['markdownContent'] ?? '');
    if (trim($md) === '') {
        fail_out('Missing markdownContent in request body.', 400);
    }
    $mode = ($in['mode'] ?? 'solve') === 'solve-and-translate' ? 'solve-and-translate' : 'solve';
    $direction = ($in['direction'] ?? 'en-to-gu') === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu';
    $targetMedium = (string)($in['targetMedium'] ?? 'auto');
    $solverModel = (string)($in['solverModel'] ?? DEFAULT_SOLVER_MODEL);
    $transModel = (string)($in['translationModel'] ?? DEFAULT_TRANSLATION_MODEL);
    $fileName = (string)($in['fileName'] ?? 'sme_mcq_session.json');
    $chapFallback = (string)($in['chapterName'] ?? 'NEET/JEE Chapter Analysis');

    $solved = solve_markdown_questions($pdo, $md, $solverModel, $targetMedium, $chapFallback);
    $pdo = ensure_pdo_alive($pdo);
    $questions = $solved['questions'];
    $pairs = [];

    if ($mode === 'solve-and-translate') {
        $translatedQs = [];
        foreach ($questions as $q) {
            $tr = translate_mcq_question($pdo, $q, $direction, $q['subjectname'] ?: 'GENERAL', $transModel);
            $pdo = ensure_pdo_alive($pdo);
            $en = $direction === 'en-to-gu' ? $q : $tr;
            $gu = $direction === 'en-to-gu' ? $tr : $q;
            save_mcq_solution($pdo, $tr, $direction === 'en-to-gu' ? 'gu' : 'en', ['en' => $en, 'gu' => $gu], $in);
            $translatedQs[] = $tr;
            $pairs[] = ['en' => $en, 'gu' => $gu, 'cacheHit' => false];
        }
        $questions = $translatedQs;
    } else {
        foreach ($questions as $q) {
            $lang = ($q['medium'] ?? '') === 'ગુજરાતી' ? 'gu' : 'en';
            save_mcq_solution($pdo, $q, $lang, null, $in);
        }
    }

    $payload = [
        'fileName' => $fileName,
        'chapterName' => (string)($in['chapterName'] ?: $solved['chapterName']),
        'courseName' => (string)($in['courseName'] ?? ''),
        'subjectName' => (string)($in['subjectName'] ?? ''),
        'courseId' => $in['courseId'] ?? null,
        'subjectId' => $in['subjectId'] ?? null,
        'chapterId' => $in['chapterId'] ?? null,
        'questions' => $questions,
        'mode' => $mode,
        'direction' => $direction,
        'cacheHits' => 0,
        'bilingualPairs' => !empty($pairs) ? $pairs : null,
    ];

    $pdo = ensure_pdo_alive($pdo);
    $ins = $pdo->prepare(
        'INSERT INTO mcq_batches (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, active_engines, created_by_user_id, created_by_name, source_content, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, "completed", ?, ?, ?, "gemini-api", ?, ?, ?, ?)'
    );
    $ins->execute([
        $fileName,
        $payload['chapterName'],
        $in['courseId'] ?? null,
        $in['subjectId'] ?? null,
        $in['chapterId'] ?? null,
        (string)($in['courseName'] ?? ''),
        $mode,
        $direction,
        strtoupper((string)($in['subjectName'] ?? 'GENERAL')) ?: 'GENERAL',
        count($questions),
        count($questions),
        count($questions),
        count($questions),
        $currentUser['id'],
        $currentUser['displayName'],
        $md,
        json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
    ]);
    $payload['batchId'] = (int)$pdo->lastInsertId();
    json_out($payload);
}

if ($method === 'POST' && $path === '/gemini/stream') {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $content = (string)($in['prompt'] ?? $in['markdownContent'] ?? '');
    if (trim($content) === '') {
        fail_out('Missing prompt/markdownContent.', 400);
    }
    $res = gemini_generate_smart($pdo, DEFAULT_SOLVER_MODEL, $content, sme_system_instruction(), false);
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache');
    echo 'data: ' . json_encode(['text' => $res['text']], JSON_UNESCAPED_UNICODE) . "\n\n";
    echo "data: [DONE]\n\n";
    exit;
}

// ---------- Glossary, Memory & Saved MCQ Solutions ----------

if ($method === 'GET' && $path === '/glossary') {
    $where = [];
    $params = [];
    if (!empty($_GET['search'])) {
        $q = '%' . trim((string)$_GET['search']) . '%';
        $where[] = '(english_term LIKE ? OR gujarati_term LIKE ? OR chapter LIKE ?)';
        array_push($params, $q, $q, $q);
    }
    if (!empty($_GET['subject']) && strtoupper((string)$_GET['subject']) !== 'ALL') {
        $where[] = 'UPPER(subject) = ?';
        $params[] = strtoupper((string)$_GET['subject']);
    }
    if (($_GET['verifiedOnly'] ?? '') === 'true') {
        $where[] = 'verified = 1';
    }
    $sql = 'SELECT * FROM glossary_terms' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY hit_count DESC, id DESC LIMIT 500';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        $r['id'] = (int)$r['id'];
        $r['verified'] = (bool)$r['verified'];
        $r['hit_count'] = (int)$r['hit_count'];
    }
    json_out(['items' => $rows, 'total' => count($rows)]);
}

if ($method === 'POST' && $path === '/glossary') {
    require_permission($pdo, 'canApproveGlossary');
    $item = upsert_glossary_term($pdo, json_input());
    if (!$item) {
        fail_out('english_term and gujarati_term are required.', 400);
    }
    json_out(['item' => $item], 201);
}

if (preg_match('#^/glossary/(\d+)$#', $path, $m)) {
    $gid = (int)$m[1];
    require_permission($pdo, 'canApproveGlossary');
    if ($method === 'PUT') {
        $in = json_input();
        $en = normalize_text((string)($in['english_term'] ?? ''));
        $gu = normalize_text((string)($in['gujarati_term'] ?? ''));
        $stmt = $pdo->prepare(
            'UPDATE glossary_terms SET english_term = ?, gujarati_term = ?, english_norm = ?, gujarati_norm = ?, subject = ?, ncert_class = ?, chapter = ?, verified = ? WHERE id = ?'
        );
        $stmt->execute([
            $en,
            $gu,
            normalize_en_key($en),
            normalize_gu_key($gu),
            strtoupper((string)($in['subject'] ?? 'GENERAL')),
            (string)($in['ncert_class'] ?? ''),
            (string)($in['chapter'] ?? ''),
            !empty($in['verified']) ? 1 : 0,
            $gid,
        ]);
        $row = $pdo->query("SELECT * FROM glossary_terms WHERE id = {$gid}")->fetch();
        json_out(['item' => $row]);
    }
    if ($method === 'DELETE') {
        $pdo->prepare('DELETE FROM glossary_terms WHERE id = ?')->execute([$gid]);
        json_out(['deleted' => true]);
    }
}

if ($method === 'POST' && $path === '/glossary/import') {
    require_permission($pdo, 'canApproveGlossary');
    $in = json_input();
    $count = 0;
    foreach (($in['entries'] ?? []) as $e) {
        if (is_array($e) && upsert_glossary_term($pdo, $e) !== null) {
            $count++;
        }
    }
    json_out(['imported' => $count]);
}

if ($method === 'GET' && $path === '/memory') {
    $where = [];
    $params = [];
    if (!empty($_GET['search'])) {
        $q = '%' . trim((string)$_GET['search']) . '%';
        $where[] = '(source_text LIKE ? OR translated_text LIKE ?)';
        array_push($params, $q, $q);
    }
    if (!empty($_GET['direction'])) {
        $where[] = 'direction = ?';
        $params[] = (string)$_GET['direction'];
    }
    if (!empty($_GET['subject']) && strtoupper((string)$_GET['subject']) !== 'ALL') {
        $where[] = 'UPPER(subject) = ?';
        $params[] = strtoupper((string)$_GET['subject']);
    }
    $sql = 'SELECT * FROM translation_memory' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY updated_at DESC LIMIT 300';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        $r['id'] = (int)$r['id'];
        $r['hit_count'] = (int)$r['hit_count'];
        $r['edited_by_sme'] = (bool)$r['edited_by_sme'];
    }
    json_out(['items' => $rows, 'total' => count($rows)]);
}

if (preg_match('#^/memory/(\d+)$#', $path, $m)) {
    $mid = (int)$m[1];
    require_permission($pdo, 'canApproveGlossary');
    if ($method === 'PUT') {
        $in = json_input();
        $pdo->prepare('UPDATE translation_memory SET translated_text = ?, edited_by_sme = 1 WHERE id = ?')
            ->execute([(string)($in['translated_text'] ?? ''), $mid]);
        $row = $pdo->query("SELECT * FROM translation_memory WHERE id = {$mid}")->fetch();
        json_out(['item' => $row]);
    }
    if ($method === 'DELETE') {
        $pdo->prepare('DELETE FROM translation_memory WHERE id = ?')->execute([$mid]);
        json_out(['deleted' => true]);
    }
}

if ($method === 'GET' && $path === '/mcq-solutions') {
    $where = [];
    $params = [];
    if (!empty($_GET['search'])) {
        $q = '%' . trim((string)$_GET['search']) . '%';
        $where[] = '(chapter LIKE ? OR en_json LIKE ? OR gu_json LIKE ?)';
        array_push($params, $q, $q, $q);
    }
    if (!empty($_GET['subject']) && strtoupper((string)$_GET['subject']) !== 'ALL') {
        $where[] = 'UPPER(subject) = ?';
        $params[] = strtoupper((string)$_GET['subject']);
    }
    if (!empty($_GET['medium'])) {
        $where[] = 'medium = ?';
        $params[] = (string)$_GET['medium'];
    }
    if (!empty($_GET['courseId'])) {
        $where[] = 'course_id = ?';
        $params[] = (int)$_GET['courseId'];
    }
    $sql = 'SELECT * FROM mcq_solutions' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY updated_at DESC LIMIT 300';
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $rows = $stmt->fetchAll();
    $items = array_map('format_mcq_solution_row', $rows);
    json_out(['items' => $items, 'total' => count($items)]);
}

if (preg_match('#^/mcq-solutions/(\d+)$#', $path, $m)) {
    $sid = (int)$m[1];
    if ($method === 'PUT') {
        require_permission($pdo, 'canEditMcq');
        $in = json_input();
        $lang = ($in['lang'] ?? 'en') === 'gu' ? 'gu' : 'en';
        $col = $lang === 'gu' ? 'gu_json' : 'en_json';
        $qJson = json_encode($in['question'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $pdo->prepare("UPDATE mcq_solutions SET {$col} = ?, edited_by_sme = 1 WHERE id = ?")->execute([$qJson, $sid]);
        $row = $pdo->query("SELECT * FROM mcq_solutions WHERE id = {$sid}")->fetch();
        json_out(['item' => format_mcq_solution_row($row)]);
    }
    if ($method === 'DELETE') {
        require_permission($pdo, 'canEditMcq');
        $pdo->prepare('DELETE FROM mcq_solutions WHERE id = ?')->execute([$sid]);
        json_out(['deleted' => true]);
    }
}

// ---------- Batch Job Queue (Incremental Execution Compatible with PHP) ----------

if ($method === 'GET' && $path === '/batches') {
    $where = '';
    $params = [];
    if (!empty($_GET['courseId'])) {
        $where = ' WHERE course_id = ?';
        $params[] = (int)$_GET['courseId'];
    }
    $stmt = $pdo->prepare("SELECT * FROM mcq_batches{$where} ORDER BY id DESC LIMIT 100");
    $stmt->execute($params);
    $items = array_map('format_batch_row', $stmt->fetchAll());
    json_out(['items' => $items, 'total' => count($items)]);
}

if ($method === 'POST' && $path === '/batches/start') {
    require_permission($pdo, 'canRunAi');
    $in = json_input();
    $sourceContent = (string)($in['sourceContent'] ?? '');
    $fileName = (string)($in['fileName'] ?? 'batch.md');
    $chapterName = (string)($in['chapterName'] ?? 'NCERT Chapter');
    $mode = in_array($in['mode'] ?? 'solve', ['solve', 'translate', 'solve-and-translate'], true) ? (string)$in['mode'] : 'solve';
    $direction = ($in['direction'] ?? 'en-to-gu') === 'gu-to-en' ? 'gu-to-en' : 'en-to-gu';
    $subjectName = strtoupper((string)($in['subjectName'] ?? 'GENERAL')) ?: 'GENERAL';

    $items = parse_batch_source_items($sourceContent, $chapterName);
    $total = count($items);
    if ($total === 0) {
        fail_out('No MCQs or content blocks detected in uploaded file.', 400);
    }
    if (get_effective_api_key($pdo) === '') {
        fail_out("Gemini API key is not configured. Click 'Setup API' or open Admin & Settings to save your GEMINI_API_KEY.", 400);
    }

    $initialPayload = [
        'fileName' => $fileName,
        'chapterName' => $chapterName,
        'courseName' => (string)($in['courseName'] ?? ''),
        'subjectName' => $subjectName,
        'courseId' => $in['courseId'] ?? null,
        'subjectId' => $in['subjectId'] ?? null,
        'chapterId' => $in['chapterId'] ?? null,
        'questions' => [],
        'mode' => $mode,
        'direction' => $direction,
        'cacheHits' => 0,
        'bilingualPairs' => [],
        '_queueItems' => $items,
    ];

    $stmt = $pdo->prepare(
        'INSERT INTO mcq_batches (file_name, chapter_name, course_id, subject_id, chapter_id, course_name, mode, direction, subject, total_questions, cache_hits, status, processed_count, total_count, gemini_hits, ollama_hits, active_engines, error_msg, created_by_user_id, created_by_name, source_content, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, "running", 0, ?, 0, 0, "gemini-api", "", ?, ?, ?, ?)'
    );
    $stmt->execute([
        $fileName,
        $chapterName,
        $in['courseId'] ?? null,
        $in['subjectId'] ?? null,
        $in['chapterId'] ?? null,
        (string)($in['courseName'] ?? ''),
        $mode,
        $direction,
        $subjectName,
        $total,
        $total,
        $currentUser['id'],
        $currentUser['displayName'],
        $sourceContent,
        json_encode($initialPayload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
    ]);
    $batchId = (int)$pdo->lastInsertId();
    $initialPayload['batchId'] = $batchId;
    unset($initialPayload['_queueItems']);

    json_out([
        'batchId' => $batchId,
        'status' => 'running',
        'processedCount' => 0,
        'totalCount' => $total,
        'payload' => $initialPayload,
    ], 201);
}

if (preg_match('#^/batches/(\d+)/status$#', $path, $m) && $method === 'GET') {
    $bid = (int)$m[1];
    $stmt = $pdo->prepare('SELECT * FROM mcq_batches WHERE id = ? LIMIT 1');
    $stmt->execute([$bid]);
    $row = $stmt->fetch();
    if (!$row) {
        fail_out('Batch not found.', 404);
    }

    $payload = json_decode((string)$row['payload_json'], true);
    if (!is_array($payload)) {
        $payload = ['questions' => [], 'bilingualPairs' => []];
    }

    $status = (string)$row['status'];
    $processed = (int)$row['processed_count'];
    $total = (int)$row['total_count'];
    $geminiHits = (int)$row['gemini_hits'];
    $cacheHits = (int)$row['cache_hits'];
    $errorMsg = (string)$row['error_msg'];

    // Process up to 3 pending MCQs per poll (in parallel curl_multi wave) for ~60 MCQs/min without LiteSpeed timeouts
    $queueItems = $payload['_queueItems'] ?? [];
    if ($status === 'running' && $processed < $total && isset($queueItems[$processed])) {
        $mode = (string)$row['mode'];
        $direction = (string)$row['direction'];
        $model = get_setting($pdo, 'default_model', DEFAULT_TRANSLATION_MODEL);
        $maxPerPoll = ($mode === 'solve-and-translate') ? 2 : 3;

        try {
            $mdWaveSegments = [];
            $jsonSlice = [];
            $advancedIndices = [];

            $cursor = $processed;
            while ($cursor < $total && isset($queueItems[$cursor]) && count($advancedIndices) < $maxPerPoll) {
                $item = $queueItems[$cursor];
                if (($item['kind'] ?? '') === 'markdown') {
                    $seg = (string)($item['segment'] ?? '');
                    if (is_heading_only_block($seg)) {
                        $processed++;
                        $cursor++;
                        continue;
                    }
                    $mdWaveSegments[$cursor] = $seg;
                    $advancedIndices[] = $cursor;
                } else {
                    $jsonSlice[$cursor] = $item['normalized'];
                    $advancedIndices[] = $cursor;
                    if (count($advancedIndices) >= 2) {
                        $cursor++;
                        break;
                    }
                }
                $cursor++;
            }

            $solvedByCursor = [];
            if (!empty($mdWaveSegments)) {
                $solvedByCursor = solve_markdown_wave_parallel(
                    $pdo,
                    $mdWaveSegments,
                    $model,
                    'auto',
                    (string)$row['chapter_name']
                );
                $pdo = ensure_pdo_alive($pdo);
            }

            foreach ($advancedIndices as $idxKey) {
                $newQuestions = [];
                if (isset($jsonSlice[$idxKey])) {
                    $q = $jsonSlice[$idxKey];
                    if ($mode === 'translate' || $mode === 'solve-and-translate') {
                        $tr = translate_mcq_question($pdo, $q, $direction, $q['subjectname'] ?: (string)$row['subject'], $model);
                        $pdo = ensure_pdo_alive($pdo);
                        $en = $direction === 'en-to-gu' ? $q : $tr;
                        $gu = $direction === 'en-to-gu' ? $tr : $q;
                        save_mcq_solution($pdo, $tr, $direction === 'en-to-gu' ? 'gu' : 'en', ['en' => $en, 'gu' => $gu], $payload);
                        $payload['bilingualPairs'][] = ['en' => $en, 'gu' => $gu, 'cacheHit' => false];
                        $newQuestions[] = $tr;
                    } else {
                        $solved = solve_markdown_questions($pdo, (string)$q['question'], $model, 'auto', (string)$row['chapter_name']);
                        $pdo = ensure_pdo_alive($pdo);
                        $newQuestions = !empty($solved['questions']) ? $solved['questions'] : [$q];
                        foreach ($newQuestions as $sq) {
                            save_mcq_solution($pdo, $sq, ($sq['medium'] ?? '') === 'ગુજરાતી' ? 'gu' : 'en', null, $payload);
                        }
                    }
                } elseif (isset($solvedByCursor[$idxKey])) {
                    foreach (($solvedByCursor[$idxKey]['questions'] ?? []) as $sq) {
                        if ($mode === 'solve-and-translate') {
                            $tr = translate_mcq_question($pdo, $sq, $direction, $sq['subjectname'] ?: (string)$row['subject'], $model);
                            $pdo = ensure_pdo_alive($pdo);
                            $en = $direction === 'en-to-gu' ? $sq : $tr;
                            $gu = $direction === 'en-to-gu' ? $tr : $sq;
                            save_mcq_solution($pdo, $tr, $direction === 'en-to-gu' ? 'gu' : 'en', ['en' => $en, 'gu' => $gu], $payload);
                            $payload['bilingualPairs'][] = ['en' => $en, 'gu' => $gu, 'cacheHit' => false];
                            $newQuestions[] = $tr;
                        } else {
                            $pdo = ensure_pdo_alive($pdo);
                            save_mcq_solution($pdo, $sq, ($sq['medium'] ?? '') === 'ગુજરાતી' ? 'gu' : 'en', null, $payload);
                            $newQuestions[] = $sq;
                        }
                    }
                }

                foreach ($newQuestions as $nq) {
                    $payload['questions'][] = $nq;
                }
                $processed++;
                $geminiHits++;
            }

            if ($processed >= $total) {
                $status = 'completed';
            }
        } catch (Throwable $e) {
            $status = 'error';
            $errorMsg = $e->getMessage();
        }

        $pdo = ensure_pdo_alive($pdo);
        $upd = $pdo->prepare(
            'UPDATE mcq_batches SET status = ?, processed_count = ?, total_questions = ?, gemini_hits = ?, cache_hits = ?, error_msg = ?, payload_json = ? WHERE id = ?'
        );
        $upd->execute([
            $status,
            $processed,
            count($payload['questions']),
            $geminiHits,
            $cacheHits,
            $errorMsg,
            json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            $bid,
        ]);
    }

    unset($payload['_queueItems']);
    $payload['batchId'] = $bid;

    json_out([
        'batchId' => $bid,
        'fileName' => (string)$row['file_name'],
        'chapterName' => (string)$row['chapter_name'],
        'status' => $status,
        'processedCount' => $processed,
        'totalCount' => $total,
        'cacheHits' => $cacheHits,
        'geminiHits' => $geminiHits,
        'ollamaHits' => 0,
        'activeEngines' => 'gemini-api',
        'mcqsPerMin' => ((string)$row['mode'] === 'solve-and-translate') ? 35 : 55,
        'errorMsg' => $errorMsg,
        'payload' => $payload,
    ]);
}

if (preg_match('#^/batches/(\d+)/pause$#', $path, $m) && $method === 'POST') {
    require_permission($pdo, 'canRunAi');
    $bid = (int)$m[1];
    $pdo->prepare('UPDATE mcq_batches SET status = "paused" WHERE id = ?')->execute([$bid]);
    $row = $pdo->query("SELECT * FROM mcq_batches WHERE id = {$bid}")->fetch();
    json_out(['status' => 'paused', 'batch' => format_batch_row($row)]);
}

if (preg_match('#^/batches/(\d+)/resume$#', $path, $m) && $method === 'POST') {
    require_permission($pdo, 'canRunAi');
    if (get_effective_api_key($pdo) === '') {
        fail_out("Gemini API key is not configured. Click 'Setup API' or open Admin & Settings to save your GEMINI_API_KEY.", 400);
    }
    $bid = (int)$m[1];
    $pdo->prepare('UPDATE mcq_batches SET status = "running", error_msg = "" WHERE id = ?')->execute([$bid]);
    json_out(['status' => 'running', 'batchId' => $bid]);
}

if (preg_match('#^/batches/(\d+)$#', $path, $m)) {
    $bid = (int)$m[1];
    if ($method === 'PUT') {
        require_permission($pdo, 'canEditMcq');
        $in = json_input();
        $payload = $in['payload'] ?? [];
        $pdo->prepare('UPDATE mcq_batches SET payload_json = ? WHERE id = ?')
            ->execute([json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $bid]);
        $row = $pdo->query("SELECT * FROM mcq_batches WHERE id = {$bid}")->fetch();
        json_out(['item' => format_batch_row($row), 'learnedCount' => 0]);
    }
    if ($method === 'DELETE') {
        require_permission($pdo, 'canManageCourses');
        $pdo->prepare('DELETE FROM mcq_batches WHERE id = ?')->execute([$bid]);
        json_out(['deleted' => true]);
    }
}

// ---------- Full Database Backup Export & Merge/Replace Import ----------

if ($method === 'GET' && $path === '/database/export') {
    require_permission($pdo, 'canBackupRestore');
    json_out(export_full_snapshot($pdo));
}

if ($method === 'POST' && $path === '/database/import') {
    require_permission($pdo, 'canBackupRestore');
    $in = json_input();
    $snapshot = $in['snapshot'] ?? $in;
    $mode = ($in['mode'] ?? 'merge') === 'replace' ? 'replace' : 'merge';
    $counts = import_full_snapshot($pdo, is_array($snapshot) ? $snapshot : [], $mode);
    json_out(['ok' => true, 'imported' => $counts, 'stats' => get_stats($pdo)]);
}

fail_out("Unknown API endpoint: {$method} {$path}", 404);
