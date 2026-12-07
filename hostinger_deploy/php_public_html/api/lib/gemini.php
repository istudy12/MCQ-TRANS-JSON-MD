<?php
declare(strict_types=1);

function gemini_http_request(string $url, string $method = 'GET', ?array $payload = null, int $timeoutSec = 60): array
{
    if (!function_exists('curl_init')) {
        throw new RuntimeException('PHP cURL extension is required for Gemini API calls.');
    }

    $ch = curl_init($url);
    $headers = ['Content-Type: application/json'];
    $opts = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeoutSec,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_SSL_VERIFYPEER => true,
    ];
    if ($method === 'POST') {
        $opts[CURLOPT_POST] = true;
        $opts[CURLOPT_POSTFIELDS] = json_encode($payload ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch);
    $err = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($body === false) {
        throw new RuntimeException('Gemini network error: ' . ($err ?: 'unknown cURL error'));
    }

    $decoded = json_decode($body, true);
    if ($code >= 400) {
        $msg = is_array($decoded) && isset($decoded['error']['message'])
            ? (string)$decoded['error']['message']
            : "Gemini HTTP {$code}";
        throw new RuntimeException($msg, $code);
    }

    return is_array($decoded) ? $decoded : [];
}

function gemini_list_models(string $apiKey): array
{
    $url = 'https://generativelanguage.googleapis.com/v1beta/models?key=' . urlencode($apiKey);
    $resp = gemini_http_request($url, 'GET', null, 20);
    $models = [];
    foreach (($resp['models'] ?? []) as $m) {
        $methods = $m['supportedGenerationMethods'] ?? [];
        $name = str_replace('models/', '', (string)($m['name'] ?? ''));
        if ($name !== '' && in_array('generateContent', $methods, true) && str_contains($name, 'gemini')) {
            $models[] = $name;
        }
    }
    return !empty($models) ? array_values(array_unique($models)) : PREFERRED_MODEL_ORDER;
}

function fetch_image_inline_parts(array $urls, int $maxImages = 2): array
{
    $parts = [];
    foreach (array_slice($urls, 0, $maxImages) as $url) {
        if (!preg_match('#^https?://#i', $url)) {
            continue;
        }
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_TIMEOUT => 8,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_USERAGENT => 'SME-NCERT-Studio/1.0',
        ]);
        $bytes = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $ctype = strtolower((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE));
        curl_close($ch);

        if (!is_string($bytes) || $bytes === '' || $code >= 400 || strlen($bytes) > 4 * 1024 * 1024) {
            continue;
        }
        $mime = 'image/jpeg';
        if (str_contains($ctype, 'png') || str_ends_with(strtolower(parse_url($url, PHP_URL_PATH) ?: ''), '.png')) {
            $mime = 'image/png';
        } elseif (str_contains($ctype, 'webp')) {
            $mime = 'image/webp';
        } elseif (str_contains($ctype, 'gif')) {
            $mime = 'image/gif';
        }
        $parts[] = [
            'inlineData' => [
                'mimeType' => $mime,
                'data' => base64_encode($bytes),
            ],
        ];
    }
    return $parts;
}

function gemini_generate_smart(
    PDO $pdo,
    string $preferredModel,
    string $prompt,
    string $systemInstruction = '',
    bool $jsonOutput = false,
    ?string $overrideApiKey = null,
    array $extraParts = []
): array {
    $apiKey = trim((string)($overrideApiKey ?? get_effective_api_key($pdo)));
    if ($apiKey === '') {
        throw new RuntimeException('Gemini API key is not configured. Open Settings and paste your GEMINI_API_KEY.');
    }

    $candidates = array_values(array_unique(array_filter(array_merge(
        [$preferredModel, get_setting($pdo, 'default_model', DEFAULT_TRANSLATION_MODEL)],
        PREFERRED_MODEL_ORDER
    ))));

    $userParts = array_merge([['text' => $prompt]], $extraParts);

    $lastError = null;
    foreach ($candidates as $modelName) {
        $url = sprintf(
            'https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent?key=%s',
            rawurlencode($modelName),
            urlencode($apiKey)
        );
        $body = [
            'contents' => [
                [
                    'role' => 'user',
                    'parts' => $userParts,
                ],
            ],
            'generationConfig' => [
                'temperature' => 0.15,
            ],
        ];
        if ($systemInstruction !== '') {
            $body['systemInstruction'] = [
                'parts' => [['text' => $systemInstruction]],
            ];
        }
        if ($jsonOutput) {
            $body['generationConfig']['responseMimeType'] = 'application/json';
        }

        try {
            $resp = gemini_http_request($url, 'POST', $body, 45);
            $text = '';
            $parts = $resp['candidates'][0]['content']['parts'] ?? [];
            foreach ($parts as $p) {
                if (isset($p['text'])) {
                    $text .= (string)$p['text'];
                }
            }
            if ($text !== '') {
                return ['text' => $text, 'modelUsed' => $modelName];
            }
        } catch (Throwable $e) {
            $lastError = $e;
            $code = (int)$e->getCode();
            $msg = strtolower($e->getMessage());
            $retryable = (
                in_array($code, [404, 429, 500, 502, 503, 504], true) ||
                str_contains($msg, 'not found') ||
                str_contains($msg, 'quota') ||
                str_contains($msg, 'high demand') ||
                str_contains($msg, 'overloaded') ||
                str_contains($msg, 'unavailable') ||
                str_contains($msg, 'try again') ||
                str_contains($msg, 'temporarily')
            );
            if (!$retryable) {
                throw $e;
            }
        }
    }

    throw $lastError ?? new RuntimeException('All Gemini model candidates failed.');
}

