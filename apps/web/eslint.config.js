import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // The SPA may depend on the shared contracts and nothing else from the
      // workspace: core and database pull in Prisma, ioredis and node builtins.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            '@memberadmin/core',
            '@memberadmin/core/*',
            '@memberadmin/database',
            '@memberadmin/database/*',
          ],
        },
      ],
    },
  },
  {
    // Playwright tests, not React: fixtures call `use()`, which is not a hook,
    // and API responses are read loosely on purpose.
    files: ['e2e/**', 'playwright.config.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'no-empty-pattern': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['sw/**/*.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // Vendored shadcn output. Kept lint-clean of our rules rather than edited,
    // so `shadcn add --diff` stays a meaningful comparison against upstream.
    files: ['src/components/ui/**', 'src/hooks/use-mobile.ts'],
    rules: {
      'react-refresh/only-export-components': 'off',
      'react-hooks/set-state-in-effect': 'off',
    },
  },
])
