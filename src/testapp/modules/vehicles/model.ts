import { defineModel } from "$lib/utils/helpers.js";
import { v } from '$lib/common/valibot.js';

const schema = v.object({
    id: v.number(),
    make: v.string(),
    model: v.string()
});

export default defineModel<typeof schema>({
    schema,
});