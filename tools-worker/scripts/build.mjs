import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(rootDir, 'dist');

await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [resolve(rootDir, 'src/client/main.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  outfile: resolve(distDir, 'tools.js'),
});

await Promise.all([
  copyFile(resolve(rootDir, 'public/index.html'), resolve(distDir, 'index.html')),
  copyFile(resolve(rootDir, 'public/tokens.css'), resolve(distDir, 'tokens.css')),
  copyFile(resolve(rootDir, 'public/tools.css'), resolve(distDir, 'tools.css')),
  copyFile(
    resolve(rootDir, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
    resolve(distDir, 'pdf.worker.mjs'),
  ),
]);

console.log('Built tools-worker assets to dist/');
