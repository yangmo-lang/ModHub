// ESLint：抓真正的錯誤（未定義變數、react-hooks 相依）為主，不管排版
import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['dist/**', 'release/**', 'node_modules/**', 'electron/onedragon-plugin/**', 'vendor/**'] },
  js.configs.recommended,
  {
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      'no-regex-spaces': 'off',
      // 字串、正規表示式裡的 BOM / 全形空白是故意的
      'no-irregular-whitespace': ['error', { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true, skipJSXText: true }],
      'no-useless-escape': 'off',
      'no-cond-assign': ['error', 'except-parens'],
    },
  },
  {
    files: ['electron/**/*.cjs', 'scripts/**/*.cjs', 'test/**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', ecmaVersion: 2024, globals: { ...globals.node } },
  },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: '18.3' } },
    plugins: { react, 'react-hooks': reactHooks },
    rules: {
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['src/__tests__/**', 'src/test-setup.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  { files: ['vite.config.js', 'eslint.config.mjs'], languageOptions: { sourceType: 'module', globals: { ...globals.node } } },
];
