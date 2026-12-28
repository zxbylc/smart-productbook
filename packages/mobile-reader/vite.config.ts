import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import * as path from 'node:path';

const pkgRoot = path.resolve(__dirname, '..');
const sharedSrc = path.resolve(pkgRoot, 'shared/src/index.ts');
const sharedUi = path.resolve(pkgRoot, 'shared/ui');
const viewerSrc = path.resolve(pkgRoot, 'viewer/src/index.tsx');
const readonlySrc = path.resolve(pkgRoot, 'readonly-ui/src/index.tsx');

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@productbook/shared/ui', replacement: sharedUi },
      { find: '@productbook/readonly-ui/styles.css', replacement: path.resolve(pkgRoot, 'readonly-ui/src/readonly.css') },
      { find: '@productbook/shared', replacement: sharedSrc },
      { find: '@productbook/viewer', replacement: viewerSrc },
      { find: '@productbook/readonly-ui', replacement: readonlySrc },
    ],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
    sourcemap: false,
    // 顶栏「六边形开卷」标志（SVG 仅 530B）默认会被内联成 data URI，
    // 这里例外地不内联，让 logo-book.svg 作为独立文件产出，便于线上缓存与验收核对。
    assetsInlineLimit: 0,
  },
});
