import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: { host: true, port: 5175 },
  build: { target: 'es2020', outDir: 'dist' },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
