import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/generated/**',
      'packages/database/prisma/migrations/**',
      // The SPA lints itself with its own flat config (React + browser globals).
      'apps/web/**',
      // Locally installed agent skills (git-ignored); not our code.
      '.agents/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Root-level config files sit outside every workspace's tsconfig
          // `include`; this hands them the default project instead of
          // failing with "not found by the project service".
          allowDefaultProject: [
            'eslint.config.mjs',
            'vitest.config.ts',
            'scripts/*.mjs',
            'scripts/*.ts',
            'packages/core/tests/fixtures/import/*.mjs',
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      // `any` erases exactly the guarantees this codebase leans on.
      '@typescript-eslint/no-explicit-any': 'error',
      eqeqeq: ['error', 'smart'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Scripts and seeds are meant to talk to a terminal.
    files: [
      'packages/database/src/seed.ts',
      'packages/database/scripts/**/*.ts',
      'scripts/**',
      '**/scripts/**',
    ],
    rules: { 'no-console': 'off' },
  },
  {
    // Plain Node scripts (no TypeScript to supply the globals).
    files: ['**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
