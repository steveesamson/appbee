import { v } from '$lib/common/valibot.js';
import { defineModel } from "$lib/utils/helpers.js";

const schema = v.object({
  id: v.string(),
  username: v.string(),
  email: v.string(),
  password: v.string(),
  withError: v.optional(v.string())
});

export default defineModel<typeof schema>({
  schema,
  store: 'people',
  searchPath: ['username', 'account_name'],
  insertKey: 'id',
  uniqueKeys: ['id'],
});