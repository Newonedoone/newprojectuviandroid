import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const rendererRoot = resolve('src/renderer');

export default defineConfig({
  root: rendererRoot,
  base: './',
  publicDir: resolve(rendererRoot, 'public'),
  define: {
    __UVI_OPENANI__: 'false',
    __UVI_IDLE_ANIMATIONS__: 'false',
  },
  resolve: {
    alias: {
      '@renderer': resolve(rendererRoot, 'src'),
    },
  },
  plugins: [
    react(),
    {
      name: 'uvi-android-bridge',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html.replace('<head>', '<head>\n    <script src="./android-bridge.js"></script>');
        },
      },
    },
  ],
  build: {
    outDir: resolve('android/app/src/main/assets/renderer'),
    emptyOutDir: true,
  },
});
