import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.ts', 'server/test/**/*.test.ts'],
    environment: 'node',
    // Die Sync-Engine-Tests hängen an Zeitabläufen (Seeding nach dem ersten Abgleich); bei vielen gleichzeitigen Testdateien wurden sie flackrig.
    maxWorkers: 4,
  },
});
