import { build as esbuild } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const distDir = path.resolve(rootDir, 'dist');
const assetsDir = path.resolve(distDir, 'assets');
const serverDistDir = path.resolve(rootDir, 'dist-server');

async function buildFrontend() {
  try {
    const vite = await import('vite');
    await vite.build();
    console.log('✓ Built dist/ with Vite.');
    return;
  } catch (err) {
    console.warn('Vite native build unavailable, using esbuild bundler:', err?.message || err);
  }

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  await esbuild({
    entryPoints: [path.resolve(rootDir, 'index.tsx')],
    bundle: true,
    minify: true,
    sourcemap: false,
    format: 'esm',
    target: ['es2020'],
    outfile: path.resolve(assetsDir, 'index.js'),
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    jsx: 'automatic',
  });

  const cssPath = path.resolve(rootDir, 'index.css');
  if (fs.existsSync(cssPath)) {
    fs.copyFileSync(cssPath, path.resolve(assetsDir, 'index.css'));
  }

  const publicDir = path.resolve(rootDir, 'public');
  if (fs.existsSync(publicDir)) {
    for (const entry of fs.readdirSync(publicDir)) {
      fs.copyFileSync(path.resolve(publicDir, entry), path.resolve(distDir, entry));
    }
  }

  const html = fs
    .readFileSync(path.resolve(rootDir, 'index.html'), 'utf8')
    .replace('<link rel="stylesheet" href="/index.css">', '<link rel="stylesheet" href="/assets/index.css">')
    .replace('<script type="module" src="/index.tsx"></script>', '<script type="module" src="/assets/index.js"></script>');

  fs.writeFileSync(path.resolve(distDir, 'index.html'), html, 'utf8');
  console.log('✓ Built dist/ cleanly with esbuild.');
}

async function buildServer() {
  fs.rmSync(serverDistDir, { recursive: true, force: true });
  fs.mkdirSync(serverDistDir, { recursive: true });

  await esbuild({
    entryPoints: [path.resolve(rootDir, 'server.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node20'],
    packages: 'external',
    outfile: path.resolve(serverDistDir, 'server.mjs'),
  });
  console.log('✓ Built dist-server/server.mjs for Node.js production hosting.');
}

async function main() {
  await buildFrontend();
  await buildServer();
}

main().catch((err) => {
  console.error('Build failed:', err);
  process.exit(1);
});
