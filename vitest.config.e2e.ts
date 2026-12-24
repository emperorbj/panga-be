import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    setupFiles: ['./test/no-real-emails.ts'],
    include: ['**/*.e2e-spec.ts'],
  },
});
