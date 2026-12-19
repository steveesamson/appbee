import { expect, describe, it, vi, beforeAll } from 'vitest';
import svgCaptcha from "svg-captcha";
import type { Params, Request, Response } from "$lib/types.js";
import { appState } from "./app-state.js";
import { useCaptcha, useCaptchaVerifier } from "./use-captcha.js";

const capture = () => {
	const out: { status?: number; body?: Params } = {};
	const res = {
		status(s: number) { out.status = s; return res; },
		json(b: Params) { out.body = b; return res; },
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
		await useCaptchaVerifier()({ context: { data: { captcha: 'abc9', captchaToken: token } } } as unknown as Request, capture().res, ok);
		expect(ok).toHaveBeenCalled();

		const bad = capture();
		const notOk = vi.fn();
		await useCaptchaVerifier()({ context: { data: { captcha: 'zzzz', captchaToken: token } } } as unknown as Request, bad.res, notOk);
		expect(notOk).not.toHaveBeenCalled();
		expect(bad.out.status).toBe(400);
	});

	it('should reject a forged token', async () => {
		const bad = capture();
		const next = vi.fn();
		await useCaptchaVerifier()({ context: { data: { captcha: 'abc9', captchaToken: 'not.a.token' } } } as unknown as Request, bad.res, next);
		expect(next).not.toHaveBeenCalled();
		expect(bad.out.status).toBe(400);
	});
});
