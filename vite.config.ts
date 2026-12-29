import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const inputs: Record<string, string> = {
  main: resolve(__dirname, 'index.html'),
};

const previewHtml = resolve(__dirname, 'preview.html');
if (existsSync(previewHtml)) {
  inputs.preview = previewHtml;
}

export default defineConfig({
  base: './',
  server: {
    port: 5173,
    open: false,
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      input: inputs,
    },
  },
});
