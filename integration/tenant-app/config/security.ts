import { defineSecret } from '$lib/utils/helpers.js';

export default defineSecret({
	core: {
		secret: 'integration-secret-of-32-characters!',
		encryptionKey: 'integration-encryption-key-of-32-chars!'
	}
});
