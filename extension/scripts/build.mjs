/**
 * Production build pipeline for Chrome MV3 extension:
 * 1. Builds Side Panel (React + Tailwind) and copies public/ (manifest.json + icons) -> dist/
 * 2. Bundles Background Service Worker into a single standalone ESM file -> dist/background.js
 * 3. Bundles Content Script into a single standalone IIFE file -> dist/content.js
 *    (MV3 content scripts cannot use top-level ES imports)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

async function run() {
  console.log('[1/3] Building Side Panel UI...');
  await build({
    configFile: path.join(ROOT, 'vite.config.ts'),
  });

  console.log('[2/3] Bundling Background Service Worker (ESM)...');
  await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(ROOT, 'src/background/service-worker.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('[3/3] Bundling Content Script (IIFE)...');
  await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(ROOT, 'src/content/index.ts'),
        name: 'TuimaoContentScript',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  console.log('[4/4] Bundling Canvas Hook (MAIN world IIFE)...');
  await build({
    configFile: false,
    root: ROOT,
    publicDir: false,
    build: {
      outDir: DIST,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.resolve(ROOT, 'src/content/canvasHook.ts'),
        name: 'TuimaoCanvasHook',
        formats: ['iife'],
        fileName: () => 'canvas-hook.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // Verify required MV3 artifacts
  const requiredFiles = [
    'manifest.json',
    'sidepanel.html',
    'background.js',
    'content.js',
    'canvas-hook.js',
    'icons/icon16.png',
    'icons/icon48.png',
    'icons/icon128.png',
  ];

  for (const rel of requiredFiles) {
    const full = path.join(DIST, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required build output: ${full}`);
    }
  }

  console.log('Extension MV3 build succeeded:', DIST);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
