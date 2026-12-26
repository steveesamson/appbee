import { join } from 'node:path';
import type { StoreConfig } from '$lib/types.js';

/** The kind of store under test and, for SQLite, where its files go (integration/migrations.test.ts). */
export const connection = (name: string): StoreConfig => {
	const { APPBEE_IT_MIGRATIONS: kind, APPBEE_IT_MIGRATIONS_DIR: dir = '' } = process.env;
	const database = `it_migrations_${name}`;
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
