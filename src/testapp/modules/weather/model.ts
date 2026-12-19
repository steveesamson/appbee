import  { defineModel } from "$lib/utils/helpers.js"
import { v } from '$lib/common/valibot.js';

const schema = v.object({
    id: v.number(),
    location: v.string(),
    temperature: v.number(),
});

export default defineModel<typeof schema>({
    schema,
    store: 'queue',
    collection: '_accounts_store'
});