import { definePolicy } from '$lib/utils/helpers.js';

export default definePolicy({
	'*': true,
	get: { '/notes/pro': 'isPro', '/notes/mine': 'isSignedIn' }
});
