import { defineConfig } from 'vitest/config';
import { sveltekit } from '@sveltejs/kit/vite';
import kitConfig from './kit.config.js';

// Integration tests run against the databases and Redis in integration/docker-compose.yml:
//   npm run test:integration       (starts the containers, runs the tests)
//   npm run test:integration:down  (stops and removes them)
// Limit the stores with APPBEE_IT_STORES, e.g. APPBEE_IT_STORES=sqlite,pg or APPBEE_IT_STORES=redis.
export default defineConfig({
	plugins: [sveltekit(kitConfig)],
	test: {
		name: 'integration',
		environment: 'node',
		include: ['integration/**/*.test.ts'],
		expect: { requireAssertions: true },
		testTimeout: 30_000,
		hookTimeout: 60_000
	}
});
