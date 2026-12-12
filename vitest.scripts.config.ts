import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'node',
    include: ['scripts/**/*.ts'],
    exclude: ['scripts/matchtest.ts', '**/node_modules/**'],
    reporter: 'verbose',
  },
});
