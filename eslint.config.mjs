import { defineConfig } from 'eslint/config';
import tseslint from '@electron-toolkit/eslint-config-ts';
import eslintConfigPrettier from '@electron-toolkit/eslint-config-prettier';
import eslintPluginReact from 'eslint-plugin-react';
import eslintPluginReactHooks from 'eslint-plugin-react-hooks';
import eslintPluginReactRefresh from 'eslint-plugin-react-refresh';

export default defineConfig(
  // В src/renderer/public лежат готовые файлы Basis, VAD и ONNX Runtime.
  // У самостоятельных пакетов в packages своё окружение.
  // scripts — установка весов OpenANI и расшифровка стеков.
  // Как и хуки в build, они написаны на JS без аннотаций типов TypeScript.
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/out',
      'src/renderer/public',
      'build',
      'packages',
      'scripts',
    ],
  },
  tseslint.configs.recommended,
  eslintPluginReact.configs.flat.recommended,
  eslintPluginReact.configs.flat['jsx-runtime'],
  {
    settings: {
      react: {
        version: 'detect',
      },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': eslintPluginReactHooks,
      'react-refresh': eslintPluginReactRefresh,
    },
    rules: {
      ...eslintPluginReactHooks.configs.recommended.rules,
      ...eslintPluginReactRefresh.configs.vite.rules,
    },
  },
  eslintConfigPrettier,
);