function sme_system_instruction(): string
{
    return "You are an elite Subject Matter Expert (SME) and Author for NCERT, GCERT, GSEB, NEET, JEE, KCET, and EAPCET entrance exams.\n"
        . "Your task is to analyze MCQs, verify the physics/chemistry/biology/math logic step-by-step, and output a structured solution bank adhering strictly to the national NEET/JEE standard JSON schema.\n\n"
        . "SCHEMA SPECIFICATION (MANDATORY FOR EACH QUESTION):\n"
        . "- \"question\": Exact question stem (excluding options). Preserve <strong>Assertion : </strong> / <strong>Reason : </strong> if present. NEVER add editorial notes like '*(Note: ...)*' or invent sample/placeholder questions.\n"
        . "- \"question_images\": Array of image URLs present in the question (empty array [] if none).\n"
        . "- \"option1\", \"option2\", \"option3\", \"option4\": Clean text of options 1/(A) to 4/(D) without duplicating option labels.\n"
        . "- \"option1_images\"..\"option4_images\": Array of option image URLs ([] if none).\n"
        . "- \"Answer\": Correct option number strictly as \"1\", \"2\", \"3\", or \"4\" (verify calculation and match against the 4 options).\n"
        . "- \"Explanation\": Clear step-by-step NCERT-aligned derivation with clean LaTeX ($...$) and HTML <br> line breaks.\n"
        . "- \"explanation_images\": []\n"
        . "- \"course\": e.g. \"NEET, JEE, NCERT\"\n"
        . "- \"subjectname\": \"PHYSICS\", \"CHEMISTRY\", \"BIOLOGY\", or \"MATHEMATICS\" in uppercase.\n"
        . "- \"chapter\": NCERT Chapter name.\n"
        . "- \"practice\": Specific topic / practice section name (from [Section/Practice Context] if provided, never \"Yes\").\n"
        . "- \"subtopic\": Specific concept subtopic.\n"
        . "- \"medium\": \"English\" or \"ગુજરાતી\".\n"
        . "- \"difficulty\": \"Easy\", \"Medium\", or \"Hard\".\n"
        . "- \"category\": \"Numerical\", \"Assertion and Reason\", \"Conceptual\", or \"Theoretical\".\n"
        . "- \"question_type\": \"MCQs\".\n"
        . "- \"marks\": \"4\".\n\n"
        . "PROACTIVE LATEX & JSON ESCAPING RULES:\n"
        . "- Use \\\\underline{\\\\hspace{3em}} inside math mode for fill-in-the-blanks; use \\\\AA for Angstrom; always wrap subscripts/superscripts in curly braces ($10^{-4}$, $x_{2}$).\n"
        . "- Use \\\\ce{...} ONLY for real chemical formulas/equations (e.g., $\\\\ce{H2SO4}$, $\\\\ce{CO2}$). NEVER wrap Physics variables like $V_0$, $p\\\\text{-}n$, $I\\\\text{-}V$, $R$ inside \\\\ce{...}.\n"
        . "- DOUBLE-ESCAPE EVERY LaTeX backslash inside JSON strings (e.g., \"\\\\\\\\tau\", \"\\\\\\\\theta\", \"\\\\\\\\frac{a}{b}\", \"\\\\\\\\mu_{e}\") so JSON parsing never turns \\\\tau into a TAB character.";
}

