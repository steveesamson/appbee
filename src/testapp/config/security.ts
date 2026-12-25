import { defineSecret } from '$lib/utils/helpers.js';

type SecType = {
	ANY: string;
	PEP: string;
};
export default defineSecret<SecType>({
	core: {
		tokenSecret: 'my53cr3t',
		ANY: 'ANY',
		PEP: 'PEP'
	},
	demo: {
		ANY: 'DEMO-ANY',
		PEP: 'DEMO-PEP'
	}
});
