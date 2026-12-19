import { defineModel } from "$lib/utils/helpers.js";
import { v } from "$lib/common/valibot.js"
 
defineModel({
    schema: v.object({
        name: v.string(),
        id: v.number()
    }),
    collection: '_accounts_store'
});