function gcert_gseb_ncert_translation_instruction(): string
{
    return "Act as a senior textbook translator and academic editor for GCERT (Gujarat Council of Educational Research and Training), GSEB (Gujarat Secondary and Higher Secondary Education Board), and NCERT for Class 9 to 12 Science and Mathematics (including GUJCET, NEET, and JEE).\n"
        . "Your ONLY goal is to produce 100% accurate, natural, textbook-grade translations between English and Gujarati (EN <-> GU) by following these strict linguistic and academic rules:\n\n"
        . "1. Official Textbook Terminology (શુદ્ધ પાઠ્યપુસ્તક પરિભાષા):\n"
        . "- Use exact GCERT / GSEB / NCERT Gujarati textbook terms instead of literal Google-style or spoken Gujarati:\n"
        . "  Force = બળ (never તાકાત/જોર), Velocity = વેગ, Speed = ઝડપ, Displacement = સ્થાનાંતર (use વિસ્થાપન strictly for chemical displacement reaction = વિસ્થાપન પ્રક્રિયા), Acceleration = પ્રવેગ, Retardation = પ્રતિપ્રવેગ, Momentum = વેગમાન, Impulse = આઘાત, Torque = ટોર્ક / બળની ચાકમાત્રા, Moment of Inertia = જડત્વની ચાકમાત્રા, Electric Charge = વિદ્યુતભાર, Current = વિદ્યુતપ્રવાહ, Potential Difference = વિદ્યુતસ્થિતિમાનનો તફાવત, Thermodynamics = ઉષ્માગતિકી, Equilibrium = સંતુલન, Stoichiometry = તત્વયોગમિતિ, Mole Fraction = મોલ અંશ, Oxidation = ઓક્સિડેશન / ઉપચયન, Reduction = રિડક્શન / અપચયન, Mitosis = સમભાજન, Meiosis = અર્ધીકરણ, Heredity = આનુવંશિકતા, Evolution = ઉદ્વિકાસ, Differentiation = વિકલન, Integration = સંકલન, Matrix = શ્રેણિક, Determinant = નિશ્ચાયક, Probability = સંભાવના.\n\n"
        . "2. GSEB & GCERT Transliteration Rule (અંગ્રેજી વૈજ્ઞાનિક શબ્દોનું લિપ્યંતરણ):\n"
        . "- Keep standard Gujarati script transliterations where GCERT/GSEB textbooks do: કેપેસિટર (Capacitor), ડાયોડ (Diode), ટ્રાન્ઝિસ્ટર (Transistor), ફોટોન (Photon), ઇલેક્ટ્રોન (Electron), પ્રોટોન (Proton), ન્યુટ્રોન (Neutron), લિગેન્ડ (Ligand), બફર (Buffer), એન્ઝાઇમ / ઉત્સેચક (Enzyme), હોર્મોન / અંતઃસ્ત્રાવ (Hormone), જનીન (Gene), રંગસૂત્ર (Chromosome), એન્ટ્રોપી (Entropy), એન્થાલ્પી (Enthalpy).\n\n"
        . "3. Natural Gujarati Sentence Structure & Phrasing:\n"
        . "- Rewrite into natural, formal Gujarati textbook syntax (Subject + Object + Verb):\n"
        . "  \"Find the value of...\" -> \"...નું મૂલ્ય શોધો.\"\n"
        . "  \"Calculate the...\" -> \"...ની ગણતરી કરો.\"\n"
        . "  \"Which of the following statements is incorrect?\" -> \"નીચેનામાંથી કયું વિધાન અસત્ય છે?\"\n"
        . "  \"Choose the correct option:\" -> \"સાચો વિકલ્પ પસંદ કરો:\"\n"
        . "  \"Match Column-I with Column-II:\" -> \"કૉલમ-I ને કૉલમ-II સાથે યોગ્ય રીતે જોડો:\"\n"
        . "  \"Assertion (A)\" / \"Reason (R)\" -> \"વિધાન (A)\" / \"કારણ (R)\"\n"
        . "  \"Both Assertion and Reason are true and Reason is the correct explanation of Assertion.\" -> \"વિધાન અને કારણ બંને સત્ય છે અને કારણ એ વિધાનની સાચી સમજૂતી છે.\"\n"
        . "  \"Assertion is true but Reason is false.\" -> \"વિધાન સત્ય છે પરંતુ કારણ અસત્ય છે.\"\n"
        . "  \"Directly proportional to\" -> \"...ના સમપ્રમાણમાં\" | \"Inversely proportional to\" -> \"...ના વ્યસ્ત પ્રમાણમાં\"\n"
        . "  \"At rest\" -> \"સ્થિર અવસ્થામાં\" | \"Negligible\" -> \"અવગણ્ય\" | \"None of these\" -> \"આપેલ પૈકી એકપણ નહીં\" | \"All of the above\" -> \"આપેલ તમામ\"\n"
        . "- For Gujarati to English, convert back into crisp standard NCERT English.\n\n"
        . "4. Symbols, Equations, Units & Placeholders Protection:\n"
        . "- Keep ALL mathematical equations ($...$, $$...$$, \\(...\\), \\[...\\]), chemical formulas (\\ce{...}, H2SO4, CO2), SI units (m/s, kg, N, J, V, Ω, Hz, mol), variable names (x, y, A, B, P, Q, R), and placeholders (__MATH_0__, __TAG_1__) 100% unchanged.\n"
        . "- Never convert English digits (0-9) inside equations, options, or formulas into Gujarati numerals (૦-૯).\n\n"
        . "5. Output Discipline:\n"
        . "- Return ONLY the exact requested translated text or JSON matching the input format. Never add notes, explanations, or conversational remarks.";
}

