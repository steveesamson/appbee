import { expect, describe, it, vi, beforeAll } from 'vitest';
import jwt from 'jsonwebtoken';
import svgCaptcha from 'svg-captcha';
import type { Params, Request, Response } from '$lib/types.js';
import { appState } from './app-state.js';
import { useCaptcha, useCaptchaVerifier } from './use-captcha.js';

const capture = () => {
	const out: { status?: number; body?: Params } = {};
	const res = {
		status(s: number) {
			out.status = s;
			return res;
		},
		json(b: Params) {
			out.body = b;
			return res;
		}
	} as unknown as Response;
	return { res, out };
};

describe('use-captcha.js', () => {
	beforeAll(() => {
		appState({ env: { SECRET: 'captcha-secret' } } as never);
		vi.spyOn(svgCaptcha, 'create').mockReturnValue({ text: 'AbC9', data: '<svg/>' });
	});

	it('should be defined', () => {
		expect(useCaptcha).toBeTypeOf('function');
		expect(useCaptchaVerifier).toBeTypeOf('function');
	});

	it('should send the image and a token, never the answer', async () => {
		const { res, out } = capture();
		await useCaptcha()({ context: {} } as unknown as Request, res);
		expect(out.status).toBe(200);
		expect(out.body?.data).toBeDefined();
		expect(out.body?.token).toBeTypeOf('string');
		expect(out.body?.text).toBeUndefined();
		expect(JSON.stringify(out.body)).not.toContain('AbC9');
	});

	it('should accept the right answer and reject a wrong one', async () => {
		const { res, out } = capture();
		await useCaptcha()({ context: {} } as unknown as Request, res);
		const token = out.body!.token;

		const ok = vi.fn();
		await useCaptchaVerifier()(
			{ context: { data: { captcha: 'abc9', captchaToken: token } } } as unknown as Request,
			capture().res,
			ok
		);
		expect(ok).toHaveBeenCalled();

		const fresh = capture();
		await useCaptcha()({ context: {} } as unknown as Request, fresh.res);
		const bad = capture();
		const notOk = vi.fn();
		await useCaptchaVerifier()(
			{
				context: { data: { captcha: 'zzzz', captchaToken: fresh.out.body!.token } }
			} as unknown as Request,
			bad.res,
			notOk
		);
		expect(notOk).not.toHaveBeenCalled();
		expect(bad.out.status).toBe(400);
	});

	it('should reject a forged token', async () => {
		const bad = capture();
		const next = vi.fn();
		await useCaptchaVerifier()(
			{ context: { data: { captcha: 'abc9', captchaToken: 'not.a.token' } } } as unknown as Request,
			bad.res,
			next
		);
		expect(next).not.toHaveBeenCalled();
		expect(bad.out.status).toBe(400);
	});

	const issue = async () => {
		const { res, out } = capture();
		await useCaptcha()({ context: {} } as unknown as Request, res);
		return out.body!.token as string;
	};
	const check = async (answer: string, token: string) => {
		const next = vi.fn();
		const { res, out } = capture();
		await useCaptchaVerifier()(
			{ context: { data: { captcha: answer, captchaToken: token } } } as unknown as Request,
			res,
			next
		);
		return { passed: next.mock.calls.length > 0, status: out.status };
	};

	it('should accept a solved captcha only once', async () => {
		const token = await issue();
		expect((await check('abc9', token)).passed).toBe(true);
		expect(await check('abc9', token)).toEqual({ passed: false, status: 400 });
	});

	it('should allow one attempt per captcha, so a wrong guess cannot be retried', async () => {
		const token = await issue();
		expect((await check('nope', token)).passed).toBe(false);
		expect((await check('abc9', token)).passed).toBe(false);
	});

	it('should sign captchas with a key of their own, not the app secret', async () => {
		const token = await issue();
		expect(() => jwt.verify(token, 'captcha-secret', { algorithms: ['HS256'] })).toThrow();
	});

	it('should answer 500 when there is no secret to sign with', async () => {
		appState({ env: {} } as never);
		try {
			const { res, out } = capture();
			await useCaptcha()({ context: {} } as unknown as Request, res);
			expect(out).toEqual({ status: 500, body: { error: 'Captcha is not configured.' } });
		} finally {
			appState({ env: { SECRET: 'captcha-secret' } } as never);
		}
	});

	it('should reject when the answer or token is missing or not a string', async () => {
		const token = await issue();
		for (const data of [
			{ captchaToken: token },
			{ captcha: 'abc9' },
			{ captcha: 9, captchaToken: token }
		]) {
			const next = vi.fn();
			const { res, out } = capture();
			await useCaptchaVerifier()({ context: { data } } as unknown as Request, res, next);
			expect(next).not.toHaveBeenCalled();
			expect(out.status).toBe(400);
		}
	});

	it('should reject every answer when there is no secret', async () => {
		const token = await issue();
		appState({ env: {} } as never);
		try {
			expect(await check('abc9', token)).toEqual({ passed: false, status: 400 });
		} finally {
			appState({ env: { SECRET: 'captcha-secret' } } as never);
		}
	});

	it('should read the answer from the context itself and from custom fields', async () => {
		const token = await issue();
		const next = vi.fn();
		await useCaptchaVerifier({ answerField: 'answer', tokenField: 'challenge' })(
			{ context: { answer: 'ABC9 ', challenge: token } } as unknown as Request,
			capture().res,
			next
		);
		expect(next).toHaveBeenCalledOnce();
	});

	it('should reject an expired captcha', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const token = await issue();
			vi.setSystemTime(Date.now() + 6 * 60 * 1000);
			expect(await check('abc9', token)).toEqual({ passed: false, status: 400 });
		} finally {
			vi.useRealTimers();
		}
	});

	it('should reject a validly signed token without an id', async () => {
		const { createHmac } = await import('node:crypto');
		const key = createHmac('sha256', 'captcha-secret').update('appbee:captcha').digest('hex');
		const cap = createHmac('sha256', key).update('abc9').digest('hex');
		const token = jwt.sign({ cap }, key, { algorithm: 'HS256', expiresIn: 60 });
		expect(await check('abc9', token)).toEqual({ passed: false, status: 400 });
	});

	it('should record spent captchas in Redis when there is a bus', async () => {
		const seen = new Set<string>();
		const set = vi.fn(async (key: string) => (seen.has(key) ? null : (seen.add(key), 'OK')));
		appState({ useRedis: () => ({ set }) } as never);
		try {
			const token = await issue();
			expect((await check('abc9', token)).passed).toBe(true);
			expect((await check('abc9', token)).passed).toBe(false);
			expect(set).toHaveBeenCalledWith(
				expect.stringMatching(/^appbee:captcha:/),
				'1',
				expect.objectContaining({
					condition: 'NX',
					expiration: { type: 'EX', value: expect.any(Number) }
				})
			);
		} finally {
			appState({ useRedis: undefined } as never);
		}
	});

	// On put, patch and destroy, schema validation runs before route guards and drops fields the
	// schema doesn't declare, so the verifier falls back to the body and query as sent.
	it('should read the fields from the raw body when validation dropped them', async () => {
		const token = await issue();
		const next = vi.fn();
		const req = {
			context: { params: { id: 1 }, query: {}, data: { name: 'Ann' } },
			body: { data: { name: 'Ann', captcha: 'abc9', captchaToken: token } }
		} as unknown as Request;
		await useCaptchaVerifier()(req, capture().res, next);
		expect(next).toHaveBeenCalledOnce();
		expect(req.context).toEqual({ params: { id: 1 }, query: {}, data: { name: 'Ann' } });
	});

	it('should read the fields from the query string, as DELETE sends them', async () => {
		const token = await issue();
		const next = vi.fn();
		const req = {
			context: { params: { id: 1 }, query: {} },
			query: { captcha: 'abc9', captchaToken: token }
		} as unknown as Request;
		await useCaptchaVerifier()(req, capture().res, next);
		expect(next).toHaveBeenCalledOnce();
	});

	it('should remove the captcha fields from the context once the answer is right', async () => {
		const token = await issue();
		const req = {
			context: { params: {}, data: { email: 'a@x.io', captcha: 'abc9', captchaToken: token } }
		} as unknown as Request;
		await useCaptchaVerifier()(req, capture().res, vi.fn());
		expect(req.context).toEqual({ params: {}, data: { email: 'a@x.io' } });
	});

	it('should prefer the context to the raw body', async () => {
		const token = await issue();
		const next = vi.fn();
		await useCaptchaVerifier()(
			{
				context: { data: { captcha: 'abc9', captchaToken: token } },
				body: { data: { captcha: 'wrong', captchaToken: token } }
			} as unknown as Request,
			capture().res,
			next
		);
		expect(next).toHaveBeenCalledOnce();
	});
});
