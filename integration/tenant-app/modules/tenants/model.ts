import { defineModel } from '$lib/utils/helpers.js';
import { v } from '$lib/common/valibot.js';
import type { Infer } from '$lib/utils/valibot/schema.js';

const schema = v.object({
	id: v.optional(v.any()),
	name: v.string(),
	active: v.boolean(),
	apiKey: v.string(), // encrypted
	plan: v.picklist(['free', 'pro'])
});
export type Tenant = Infer<typeof schema>;

export default defineModel<typeof schema>({
	schema,
	store: 'core',
	collection: 'tenants',
	insertKey: 'id',
	uniqueKeys: ['id', 'name'],
	excludes: ['apiKey']
});
