import { definePolicy } from '$lib/utils/helpers.js';

export default definePolicy({
	'*': false,
	get: { '/services/:id?': true },
	post: {
		'/services': true,
		'/services/:id/start': true,
		'/services/:id/stop': true,
		'/services/:id/disable': true,
		'/services/:id/enable': true
	},
	put: { '/services/:id': true },
	delete: { '/services/:id': true }
});
