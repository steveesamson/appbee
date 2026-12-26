import { defineMigration } from '$lib/tools/migrate.js';

// The suite runs on SQL and MongoDB; an app's migrations are for one of them.
export default defineMigration({
	up: (db) =>
		db.schema
			? db.schema.createTable('tenants', (t: import('knex').Knex.CreateTableBuilder) => {
					t.increments('id');
					t.string('name').notNullable().unique();
					t.string('secret');
					t.boolean('active');
				})
			: db.collection('tenants').createIndex({ name: 1 }, { unique: true }),
	down: (db) => (db.schema ? db.schema.dropTable('tenants') : db.collection('tenants').drop())
});
