import { defineModel } from "$lib/utils/helpers.js";
import { v } from '$lib/common/valibot.js';

const schema = v.object({
    id: v.number(),
    title: v.string(),
    text: v.string(),
});

export default defineModel<typeof schema>({
    schema,
    store: 'article',
    collection: '_accounts_store'
});