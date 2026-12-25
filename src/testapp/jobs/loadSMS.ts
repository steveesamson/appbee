import type { Job } from '$lib/types.js';

export const loadSMS: Job<void> = () => {
	console.log('loadSMS Job is running...');
};

declare global {
	interface Jobs {
		loadSMS: Job<void>;
	}
}
