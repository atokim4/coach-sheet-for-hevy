import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig({
  root: 'web', plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0, rolldownOptions: { input: { index: 'web/index.html', privacy: 'web/privacy.html' } } },
});