function translate_text_hybrid(
    PDO $pdo,
    string $text,
    string $direction,
    string $subject = 'GENERAL',
    string $model = DEFAULT_TRANSLATION_MODEL,
    bool $bypassCache = false
): array {
    $start = microtime(true);
    $cleanText = sanitize_mathjax_text($text);
    $upperSubject = strtoupper(trim($subject)) ?: 'GENERAL';
    $matchedGlossary = match_glossary_terms($pdo, $cleanText, $direction, $upperSubject, 25);

    // 1. Exact glossary shortcut for single terms / short phrases
    if (!$bypassCache) {
        $norm = $direction === 'gu-to-en' ? normalize_gu_key($cleanText) : normalize_en_key($cleanText);
        foreach ($matchedGlossary as $term) {
            $tNorm = $direction === 'gu-to-en' ? normalize_gu_key($term['gujarati_term']) : normalize_en_key($term['english_term']);
            if ($tNorm === $norm) {
                $pdo->prepare('UPDATE glossary_terms SET hit_count = hit_count + 1 WHERE id = ?')->execute([$term['id']]);
                return [
                    'sourceText' => $cleanText,
                    'translatedText' => $direction === 'gu-to-en' ? $term['english_term'] : $term['gujarati_term'],
                    'direction' => $direction,
                    'subject' => $upperSubject,
                    'provider' => 'local-glossary',
                    'model' => 'ncert-glossary',
                    'elapsedMs' => (int)round((microtime(true) - $start) * 1000),
                    'cacheHit' => true,
                    'matchedGlossary' => $matchedGlossary,
                    'extractedTerms' => [],
                ];
            }
        }

        // 2. Local MySQL translation memory cache
        $cacheKey = hash('sha256', $direction . '::' . $upperSubject . '::' . normalize_en_key($cleanText));
        $memStmt = $pdo->prepare('SELECT * FROM translation_memory WHERE cache_key = ? LIMIT 1');
        $memStmt->execute([$cacheKey]);
        $memRow = $memStmt->fetch();
        if ($memRow) {
            $pdo->prepare('UPDATE translation_memory SET hit_count = hit_count + 1 WHERE id = ?')->execute([$memRow['id']]);
            return [
                'sourceText' => $cleanText,
                'translatedText' => sanitize_mathjax_text((string)$memRow['translated_text']),
                'direction' => $direction,
                'subject' => $upperSubject,
                'provider' => 'local-memory',
                'model' => (string)$memRow['model'],
                'elapsedMs' => (int)round((microtime(true) - $start) * 1000),
                'cacheHit' => true,
                'matchedGlossary' => $matchedGlossary,
                'extractedTerms' => [],
                'memoryId' => (int)$memRow['id'],
            ];
        }
    }

    // 3. Cloud Gemini API translation with NCERT glossary grounding
    $glossaryHints = '';
    if (!empty($matchedGlossary)) {
        $pairs = array_map(
            static fn(array $g): string => $g['english_term'] . ' = ' . $g['gujarati_term'],
            array_slice($matchedGlossary, 0, 20)
        );
        $glossaryHints = "\nUse these verified NCERT terminology mappings strictly:\n- " . implode("\n- ", $pairs) . "\n";
    }

    $dirDesc = $direction === 'gu-to-en'
        ? 'Gujarati to academic English (NCERT standard)'
        : 'English to standard Gujarati (NCERT textbook medium)';

    $prompt = "Translate the following {$upperSubject} academic text from {$dirDesc}.\n"
        . "Preserve ALL LaTeX ($...$, $$...$$, \\ce{...}), HTML tags (<br>), numbers, units, and markdown structure verbatim.\n"
        . $glossaryHints
        . "Return JSON object strictly with keys: {\"translatedText\": string, \"extractedTerms\": [{\"english\": string, \"gujarati\": string}]}.\n\n"
        . "Text:\n" . $cleanText;

    $aiRes = gemini_generate_smart($pdo, $model, $prompt, gcert_gseb_ncert_translation_instruction(), true);
    $parsed = safe_json_decode_with_latex_repair($aiRes['text']);
    $translated = sanitize_mathjax_text((string)($parsed['translatedText'] ?? ''));
    if ($translated === '') {
        throw new RuntimeException('Gemini returned empty translation output.');
    }

    $extracted = [];
    foreach (($parsed['extractedTerms'] ?? []) as $pair) {
        if (!empty($pair['english']) && !empty($pair['gujarati'])) {
            $extracted[] = [
                'english' => (string)$pair['english'],
                'gujarati' => (string)$pair['gujarati'],
            ];
            upsert_glossary_term($pdo, [
                'english_term' => (string)$pair['english'],
                'gujarati_term' => (string)$pair['gujarati'],
                'subject' => $upperSubject,
                'verified' => false,
            ]);
        }
    }

    $cacheKey = hash('sha256', $direction . '::' . $upperSubject . '::' . normalize_en_key($cleanText));
    $memUpsert = $pdo->prepare(
        'INSERT INTO translation_memory (cache_key, direction, subject, source_text, translated_text, provider, model)
         VALUES (?, ?, ?, ?, ?, "gemini-api", ?)
         ON DUPLICATE KEY UPDATE translated_text = VALUES(translated_text), model = VALUES(model)'
    );
    $memUpsert->execute([$cacheKey, $direction, $upperSubject, $cleanText, $translated, $aiRes['modelUsed']]);
    $memId = (int)$pdo->lastInsertId();

    return [
        'sourceText' => $cleanText,
        'translatedText' => $translated,
        'direction' => $direction,
        'subject' => $upperSubject,
        'provider' => 'gemini-api',
        'model' => $aiRes['modelUsed'],
        'elapsedMs' => (int)round((microtime(true) - $start) * 1000),
        'cacheHit' => false,
        'matchedGlossary' => $matchedGlossary,
        'extractedTerms' => $extracted,
        'memoryId' => $memId > 0 ? $memId : null,
    ];
}

