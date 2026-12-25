import { join } from 'node:path';
import type { StoreConfig } from '$lib/types.js';

/** The kind of store under test and, for SQLite, where its files go (integration/tenants.test.ts). */
const { APPBEE_IT_TENANTS: kind, APPBEE_IT_TENANTS_DIR: dir = '' } = process.env;

export const connection = (name: string): StoreConfig => {
	const database = `it_tenants_${name}`;
	switch (kind) {
		case 'pg':
			return {
				type: 'pg',
				host: '127.0.0.1',
				port: 55432,
				user: 'appbee',
				password: 'appbee',
				database
			};
		case 'mongodb':
			return { type: 'mongodb', connectionString: 'mongodb://127.0.0.1:57017', database };
		default:
			return { type: 'sqlite3', database: join(dir, `${database}.db`) };
	}
};
