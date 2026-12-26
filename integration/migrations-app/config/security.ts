import { defineSecret } from '$lib/utils/helpers.js';

export default defineSecret({
	core: {
		tokenSecret: 'integration-secret-of-32-characters!',
		encryptionKey: 'integration-encryption-key-of-32-chars!'
	}
});
