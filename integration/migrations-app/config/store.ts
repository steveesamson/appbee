import { defineStore } from '$lib/utils/helpers.js';
import { connection } from '../connection.js';

// `fixed` is a tenant set up here. The cache is no database: migrate leaves it alone, and must
// not need it to be running.
export default defineStore({
	core: connection('core'),
	fixed: connection('fixed'),
	cache: { type: 'redis', host: '127.0.0.1', port: 1 }
});
