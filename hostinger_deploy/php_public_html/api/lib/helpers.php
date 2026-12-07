<?php
declare(strict_types=1);

const DEFAULT_TRANSLATION_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_SOLVER_MODEL = 'gemini-3.5-flash-lite';

const PREFERRED_MODEL_ORDER = [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3-flash-preview',
    'gemini-3.1-pro-preview',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
];

const ROLE_PERMISSIONS_MAP = [
    'admin' => [
        'canRunAi' => true,
        'canEditMcq' => true,
        'canManageCourses' => true,
        'canApproveGlossary' => true,
        'canExportData' => true,
        'canManageSettings' => true,
        'canBackupRestore' => true,
        'canManageUsers' => true,
    ],
    'sme_editor' => [
        'canRunAi' => true,
        'canEditMcq' => true,
        'canManageCourses' => true,
        'canApproveGlossary' => true,
        'canExportData' => true,
        'canManageSettings' => false,
        'canBackupRestore' => false,
        'canManageUsers' => false,
    ],
    'translator' => [
        'canRunAi' => true,
        'canEditMcq' => true,
        'canManageCourses' => false,
        'canApproveGlossary' => false,
        'canExportData' => true,
        'canManageSettings' => false,
        'canBackupRestore' => false,
        'canManageUsers' => false,
    ],
    'viewer' => [
        'canRunAi' => false,
        'canEditMcq' => false,
        'canManageCourses' => false,
        'canApproveGlossary' => false,
        'canExportData' => true,
        'canManageSettings' => false,
        'canBackupRestore' => false,
        'canManageUsers' => false,
    ],
];

