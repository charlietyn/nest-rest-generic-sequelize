import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  // The core is authored, and checked, in nest-rest-generic-typeorm.
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'graphify-out/**', '.artifacts/**', 'src/core/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    extends: [...tseslint.configs.strictTypeChecked],
    languageOptions: { parserOptions: { project: './tsconfig.test.json', tsconfigRootDir: import.meta.dirname } },
    rules: {
      // Nest modules are classes with nothing but a decorator or static factories.
      '@typescript-eslint/no-extraneous-class': 'off',
      // Nest reads the types to inject from the constructor of the subclass.
      '@typescript-eslint/no-useless-constructor': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    files: ['test/**/*.ts'],
    // Nest 11 types its options as classes and Nest 12 as interfaces: a literal is right for both.
    rules: { '@typescript-eslint/no-unsafe-class-instance-assignment': 'off' },
  },
);
