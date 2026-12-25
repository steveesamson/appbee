import { defineModel } from '$lib/utils/helpers.js';
import { v } from '$lib/common/valibot.js';

const schema = v.object({ id: v.optional(v.any()), title: v.string() });

export default defineModel<typeof schema>({
	schema,
	collection: 'notes',
	insertKey: 'id',
	uniqueKeys: ['id']
});
