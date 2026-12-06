import fs from 'node:fs';
import path from 'node:path';
import { NCERT_MASTER_GLOSSARY } from '../services/ncertGlossarySeed.ts';

function sqlEsc(val) {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function normText(text) {
  return String(text || '')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const outDir = path.resolve(process.cwd(), 'hostinger_deploy', 'database');
fs.mkdirSync(outDir, { recursive: true });

const schemaSql = `-- ============================================================================
-- SME NCERT EN <-> GU Studio — Hostinger phpMyAdmin (MySQL / MariaDB) Schema
-- Import this file directly into phpMyAdmin for your mgai.in MySQL database.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS \`app_settings\` (
  \`setting_key\` VARCHAR(191) NOT NULL,
  \`setting_value\` LONGTEXT NOT NULL,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`setting_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`glossary_terms\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`english_term\` VARCHAR(512) NOT NULL,
  \`gujarati_term\` VARCHAR(512) NOT NULL,
  \`english_norm\` VARCHAR(255) NOT NULL,
  \`gujarati_norm\` VARCHAR(255) NOT NULL,
  \`subject\` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  \`ncert_class\` VARCHAR(32) NOT NULL DEFAULT '',
  \`chapter\` VARCHAR(255) NOT NULL DEFAULT '',
  \`verified\` TINYINT(1) NOT NULL DEFAULT 1,
  \`hit_count\` INT NOT NULL DEFAULT 0,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_glossary\` (\`english_norm\`, \`gujarati_norm\`, \`subject\`),
  KEY \`idx_glossary_en\` (\`english_norm\`),
  KEY \`idx_glossary_gu\` (\`gujarati_norm\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`translation_memory\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`cache_key\` CHAR(64) NOT NULL,
  \`direction\` VARCHAR(32) NOT NULL,
  \`subject\` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  \`source_text\` LONGTEXT NOT NULL,
  \`translated_text\` LONGTEXT NOT NULL,
  \`provider\` VARCHAR(64) NOT NULL DEFAULT 'gemini-api',
  \`model\` VARCHAR(128) NOT NULL DEFAULT '',
  \`hit_count\` INT NOT NULL DEFAULT 1,
  \`edited_by_sme\` TINYINT(1) NOT NULL DEFAULT 0,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_memory_key\` (\`cache_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`courses\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`name\` VARCHAR(255) NOT NULL,
  \`tag\` VARCHAR(64) NOT NULL DEFAULT 'NCERT',
  \`description\` TEXT NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_course_name\` (\`name\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`subjects\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`course_id\` INT UNSIGNED NOT NULL,
  \`name\` VARCHAR(128) NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_course_subject\` (\`course_id\`, \`name\`),
  CONSTRAINT \`fk_subjects_course\` FOREIGN KEY (\`course_id\`) REFERENCES \`courses\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`chapters\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`subject_id\` INT UNSIGNED NOT NULL,
  \`name\` VARCHAR(255) NOT NULL,
  \`chapter_number\` VARCHAR(64) NOT NULL DEFAULT '',
  \`description\` TEXT NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_subject_chapter\` (\`subject_id\`, \`name\`),
  CONSTRAINT \`fk_chapters_subject\` FOREIGN KEY (\`subject_id\`) REFERENCES \`subjects\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`mcq_solutions\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`question_hash\` CHAR(64) NOT NULL,
  \`course_id\` INT UNSIGNED DEFAULT NULL,
  \`subject_id\` INT UNSIGNED DEFAULT NULL,
  \`chapter_id\` INT UNSIGNED DEFAULT NULL,
  \`course_name\` VARCHAR(255) NOT NULL DEFAULT '',
  \`subject\` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  \`chapter\` VARCHAR(255) NOT NULL DEFAULT '',
  \`practice\` VARCHAR(255) NOT NULL DEFAULT '',
  \`subtopic\` VARCHAR(255) NOT NULL DEFAULT '',
  \`difficulty\` VARCHAR(32) NOT NULL DEFAULT 'Medium',
  \`category\` VARCHAR(64) NOT NULL DEFAULT 'Numerical',
  \`answer\` VARCHAR(16) NOT NULL DEFAULT '1',
  \`medium\` VARCHAR(32) NOT NULL DEFAULT 'English',
  \`en_json\` LONGTEXT,
  \`gu_json\` LONGTEXT,
  \`hit_count\` INT NOT NULL DEFAULT 1,
  \`edited_by_sme\` TINYINT(1) NOT NULL DEFAULT 0,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_question_hash\` (\`question_hash\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`mcq_batches\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`file_name\` VARCHAR(255) NOT NULL,
  \`chapter_name\` VARCHAR(255) NOT NULL,
  \`course_id\` INT UNSIGNED DEFAULT NULL,
  \`subject_id\` INT UNSIGNED DEFAULT NULL,
  \`chapter_id\` INT UNSIGNED DEFAULT NULL,
  \`course_name\` VARCHAR(255) NOT NULL DEFAULT '',
  \`mode\` VARCHAR(32) NOT NULL DEFAULT 'solve',
  \`direction\` VARCHAR(32) NOT NULL DEFAULT 'en-to-gu',
  \`subject\` VARCHAR(64) NOT NULL DEFAULT 'GENERAL',
  \`total_questions\` INT NOT NULL DEFAULT 0,
  \`cache_hits\` INT NOT NULL DEFAULT 0,
  \`status\` VARCHAR(32) NOT NULL DEFAULT 'completed',
  \`processed_count\` INT NOT NULL DEFAULT 0,
  \`total_count\` INT NOT NULL DEFAULT 0,
  \`gemini_hits\` INT NOT NULL DEFAULT 0,
  \`ollama_hits\` INT NOT NULL DEFAULT 0,
  \`active_engines\` VARCHAR(255) NOT NULL DEFAULT '',
  \`error_msg\` TEXT NOT NULL,
  \`created_by_user_id\` INT UNSIGNED DEFAULT NULL,
  \`created_by_name\` VARCHAR(128) NOT NULL DEFAULT '',
  \`source_content\` LONGTEXT NOT NULL,
  \`payload_json\` LONGTEXT NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  KEY \`idx_batches_chapter\` (\`chapter_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`users\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`username\` VARCHAR(128) NOT NULL,
  \`display_name\` VARCHAR(255) NOT NULL,
  \`role\` VARCHAR(32) NOT NULL DEFAULT 'translator',
  \`permissions_json\` TEXT NOT NULL,
  \`password_hash\` VARCHAR(255) NOT NULL,
  \`is_active\` TINYINT(1) NOT NULL DEFAULT 1,
  \`last_login_at\` DATETIME DEFAULT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uq_username\` (\`username\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS \`user_sessions\` (
  \`token_hash\` CHAR(64) NOT NULL,
  \`user_id\` INT UNSIGNED NOT NULL,
  \`expires_at\` DATETIME NOT NULL,
  \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (\`token_hash\`),
  KEY \`idx_sessions_user\` (\`user_id\`),
  KEY \`idx_sessions_exp\` (\`expires_at\`),
  CONSTRAINT \`fk_sessions_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default App Settings
INSERT IGNORE INTO \`app_settings\` (\`setting_key\`, \`setting_value\`) VALUES
('default_model', 'gemini-3.5-flash-lite'),
('execution_mode', 'smart-fallback'),
('chunk_size', '10'),
('parallel_workers', '3');

-- Starter Curriculum
INSERT IGNORE INTO \`courses\` (\`id\`, \`name\`, \`tag\`, \`description\`) VALUES
(1, 'Class 11 NCERT', 'CLASS 11 NCERT', 'Standard 11 Science & Maths NCERT (EN <-> GU)'),
(2, 'Class 12 NCERT', 'CLASS 12 NCERT', 'Standard 12 Science & Maths NCERT (EN <-> GU)'),
(3, 'NEET / JEE Rank Booster (PCM/B)', 'NEET & JEE', 'High-yield NCERT & Entrance Question Banks');

INSERT IGNORE INTO \`subjects\` (\`id\`, \`course_id\`, \`name\`) VALUES
(1, 1, 'PHYSICS'),
(2, 1, 'CHEMISTRY'),
(3, 1, 'BIOLOGY'),
(4, 1, 'MATHEMATICS'),
(5, 2, 'PHYSICS'),
(6, 2, 'CHEMISTRY'),
(7, 2, 'BIOLOGY');

INSERT IGNORE INTO \`chapters\` (\`id\`, \`subject_id\`, \`name\`, \`chapter_number\`, \`description\`) VALUES
(1, 1, 'Units and Measurements (એકમ અને માપન)', 'Ch 01', 'SI units, dimensional analysis, and significant figures.'),
(2, 1, 'Motion in a Straight Line (સુરેખ પથ પર ગતિ)', 'Ch 02', 'Position, velocity, acceleration, and kinematic equations.'),
(3, 1, 'Motion in a Plane (સમતલમાં ગતિ)', 'Ch 03', 'Scalars, vectors, projectile motion, and circular motion.'),
(4, 1, 'Laws of Motion (ગતિના નિયમો)', 'Ch 04', 'Newton\\'s laws, momentum conservation, and friction.'),
(5, 5, 'Electric Charges and Fields', 'Ch 01', 'Coulomb\\'s law, electric field lines, and Gauss\\'s law.');

-- Master NCERT EN <-> GU Word Bank Seed (${NCERT_MASTER_GLOSSARY.length} terms)
INSERT IGNORE INTO \`glossary_terms\` (\`english_term\`, \`gujarati_term\`, \`english_norm\`, \`gujarati_norm\`, \`subject\`, \`ncert_class\`, \`chapter\`, \`verified\`) VALUES
`;

const values = NCERT_MASTER_GLOSSARY.map((item) => {
  const enNorm = normText(item.english).toLowerCase().slice(0, 250);
  const guNorm = normText(item.gujarati).slice(0, 250);
  return `('${sqlEsc(item.english)}', '${sqlEsc(item.gujarati)}', '${sqlEsc(enNorm)}', '${sqlEsc(guNorm)}', '${sqlEsc(item.subject)}', '${sqlEsc(item.ncertClass || '11-12')}', '${sqlEsc(item.chapter || '')}', 1)`;
});

const fullSql = schemaSql + values.join(',\n') + ';\n';
const outFile = path.resolve(outDir, 'schema_and_seed.sql');
fs.writeFileSync(outFile, fullSql, 'utf8');
console.log(`Generated ${outFile} with ${NCERT_MASTER_GLOSSARY.length} glossary terms.`);