function json_out($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail_out(string $message, int $status = 400): void
{
    json_out(['error' => $message], $status);
}

function json_input(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function normalize_text(string $value): string
{
    $value = str_replace(["\r\n", "\r"], "\n", trim($value));
    $lines = array_map(static function (string $line): string {
        return preg_replace('/[ \t]+/u', ' ', trim($line)) ?? trim($line);
    }, explode("\n", $value));
    return implode("\n", $lines);
}

function normalize_en_key(string $value): string
{
    $clean = normalize_text($value);
    $clean = preg_replace('/\s+/u', ' ', $clean) ?? $clean;
    return mb_strtolower($clean, 'UTF-8');
}

function normalize_gu_key(string $value): string
{
    $clean = normalize_text($value);
    return preg_replace('/\s+/u', ' ', $clean) ?? $clean;
}

function detect_language_script(string $text): string
{
    return preg_match('/[\x{0A80}-\x{0AFF}]/u', $text) === 1 ? 'gu' : 'en';
}

function sanitize_mathjax_text(string $text): string
{
    if ($text === '') {
        return '';
    }
    // Restore literal control characters caused when single backslashes (\t, \b, \f, \r, \n) in JSON decoded before LaTeX commands
    $out = str_replace(["\x08", "\f"], ['\\b', '\\f'], $text);
    $out = preg_replace('/\t(?=(?:au|heta|an|imes|ext|ilde|riangle|o\b|op\b))/u', '\\t', $out) ?? $out;
    $out = preg_replace('/\r(?=(?:ho|ight))/u', '\\r', $out) ?? $out;

    // Collapse accidental over-escaped JSON backslashes (\\tau, \\mathrm, \\,) back to single LaTeX backslash (\tau, \mathrm, \,)
    $out = preg_replace('/\\\\\\\\(?=[a-zA-Z,])/', '\\', $out) ?? $out;

    // Normalize fill-in-the-blank math blocks ($\_\_\_\_$, $____$, \(\_\_\_\_\), \myline, \mc)
    $out = preg_replace('/\$\s*(?:\\\\?_){2,}\s*\$/u', '$\\underline{\\hspace{3em}}$', $out) ?? $out;
    $out = preg_replace('/\\\\\(\s*(?:\\\\?_){2,}\s*\\\\\)/u', '$\\underline{\\hspace{3em}}$', $out) ?? $out;
    $out = preg_replace('/\\\\(?:myline|mc)\b/u', '\\underline{\\hspace{3em}}', $out) ?? $out;

    // Normalize stray Angstrom outside math or bare \AA
    $out = str_replace('Å', '$\\AA$', $out);
    $out = str_replace('$$\\AA$$', '$\\AA$', $out);

    // Ensure multi-character or signed superscripts/subscripts inside $...$ / \(...\) use curly braces
    $out = preg_replace_callback('/(\$\$[\s\S]*?\$\$|\\\\\[[\s\S]*?\\\\\]|\\\\\([\s\S]*?\\\\\)|\$[^$\n]+?\$)/u', static function (array $m): string {
        $block = $m[1];
        $block = preg_replace('/(?:\\\\?_){2,}/u', '\\underline{\\hspace{3em}}', $block) ?? $block;
        $block = preg_replace('/([_^])\s*([+-]?\d{2,}|[+-]\d|[+-][a-zA-Z]|[a-zA-Z]{2,})(?![0-9a-zA-Z}])/u', '$1{$2}', $block) ?? $block;
        return $block;
    }, $out) ?? $out;

    return $out;
}

function clean_json_fence(string $raw): string
{
    $trimmed = trim($raw);
    if (preg_match('/^```(?:json)?\s*([\s\S]*?)\s*```$/i', $trimmed, $m)) {
        return trim($m[1]);
    }
    $firstObj = strpos($trimmed, '{');
    $firstArr = strpos($trimmed, '[');
    if ($firstObj === false && $firstArr === false) {
        return $trimmed;
    }
    if ($firstArr !== false && ($firstObj === false || $firstArr < $firstObj)) {
        $last = strrpos($trimmed, ']');
        return $last !== false ? substr($trimmed, $firstArr, $last - $firstArr + 1) : $trimmed;
    }
    $last = strrpos($trimmed, '}');
    return ($firstObj !== false && $last !== false) ? substr($trimmed, $firstObj, $last - $firstObj + 1) : $trimmed;
}

function repair_json_latex_escapes(string $jsonStr): string
{
    // First protect valid LaTeX commands starting with t/r/b/f/n so json_decode never turns \tau -> <TAB>au or \frac -> <FF>rac
    $protected = preg_replace(
        '/(?<!\\\\)\\\\(?=(?:frac|forall|theta|tau|tan|times|text|tilde|to\b|top\b|triangle|rightarrow|rho|right|beta|bar|binom|begin|nu|nabla|neq|not\b|nparallel))/u',
        '\\\\\\\\',
        $jsonStr
    ) ?? $jsonStr;
    // Escape any remaining invalid single backslash escapes (not \" \\ \/ \b \f \n \r \t \uXXXX)
    return preg_replace('/\\\\(?!(["\\\\\/bfnrt]|u[0-9a-fA-F]{4}))/', '\\\\\\\\', $protected) ?? $protected;
}

function safe_json_decode_with_latex_repair(string $raw)
{
    $clean = clean_json_fence($raw);
    $preRepaired = repair_json_latex_escapes($clean);
    $decoded = json_decode($preRepaired, true);
    if (json_last_error() === JSON_ERROR_NONE) {
        return $decoded;
    }
    $decoded = json_decode($clean, true);
    if (json_last_error() === JSON_ERROR_NONE) {
        return $decoded;
    }
    throw new RuntimeException('Failed to parse JSON response: ' . json_last_error_msg());
}

function normalize_question_record(array $q, int $idx = 0, string $fallbackChapter = 'NEET/JEE Chapter'): array
{
    $questionText = sanitize_mathjax_text((string)($q['question'] ?? $q['Question'] ?? ''));
    $opt1 = sanitize_mathjax_text((string)($q['option1'] ?? $q['a'] ?? $q['A'] ?? ''));
    $opt2 = sanitize_mathjax_text((string)($q['option2'] ?? $q['b'] ?? $q['B'] ?? ''));
    $opt3 = sanitize_mathjax_text((string)($q['option3'] ?? $q['c'] ?? $q['C'] ?? ''));
    $opt4 = sanitize_mathjax_text((string)($q['option4'] ?? $q['d'] ?? $q['D'] ?? ''));
    $exp = sanitize_mathjax_text((string)($q['Explanation'] ?? $q['explanation'] ?? ''));

    $ansRaw = trim((string)($q['Answer'] ?? $q['answer'] ?? '1'));
    $ansMap = ['A' => '1', 'a' => '1', 'B' => '2', 'b' => '2', 'C' => '3', 'c' => '3', 'D' => '4', 'd' => '4'];
    $ans = $ansMap[$ansRaw] ?? (in_array($ansRaw, ['1', '2', '3', '4'], true) ? $ansRaw : '1');

    $combined = $questionText . ' ' . $exp;
    $medium = (string)($q['medium'] ?? (detect_language_script($combined) === 'gu' ? 'ગુજરાતી' : 'English'));
    $difficulty = (string)($q['difficulty'] ?? 'Medium');
    if (!in_array($difficulty, ['Easy', 'Medium', 'Hard'], true)) {
        $difficulty = 'Medium';
    }

    return [
        'question' => $questionText,
        'question_images' => is_array($q['question_images'] ?? null) ? array_values($q['question_images']) : [],
        'option1' => $opt1,
        'option1_images' => is_array($q['option1_images'] ?? null) ? array_values($q['option1_images']) : [],
        'option2' => $opt2,
        'option2_images' => is_array($q['option2_images'] ?? null) ? array_values($q['option2_images']) : [],
        'option3' => $opt3,
        'option3_images' => is_array($q['option3_images'] ?? null) ? array_values($q['option3_images']) : [],
        'option4' => $opt4,
        'option4_images' => is_array($q['option4_images'] ?? null) ? array_values($q['option4_images']) : [],
        'Answer' => $ans,
        'Explanation' => $exp,
        'explanation_images' => is_array($q['explanation_images'] ?? null) ? array_values($q['explanation_images']) : [],
        'course' => (string)($q['course'] ?? 'NEET / JEE'),
        'subjectname' => strtoupper((string)($q['subjectname'] ?? $q['subject'] ?? 'SCIENCE')),
        'chapter' => (string)($q['chapter'] ?? $fallbackChapter),
        'practice' => (string)($q['practice'] ?? ('Q' . ($idx + 1))),
        'subtopic' => (string)($q['subtopic'] ?? 'Core Concept'),
        'medium' => $medium,
        'difficulty' => $difficulty,
        'category' => (string)($q['category'] ?? 'Conceptual'),
        'question_type' => (string)($q['question_type'] ?? 'MCQ'),
        'marks' => (string)($q['marks'] ?? '4'),
    ];
}

function compute_question_hash(array $q): string
{
    $parts = [
        normalize_en_key((string)($q['question'] ?? '')),
        normalize_en_key((string)($q['option1'] ?? '')),
        normalize_en_key((string)($q['option2'] ?? '')),
        normalize_en_key((string)($q['option3'] ?? '')),
        normalize_en_key((string)($q['option4'] ?? '')),
    ];
    return hash('sha256', implode('||', $parts));
}

function extract_markdown_images(string $segment): array
{
    $urls = [];
    if (preg_match_all('/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i', $segment, $m)) {
        foreach ($m[1] as $u) {
            $urls[] = trim($u);
        }
    }
    if (preg_match_all('/<img[^>]+src=["\'](https?:\/\/[^"\']+)["\']/i', $segment, $m2)) {
        foreach ($m2[1] as $u) {
            $urls[] = trim($u);
        }
    }
    return array_values(array_unique(array_filter($urls)));
}

function is_heading_only_block(string $block): bool
{
    $lines = array_values(array_filter(array_map('trim', explode("\n", trim($block))), static fn(string $l): bool => $l !== '' && !preg_match('/^---+\s*$/', $l)));
    if (empty($lines)) {
        return true;
    }
    // Every line is a markdown heading (# Title, ## CHPTER 14, ### Practice: ...) or bold section banner without numbered MCQ or options
    $hasQuestionMarker = preg_match('/(?:^|\n)\s*(?:\*{0,2}(?:Q(?:uestion)?\.?\s*\d+|\d+\s*[.)])|\([A-D1-4]\))/im', $block) === 1;
    if ($hasQuestionMarker) {
        return false;
    }
    foreach ($lines as $line) {
        if (!preg_match('/^#{1,6}\s+/', $line) && !preg_match('/^\*\*[^*]{2,80}\*\*$/', $line)) {
            return false;
        }
    }
    return true;
}

function split_markdown_into_segments(string $content): array
{
    $normalized = str_replace(["\r\n", "\r"], "\n", trim($content));
    if ($normalized === '') {
        return [];
    }

    // Prefer explicit "## Question N" headers if present
    if (preg_match('/^##\s*Question\s+\d+\b/im', $normalized) === 1) {
        $parts = preg_split('/(?=(?:^|\n)##\s*Question\s+\d+\b)/i', $normalized, -1, PREG_SPLIT_NO_EMPTY);
    } elseif (preg_match('/\n\s*---+\s*\n/', $normalized) === 1) {
        $parts = preg_split('/\n\s*---+\s*\n/', $normalized);
    } else {
        // Split on numbered question headers (1., 1), **1., Q1., Q.1) or markdown section headings
        $parts = preg_split('/(?=^\s*(?:\*{0,2}(?:Q(?:uestion)?\.?\s*\d+|\d+\s*[.)])|#{1,3}\s+(?:Practice|Topic|Section|Chapter|Chp?ter)\b))/im', $normalized, -1, PREG_SPLIT_NO_EMPTY);
    }

    if (!is_array($parts) || count($parts) === 0) {
        return is_heading_only_block($normalized) ? [] : [$normalized];
    }

    $segments = [];
    $pendingHeading = '';
    foreach ($parts as $p) {
        $trim = trim($p);
        if ($trim === '' || mb_strlen($trim, 'UTF-8') <= 3) {
            continue;
        }
        if (is_heading_only_block($trim)) {
            $cleanHeading = trim(preg_replace('/^#{1,6}\s*/m', '', $trim) ?? $trim);
            $pendingHeading = $pendingHeading !== '' ? ($pendingHeading . ' | ' . $cleanHeading) : $cleanHeading;
            continue;
        }
        if ($pendingHeading !== '') {
            $trim = "[Section/Practice Context: {$pendingHeading}]\n" . $trim;
            $pendingHeading = '';
        }
        $segments[] = $trim;
    }

    return count($segments) > 0 ? $segments : (is_heading_only_block($normalized) ? [] : [$normalized]);
}

function parse_batch_source_items(string $sourceContent, string $fallbackChapter): array
{
    $trimmed = trim($sourceContent);
    if ($trimmed !== '' && ($trimmed[0] === '[' || $trimmed[0] === '{')) {
        try {
            $decoded = safe_json_decode_with_latex_repair($trimmed);
            $arr = null;
            if (is_array($decoded) && array_is_list($decoded)) {
                $arr = $decoded;
            } elseif (is_array($decoded['questions'] ?? null)) {
                $arr = $decoded['questions'];
                if (!empty($decoded['chapterName'])) {
                    $fallbackChapter = (string)$decoded['chapterName'];
                }
            }
            if (is_array($arr) && count($arr) > 0) {
                $items = [];
                foreach ($arr as $idx => $item) {
                    if (is_array($item)) {
                        $items[] = [
                            'kind' => 'json',
                            'raw' => $item,
                            'normalized' => normalize_question_record($item, $idx, $fallbackChapter),
                        ];
                    }
                }
                if (count($items) > 0) {
                    return $items;
                }
            }
        } catch (Throwable $e) {
            // Fall through to markdown splitting
        }
    }

    $segments = split_markdown_into_segments($sourceContent);
    $items = [];
    foreach ($segments as $idx => $seg) {
        $items[] = [
            'kind' => 'markdown',
            'segment' => $seg,
            'index' => $idx,
        ];
    }
    return $items;
}

function normalize_permissions(string $role, ?array $raw = null, ?array $presets = null): array
{
    $allPresets = $presets ?? ROLE_PERMISSIONS_MAP;
    $base = $allPresets[$role] ?? ROLE_PERMISSIONS_MAP[$role] ?? ROLE_PERMISSIONS_MAP['viewer'];
    $result = $base;
    if (is_array($raw)) {
        foreach (array_keys(ROLE_PERMISSIONS_MAP['admin']) as $key) {
            if (array_key_exists($key, $raw)) {
                $result[$key] = (bool)$raw[$key];
            }
        }
    }
    // Admin always retains user management
    if ($role === 'admin') {
        $result['canManageUsers'] = true;
    }
    return $result;
}
