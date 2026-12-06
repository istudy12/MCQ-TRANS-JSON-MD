import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const phpSrcDir = path.join(rootDir, 'hostinger_deploy', 'php_public_html');
const sqlSrcFile = path.join(rootDir, 'hostinger_deploy', 'database', 'schema_and_seed.sql');

function run(cmd, cwd = rootDir) {
  console.log(`> ${cmd}`);
  execSync(cmd, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.name === 'config.php') continue;
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

console.log('1. Building production frontend (dist/)...');
run('npm.cmd run build');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  throw new Error('dist/index.html missing after build.');
}

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgai-hostinger-'));
console.log(`2. Staging clean Hostinger deploy branch in ${stageDir}...`);

try {
  copyDirRecursive(distDir, stageDir);
  copyDirRecursive(phpSrcDir, stageDir);
  if (fs.existsSync(sqlSrcFile)) {
    fs.mkdirSync(path.join(stageDir, 'database'), { recursive: true });
    fs.copyFileSync(sqlSrcFile, path.join(stageDir, 'database', 'schema_and_seed.sql'));
  }

  fs.writeFileSync(
    path.join(stageDir, '.gitignore'),
    ['api/config.php', '.env', '*.log', '*.bak', 'error_log'].join('\n') + '\n',
    'utf8'
  );

  const remoteUrl = execSync('git remote get-url mcq-repo', { cwd: rootDir, encoding: 'utf8' }).trim();
  const branchName = 'hostinger';

  run('git init', stageDir);
  run('git config user.name "istudy12"', stageDir);
  run('git config user.email "istudy12@users.noreply.github.com"', stageDir);
  run(`git checkout -B ${branchName}`, stageDir);
  run('git add -A', stageDir);
  run('git commit -m "Build Hostinger Git deploy bundle (Vite dist + PHP PDO MySQL API)"', stageDir);
  run(`git push -f "${remoteUrl}" ${branchName}:${branchName}`, stageDir);

  console.log(`\n✓ Pushed ready-to-serve Hostinger deploy bundle to ${remoteUrl} (branch: ${branchName}).`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
