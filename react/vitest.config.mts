import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['src/**/*.spec.tsx'], environment: 'jsdom', globals: true },
});
