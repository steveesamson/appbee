import { defineStore } from '$lib/utils/helpers.js';
import { connection } from '../connection.js';

// `fixed` is a tenant set up here, which config/tenants.ts is never asked for.
export default defineStore({ core: connection('core'), fixed: connection('fixed') });
