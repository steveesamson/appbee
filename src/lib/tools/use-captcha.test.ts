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
				expect.objectContaining({ NX: true })
			);
		} finally {
			appState({ useRedis: undefined } as never);
		}
	});
});
