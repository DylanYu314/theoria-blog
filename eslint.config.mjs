// eslint-config-next 16 ships native flat configs, so no FlatCompat shim is
// needed. (Going through @eslint/eslintrc instead throws a circular-structure
// error in the legacy config validator.)
import coreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'dist/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  ...coreWebVitals,
  ...nextTypescript,
];

export default config;
