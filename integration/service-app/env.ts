import { join } from 'node:path';
import type { StoreConfig } from '$lib/types.js';

/** What integration/services.test.ts runs this app with. */
const { APPBEE_IT_SERVICES: kind = 'sqlite', APPBEE_IT_SERVICES_DIR: dir = '' } = process.env;
export const multiTenant = process.env.APPBEE_IT_SERVICES_TENANTS === 'true';
export const appName = `Services ${kind} ${multiTenant ? 'multi' : 'single'}`;

const login = { host: '127.0.0.1', user: 'appbee', password: 'appbee', database: 'appbee' };
export const connection = (): StoreConfig => {
	switch (kind) {
		case 'pg':
			return { type: 'pg', port: 55432, ...login };
		case 'mysql':
			return { type: 'mysql2', port: 53306, ...login };
		case 'mongodb':
			return {
				type: 'mongodb',
				connectionString: 'mongodb://127.0.0.1:57017',
				database: 'it_services'
			};
		default:
			return { type: 'sqlite3', database: join(dir, 'services.db') };
	}
};
