export default [
  { ignores: ['reference/**', '**/node_modules/**', '**/dist/**', '**/.next/**', '**/.generated/**', '**/.offline/**'] },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'no-debugger': 'error',
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-constant-binary-expression': 'error',
      'no-sparse-arrays': 'error',
      'valid-typeof': 'error',
      'constructor-super': 'error',
      'no-this-before-super': 'error',
    },
  },
];
