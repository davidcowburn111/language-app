import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __APP_VERSION__: '"test"', __BUILD_NUMBER__: '""' },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
});
