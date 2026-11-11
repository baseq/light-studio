import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'

// Each package is listed bare and with a subpath wildcard so imports like `three/examples/...` are caught too.
const external = ['three', 'react', 'react-dom', 'zustand', '@react-three'].flatMap((p) => [p, `${p}/**`])

// Layer rules: which src/ layers each layer must NOT import. Each layer is matched bare (`../storage`, which
// resolves to its index) and with a subpath, both relative and through the `@/` alias.
const layer = (name) => [`**/${name}`, `**/${name}/**`, `@/${name}`, `@/${name}/**`]
const forbidLayers = (layers) => layers.flatMap(layer)
const rule = (extPatterns, layers, message) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        ...(extPatterns.length ? [{ group: extPatterns, message }] : []),
        ...(layers.length ? [{ group: forbidLayers(layers), message }] : []),
      ],
    },
  ],
})

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'public', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    files: ['src/core/**'],
    rules: rule(external, ['store', 'engine', 'ui', 'storage', 'app'], 'core/ must stay pure: no three/react/zustand and no other src layers.'),
  },
  {
    files: ['src/store/**'],
    rules: rule([], ['engine', 'ui', 'storage', 'app'], 'store/ may import only core/.'),
  },
  {
    files: ['src/storage/**'],
    rules: rule([], ['store', 'engine', 'ui', 'app'], 'storage/ may import only core/.'),
  },
  {
    files: ['src/engine/**'],
    rules: rule([], ['ui', 'storage', 'app'], 'engine/ may import only core/ and store/.'),
  },
  {
    files: ['src/ui/**'],
    rules: rule([], ['storage', 'app'], 'ui/ may import only core/, store/ and engine/.'),
  },
  {
    files: ['e2e/**', 'scripts/**', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
)
