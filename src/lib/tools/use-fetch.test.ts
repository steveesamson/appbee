import { describe, it, expect, vi, afterEach } from 'vitest';
import * as usefetch from './use-fetch.js';

describe('use-fetch.js', () => {
	it('expects it to be defined', () => {
		expect(usefetch).toBeDefined();
	});

	it('should return an error', async () => {
		const res = await usefetch.get('/non-exitent-url');
		expect(res.error).toBeDefined();
		expect(res.status).toBe(444);
	});
	describe('responses', () => {
		const respond = (body: string | null, status: number, statusText = '') =>
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => new Response(body, { status, statusText }))
			);
		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it("keeps the server's error message with the real status", async () => {
			respond(JSON.stringify({ error: 'Email already used' }), 409, 'Conflict');
			expect(await usefetch.post('/users', {})).toEqual({
				error: 'Email already used',
				status: 409
			});
		});
		it('falls back to the status text for a body without an error', async () => {
			respond('<html>Bad gateway</html>', 502, 'Bad Gateway');
			expect(await usefetch.get('/users')).toEqual({ error: 'Bad Gateway', status: 502 });
		});
		it('treats an empty successful body as success, not a network failure', async () => {
			respond(null, 204);
			expect(await usefetch.destroy('/users/1')).toEqual({ status: 204 });
		});
	});
});
