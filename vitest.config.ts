import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    include: ['api/**/*.test.ts', 'src/**/*.test.ts', 'middleware.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'lcov'],
      // scripts/subscription-bridge.mjs is a real source file Sonar counts
      // (sonar.sources=.): it is import-safe (CLI entry is main-guarded) and
      // covered by api/subscription-bridge.test.ts. Do not remove it to game
      // coverage — it is tested, not excluded.
      include: ['src/**/*.{ts,tsx}', 'api/**/*.ts', 'middleware.ts', 'scripts/**/*.mjs'],
      exclude: ['**/*.test.ts', '**/*.test.tsx', '**/*.d.ts'],
    },
    env: {
      // src/lib/sync.ts creates a Supabase client at module load time using
      // import.meta.env — these dummy values let it load under Vitest
      // without a real Supabase connection. Fine for unit tests that never
      // actually call the Supabase client.
      VITE_SUPABASE_URL: 'https://test.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