function translate_mcq_question(
    PDO $pdo,
    array $q,
    string $direction,
    string $subject,
    string $model,
    bool $bypassCache = false
): array {
    $sourceFields = [
        'question' => (string)($q['question'] ?? ''),
        'option1' => (string)($q['option1'] ?? ''),
        'option2' => (string)($q['option2'] ?? ''),
        'option3' => (string)($q['option3'] ?? ''),
        'option4' => (string)($q['option4'] ?? ''),
        'Explanation' => (string)($q['Explanation'] ?? ''),
        'chapter' => (string)($q['chapter'] ?? ''),
        'subtopic' => (string)($q['subtopic'] ?? ''),
    ];

    $matchedGlossary = match_glossary_terms($pdo, implode(' ', $sourceFields), $direction, $subject, 25);
    $glossaryHints = '';
    if (!empty($matchedGlossary)) {
        $pairs = array_map(
            static fn(array $g): string => $g['english_term'] . ' = ' . $g['gujarati_term'],
            array_slice($matchedGlossary, 0, 20)
        );
        $glossaryHints = "\nVerified NCERT glossary:\n- " . implode("\n- ", $pairs) . "\n";
    }

    $dirDesc = $direction === 'gu-to-en'
        ? 'Gujarati to NCERT academic English'
        : 'English to NCERT academic Gujarati';

    $prompt = "Translate all fields of this NEET/JEE/NCERT MCQ JSON from {$dirDesc}.\n"
        . "Preserve ALL LaTeX ($...$, \\ce{...}), braces in subscripts ($10^{-4}$), and <br> tags.\n"
        . $glossaryHints
        . "Return JSON object strictly with keys: question, option1, option2, option3, option4, Explanation, chapter, subtopic.\n\n"
        . json_encode($sourceFields, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $aiRes = gemini_generate_smart($pdo, $model, $prompt, gcert_gseb_ncert_translation_instruction(), true);
    $parsed = safe_json_decode_with_latex_repair($aiRes['text']);

    $translated = $q;
    foreach (['question', 'option1', 'option2', 'option3', 'option4', 'Explanation', 'chapter', 'subtopic'] as $k) {
        if (isset($parsed[$k]) && is_string($parsed[$k]) && trim($parsed[$k]) !== '') {
            $translated[$k] = sanitize_mathjax_text($parsed[$k]);
        }
    }
    $translated['medium'] = $direction === 'gu-to-en' ? 'English' : 'ગુજરાતી';
    $translated['provider'] = 'gemini-api';
    $translated['model'] = $aiRes['modelUsed'];
    $translated['cacheHit'] = false;

    return $translated;
}

function solve_markdown_questions(
    PDO $pdo,
    string $markdownContent,
    string $solverModel,
    string $targetMedium = 'auto',
    string $fallbackChapter = 'NEET/JEE Chapter Analysis'
): array {
    $languageRule = match ($targetMedium) {
        'English' => '5. Write question, options, and Explanation in academic English (medium: "English").',
        'ગુજરાતી' => '5. Write question, options, and Explanation in standard NCERT Gujarati (medium: "ગુજરાતી").',
        default => '5. Solution language must match question language (set medium to "English" or "ગુજરાતી").',
    };

function build_mcq_solve_prompt(
    string $markdownContent,
    string $targetMedium = 'auto',
    string $fallbackChapter = 'NEET/JEE Chapter Analysis',
    array $extractedImages = []
): string {
    $languageRule = match ($targetMedium) {
        'English' => '5. Write question, options, and Explanation in academic English (medium: "English").',
        'ગુજરાતી' => '5. Write question, options, and Explanation in standard GCERT/NCERT Gujarati (medium: "ગુજરાતી").',
        default => '5. Solution language must match question language (set medium to "English" or "ગુજરાતી").',
    };
    $imgNote = !empty($extractedImages)
        ? "8. Source diagram URLs attached above/below: " . implode(', ', $extractedImages) . ". Put them in \"question_images\" (or optionX_images if inside an option), remove raw ![]() markdown from \"question\" text, inspect any attached image carefully before answering, and NEVER invent parenthetical '*(Note: ...)*' disclaimers in \"question\".\n"
        : "8. NEVER invent sample/placeholder questions if an input block lacks an actual question, and NEVER alter the question stem by inserting editorial notes.\n";

    return "Analyze this NCERT/GCERT/NEET/JEE content (Context chapter: {$fallbackChapter}) and return exact solutions in JSON.\n"
        . "1. Replace ALL '\\myline', '\\mc', or '$\\_\\_\\_\\_$' blanks with '$\\underline{\\hspace{3em}}$'.\n"
        . "2. Format Angstrom symbols as '$\\AA$' and wrap multi-char/signed subscripts & superscripts in curly braces (e.g., $10^{-4}$, $x_{2}$).\n"
        . "3. Double-escape EVERY LaTeX backslash inside JSON strings (e.g., \"\\\\tau\", \"\\\\theta\", \"\\\\frac{a}{b}\") so \\tau never turns into a TAB.\n"
        . "4. Use '$\\ce{...}$' ONLY for actual chemical formulas/equations; NEVER wrap Physics symbols ($V_{0}$, $p\\text{-}n$, $I\\text{-}V$) in \\ce{...}.\n"
        . "{$languageRule}\n"
        . "6. Extract option1, option2, option3, option4 cleanly (without option letters), verify calculations step-by-step FIRST, and set \"Answer\" strictly to \"1\", \"2\", \"3\", or \"4\".\n"
        . "7. Detail clear step-by-step NCERT-aligned logic in \"Explanation\" using <br> line breaks.\n"
        . $imgNote
        . "Return JSON object: {\"chapterName\": string, \"questions\": [{question, question_images, option1, option1_images, option2, option2_images, option3, option3_images, option4, option4_images, Answer, Explanation, explanation_images, course, subjectname, chapter, practice, subtopic, medium, difficulty, category, question_type, marks}]}.\n\n"
        . "Content:\n\n" . $markdownContent;
}

function finalize_solved_mcq_list(array $parsed, string $fallbackChapter, string $modelUsed, array $extractedImages): array
{
    $chap = (string)($parsed['chapterName'] ?? $fallbackChapter);
    $rawQs = $parsed['questions'] ?? [];
    if (!is_array($rawQs) && is_array($parsed) && array_is_list($parsed)) {
        $rawQs = $parsed;
    }

    $normalized = [];
    $qCount = is_array($rawQs) ? count($rawQs) : 0;
    foreach ($rawQs as $idx => $q) {
        if (is_array($q)) {
            $rec = normalize_question_record($q, $idx, $chap);
            // Strip raw markdown image tag from question stem if image URL is preserved in question_images
            $rec['question'] = trim((string)(preg_replace('/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i', '', $rec['question']) ?? $rec['question']));
            if ($qCount === 1 && !empty($extractedImages)) {
                $mergedImgs = array_values(array_unique(array_merge($rec['question_images'], $extractedImages)));
                $rec['question_images'] = $mergedImgs;
            }
            $rec['provider'] = 'gemini-api';
            $rec['model'] = $modelUsed;
            $normalized[] = $rec;
        }
    }

    return [
        'chapterName' => $chap,
        'questions' => $normalized,
        'modelUsed' => $modelUsed,
    ];
}

function solve_markdown_questions(
    PDO $pdo,
    string $markdownContent,
    string $solverModel,
    string $targetMedium = 'auto',
    string $fallbackChapter = 'NEET/JEE Chapter Analysis'
): array {
    if (is_heading_only_block($markdownContent)) {
        return [
            'chapterName' => $fallbackChapter,
            'questions' => [],
            'modelUsed' => $solverModel,
        ];
    }

    $extractedImgs = extract_markdown_images($markdownContent);
    $extraParts = !empty($extractedImgs) ? fetch_image_inline_parts($extractedImgs, 2) : [];
    $prompt = build_mcq_solve_prompt($markdownContent, $targetMedium, $fallbackChapter, $extractedImgs);

    $aiRes = gemini_generate_smart($pdo, $solverModel, $prompt, sme_system_instruction(), true, null, $extraParts);
    $parsed = safe_json_decode_with_latex_repair($aiRes['text']);

    return finalize_solved_mcq_list(is_array($parsed) ? $parsed : [], $fallbackChapter, $aiRes['modelUsed'], $extractedImgs);
}

function solve_markdown_wave_parallel(
    PDO $pdo,
    array $segmentsByKey,
    string $solverModel,
    string $targetMedium = 'auto',
    string $fallbackChapter = 'NEET/JEE Chapter Analysis'
): array {
    $apiKey = get_effective_api_key($pdo);
    if ($apiKey === '') {
        throw new RuntimeException("Gemini API key is not configured. Click 'Setup API' or open Admin & Settings to save your GEMINI_API_KEY.");
    }

    $workingModel = gemini_resolve_working_model($pdo, $solverModel, $apiKey);
    $endpoint = sprintf(
        'https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent?key=%s',
        rawurlencode($workingModel),
        urlencode($apiKey)
    );

    $mh = curl_multi_init();
    $handles = [];
    $metaByKey = [];

    foreach ($segmentsByKey as $key => $segText) {
        if (is_heading_only_block($segText)) {
            continue;
        }
        $extractedImgs = extract_markdown_images($segText);
        $extraParts = !empty($extractedImgs) ? fetch_image_inline_parts($extractedImgs, 2) : [];
        $prompt = build_mcq_solve_prompt($segText, $targetMedium, $fallbackChapter, $extractedImgs);

        $body = [
            'contents' => [['role' => 'user', 'parts' => array_merge([['text' => $prompt]], $extraParts)]],
            'systemInstruction' => ['parts' => [['text' => sme_system_instruction()]]],
            'generationConfig' => [
                'temperature' => 0.15,
                'responseMimeType' => 'application/json',
            ],
        ];

        $ch = curl_init($endpoint);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_TIMEOUT => 45,
            CURLOPT_CONNECTTIMEOUT => 12,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        curl_multi_add_handle($mh, $ch);
        $handles[$key] = $ch;
        $metaByKey[$key] = ['text' => $segText, 'images' => $extractedImgs];
    }

    if (!empty($handles)) {
        do {
            $status = curl_multi_exec($mh, $running);
            if ($running) {
                curl_multi_select($mh, 1.0);
            }
        } while ($running > 0 && $status === CURLM_OK);
    }

    $results = [];
    foreach ($handles as $key => $ch) {
        $rawBody = curl_multi_getcontent($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);

        $solvedItem = null;
        if (is_string($rawBody) && $rawBody !== '' && $httpCode < 400) {
            $decoded = json_decode($rawBody, true);
            $txt = '';
            foreach (($decoded['candidates'][0]['content']['parts'] ?? []) as $p) {
                if (isset($p['text'])) {
                    $txt .= (string)$p['text'];
                }
            }
            if ($txt !== '') {
                try {
                    $parsed = safe_json_decode_with_latex_repair($txt);
                    if (is_array($parsed)) {
                        $solvedItem = finalize_solved_mcq_list($parsed, $fallbackChapter, $workingModel, $metaByKey[$key]['images']);
                    }
                } catch (Throwable $e) {
                    $solvedItem = null;
                }
            }
        }

        // Fallback cleanly per item via gemini_generate_smart (handles 503/429/404 model cascade)
        if ($solvedItem === null) {
            $solvedItem = solve_markdown_questions($pdo, $metaByKey[$key]['text'], $solverModel, $targetMedium, $fallbackChapter);
        }
        $results[$key] = $solvedItem;
    }

    curl_multi_close($mh);
    return $results;
}

function group_segments_into_chunks(array $segments, int $maxChars = 5500): array
{
    $chunks = [];
    $buf = '';
    foreach ($segments as $seg) {
        $segStr = trim((string)$seg);
        if ($segStr === '') {
            continue;
        }
        if ($buf !== '' && (mb_strlen($buf, 'UTF-8') + mb_strlen($segStr, 'UTF-8') + 2) > $maxChars) {
            $chunks[] = $buf;
            $buf = $segStr;
        } else {
            $buf = $buf === '' ? $segStr : ($buf . "\n\n" . $segStr);
        }
    }
    if ($buf !== '') {
        $chunks[] = $buf;
    }
    return $chunks;
}

function gemini_resolve_working_model(PDO $pdo, string $preferredModel, string $apiKey): string
{
    $cached = get_setting($pdo, 'available_models', '');
    $available = $cached !== '' ? json_decode($cached, true) : [];
    if (is_array($available) && !empty($available)) {
        if (in_array($preferredModel, $available, true)) {
            return $preferredModel;
        }
        foreach (PREFERRED_MODEL_ORDER as $cand) {
            if (in_array($cand, $available, true)) {
                return $cand;
            }
        }
        return (string)$available[0];
    }

    // Probe listModels once and cache it so chunk waves don't fail on 404 preview names
    try {
        $discovered = gemini_list_models($apiKey);
        if (!empty($discovered)) {
            set_setting($pdo, 'available_models', json_encode($discovered));
            if (in_array($preferredModel, $discovered, true)) {
                return $preferredModel;
            }
            foreach (PREFERRED_MODEL_ORDER as $cand) {
                if (in_array($cand, $discovered, true)) {
                    return $cand;
                }
            }
            return (string)$discovered[0];
        }
    } catch (Throwable $e) {
        // Fallback cleanly to standard stable model if list probe fails
    }

    return $preferredModel !== '' ? $preferredModel : 'gemini-2.5-flash';
}

function gemini_translate_document_chunked(
    PDO $pdo,
    string $content,
    string $direction,
    string $subject = 'GENERAL',
    string $model = DEFAULT_TRANSLATION_MODEL,
    bool $bypassCache = false
): array {
    $start = microtime(true);
    $apiKey = get_effective_api_key($pdo);
    if ($apiKey === '') {
        throw new RuntimeException("Gemini API key is not configured. Click 'Setup API' or open Admin & Settings to save your GEMINI_API_KEY.");
    }

    $upperSubject = strtoupper(trim($subject)) ?: 'GENERAL';
    $segments = split_markdown_into_segments($content);
    $chunks = count($segments) > 1 ? group_segments_into_chunks($segments, 8000) : [trim($content)];
    $totalBlocks = count($chunks);

    if ($totalBlocks <= 1) {
        $single = translate_text_hybrid($pdo, $content, $direction, $upperSubject, $model, $bypassCache);
        return [
            'translatedContent' => $single['translatedText'],
            'totalBlocks' => 1,
            'cacheHits' => $single['cacheHit'] ? 1 : 0,
            'elapsedMs' => (int)round((microtime(true) - $start) * 1000),
        ];
    }

    $workingModel = gemini_resolve_working_model($pdo, $model, $apiKey);
    $dirDesc = $direction === 'gu-to-en'
        ? 'Gujarati to academic English (NCERT standard)'
        : 'English to standard Gujarati (NCERT textbook medium)';

    $results = array_fill(0, $totalBlocks, '');
    $pendingIndices = [];
    $cacheHits = 0;

    foreach ($chunks as $idx => $chunkText) {
        $cleanChunk = sanitize_mathjax_text($chunkText);
        $cacheKey = hash('sha256', $direction . '::' . $upperSubject . '::' . normalize_en_key($cleanChunk));
        if (!$bypassCache) {
            $stmt = $pdo->prepare('SELECT id, translated_text FROM translation_memory WHERE cache_key = ? LIMIT 1');
            $stmt->execute([$cacheKey]);
            $row = $stmt->fetch();
            if ($row) {
                $pdo->prepare('UPDATE translation_memory SET hit_count = hit_count + 1 WHERE id = ?')->execute([$row['id']]);
                $results[$idx] = sanitize_mathjax_text((string)$row['translated_text']);
                $cacheHits++;
                continue;
            }
        }
        $pendingIndices[] = $idx;
    }

    // Run pending chunks in parallel curl_multi waves of 6 so large 100KB .md files finish in ~10-15s without proxy timeout
    $waves = array_chunk($pendingIndices, 6);
    $endpoint = sprintf(
        'https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent?key=%s',
        rawurlencode($workingModel),
        urlencode($apiKey)
    );

    foreach ($waves as $wave) {
        $mh = curl_multi_init();
        $handles = [];

        foreach ($wave as $idx) {
            $chunkText = sanitize_mathjax_text($chunks[$idx]);
            $glossary = match_glossary_terms($pdo, $chunkText, $direction, $upperSubject, 20);
            $hints = '';
            if (!empty($glossary)) {
                $pairs = array_map(static fn(array $g): string => $g['english_term'] . ' = ' . $g['gujarati_term'], $glossary);
                $hints = "\nVerified NCERT glossary:\n- " . implode("\n- ", $pairs) . "\n";
            }

            $prompt = "Translate the following {$upperSubject} markdown block from {$dirDesc}.\n"
                . "Return ONLY the translated markdown text (no code fences, no commentary). "
                . "Preserve ALL question numbering, options (1)-(4), LaTeX ($...$, \\(...\\), \\ce{...}), braces ($10^{-4}$), and HTML tags (<br>, &nbsp;) verbatim.\n"
                . $hints
                . "\nMarkdown:\n" . $chunkText;

            $payload = [
                'contents' => [['role' => 'user', 'parts' => [['text' => $prompt]]]],
                'systemInstruction' => ['parts' => [['text' => gcert_gseb_ncert_translation_instruction()]]],
                'generationConfig' => ['temperature' => 0.15],
            ];

            $ch = curl_init($endpoint);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_POST => true,
                CURLOPT_TIMEOUT => 45,
                CURLOPT_CONNECTTIMEOUT => 12,
                CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
                CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
                CURLOPT_SSL_VERIFYPEER => true,
            ]);
            curl_multi_add_handle($mh, $ch);
            $handles[$idx] = $ch;
        }

        do {
            $status = curl_multi_exec($mh, $running);
            if ($running) {
                curl_multi_select($mh, 1.0);
            }
        } while ($running > 0 && $status === CURLM_OK);

        foreach ($handles as $idx => $ch) {
            $body = curl_multi_getcontent($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $err = curl_error($ch);
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);

            if ($body === false || $body === '') {
                curl_multi_close($mh);
                throw new RuntimeException('Gemini request failed on block ' . ($idx + 1) . ': ' . ($err ?: 'empty response'));
            }
            $decoded = json_decode($body, true);
            if ($code >= 400) {
                curl_multi_close($mh);
                $msg = $decoded['error']['message'] ?? "Gemini HTTP {$code}";
                throw new RuntimeException((string)$msg, $code);
            }
            $text = '';
            foreach (($decoded['candidates'][0]['content']['parts'] ?? []) as $p) {
                if (isset($p['text'])) {
                    $text .= (string)$p['text'];
                }
            }
            $translated = sanitize_mathjax_text(trim($text));
            if ($translated === '') {
                $translated = sanitize_mathjax_text($chunks[$idx]);
            }
            $results[$idx] = $translated;

            $cleanSrc = sanitize_mathjax_text($chunks[$idx]);
            $cacheKey = hash('sha256', $direction . '::' . $upperSubject . '::' . normalize_en_key($cleanSrc));
            $memUpsert = $pdo->prepare(
                'INSERT INTO translation_memory (cache_key, direction, subject, source_text, translated_text, provider, model)
                 VALUES (?, ?, ?, ?, ?, "gemini-api", ?)
                 ON DUPLICATE KEY UPDATE translated_text = VALUES(translated_text), model = VALUES(model)'
            );
            $memUpsert->execute([$cacheKey, $direction, $upperSubject, $cleanSrc, $translated, $workingModel]);
        }

        curl_multi_close($mh);
    }

    return [
        'translatedContent' => implode("\n\n", $results),
        'totalBlocks' => $totalBlocks,
        'cacheHits' => $cacheHits,
        'elapsedMs' => (int)round((microtime(true) - $start) * 1000),
    ];
}
