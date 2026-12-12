// Run with `npm run lint`.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// One job per function: a longer one should be split.
const functionLength = ['error', { max: 40, skipBlankLines: true, skipComments: true }];

export default defineConfig(
  globalIgnores(['out/**', '__.vscode/**']),
  {
    files: ['src/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': true, 'ts-ignore': true }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      'max-lines-per-function': functionLength,
      // Booleans read as questions. Properties of objects T3 sends keep T3's names.
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: ['variable', 'parameter', 'classProperty', 'parameterProperty', 'classicAccessor'],
          types: ['boolean'],
          format: ['PascalCase'],
          prefix: ['is', 'has', 'should', 'can'],
        },
      ],
    },
  },
  {
    // Tests and scripts run in Node on the compiled code.
    files: ['test/**/*.js', 'test-vscode/**/*.js', 'scripts/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { 'prefer-const': 'error', 'no-var': 'error', eqeqeq: ['error', 'always'] },
  },
  {
    // The chat page: plain JavaScript that runs in the webview.
    files: ['media/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, acquireVsCodeApi: 'readonly' },
    },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      // The file's wrapper is not a function to split.
      'max-lines-per-function': functionLength,
      // Agent output must only ever be added as text.
      'no-restricted-properties': [
        'error',
        { property: 'innerHTML', message: 'Add text with textContent or append().' },
        { property: 'outerHTML', message: 'Add text with textContent or append().' },
        { property: 'insertAdjacentHTML', message: 'Add text with textContent or append().' },
      ],
    },
  }
);
