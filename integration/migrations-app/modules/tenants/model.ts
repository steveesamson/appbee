import { v } from '$lib/common/valibot.js';
import { defineModel } from '$lib/utils/helpers.js';

const schema = v.object({
	id: v.any(),
	name: v.string(),
	secret: v.string(),
	active: v.boolean()
});

export default defineModel<typeof schema>({
	schema,
	store: 'core',
	insertKey: 'id',
	uniqueKeys: ['id', 'name']
});
