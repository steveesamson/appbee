import { defineMigration } from '$lib/tools/migrate.js';

export default defineMigration({
	up: (db) =>
		db.schema
			? db.schema.createTable('notes', (t: import('knex').Knex.CreateTableBuilder) => {
					t.increments('id');
					t.string('title');
				})
			: db.createCollection('notes'),
	down: (db) => (db.schema ? db.schema.dropTable('notes') : db.collection('notes').drop())
});
