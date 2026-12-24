import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { StatusCodes } from 'http-status-codes';
import type { NextFunction, Params, Request, Response } from '$lib/types.js';
import svgCaptcha from 'svg-captcha';
import { appState } from './app-state.js';

/** How long a captcha stays valid, in seconds. */
const CAPTCHA_TTL_SECONDS = 5 * 60;

const digest = (key: string, answer: string) =>
	createHmac('sha256', key).update(`${answer}`.trim().toLowerCase()).digest('hex');

/**
 * Captchas use their own key, derived from the app secret, so a captcha token can never be
 * mistaken for (or help forge) a session token signed with the secret itself.
 */
const captchaKey = (secret: string) =>
	createHmac('sha256', secret).update('appbee:captcha').digest('hex');

/** In-process record of spent captchas when there is no Redis bus: id -> expiry (ms). */
const spent = new Map<string, number>();

/**
 * Marks a captcha as used and says whether this was its first use. With a Redis bus the record
 * is shared by every instance; without one it is kept in this process only.
 */
const spendOnce = async (id: string, expiresAt: number): Promise<boolean> => {
	const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
	const { useRedis } = appState();
	if (useRedis) {
		const reply = await useRedis().set(`appbee:captcha:${id}`, '1', {
			condition: 'NX',
			expiration: { type: 'EX', value: ttl }
		});
		return reply === 'OK';
	}
	const now = Date.now();
	for (const [key, expiry] of spent) {
		if (expiry <= now) spent.delete(key);
	}
	if (spent.has(id)) return false;
	spent.set(id, expiresAt);
	return true;
};

/**
 * Sends a captcha image with a signed, expiring token. The answer itself never leaves the
 * server: the token holds only an HMAC of it, so the client can't read or brute-force it.
 * Check the client's answer with `use.verifyCaptcha()`.
 */
export const useCaptcha = () => async (req: Request, res: Response) => {
	const {
		env: { SECRET }
	} = appState();
	if (!SECRET) {
		return res
			.status(StatusCodes.INTERNAL_SERVER_ERROR)
			.json({ error: 'Captcha is not configured.' });
	}
	const { default: jwt } = await import('jsonwebtoken');
	const captcha = svgCaptcha.create({ ignoreChars: '0o1il', noise: 3 });
	const key = captchaKey(SECRET);
	const token = jwt.sign({ cap: digest(key, captcha.text) }, key, {
		expiresIn: CAPTCHA_TTL_SECONDS,
		algorithm: 'HS256',
		jwtid: randomUUID()
	});
	res.status(StatusCodes.OK).json({ data: encodeURIComponent(captcha.data), token });
};

const isRecord = (value: unknown): value is Params =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Where the captcha fields can be: the request's `data`, the request itself, then the same in the
 * body and query string as the client sent them. The raw body and query matter on `put`, `patch`
 * and `destroy`, whose schema validation runs before route guards and drops undeclared fields.
 * `DELETE` has no body, so there the fields come in the query string.
 */
const captchaSources = (req: Request): Params[] => {
	const context = req.context as Params | undefined;
	const raw = req as unknown as { body?: unknown; query?: unknown };
	const body = isRecord(raw.body) ? raw.body : undefined;
	return [context?.data, context, context?.query, body?.data, body, raw.query].filter(isRecord);
};

/** Removes the captcha fields from the context, so they never reach a record or a filter. */
const dropFields = (req: Request, fields: string[]) => {
	const context = req.context as Params | undefined;
	for (const target of [context?.data, context, context?.query].filter(isRecord)) {
		for (const field of fields) delete target[field];
	}
};

/**
 * Middleware that checks a captcha answer against the token `use.captcha()` issued. Each token
 * can be checked once. With a Redis bus that holds across instances; without one, per process.
 * By default it reads `captcha` (the answer) and `captchaToken` from the request data, or from the
 * query string, and removes both from `req.context` once the answer is right.
 */
export const useCaptchaVerifier =
	({ answerField = 'captcha', tokenField = 'captchaToken' } = {}) =>
	async (req: Request, res: Response, next?: NextFunction) => {
		const {
			env: { SECRET }
		} = appState();
		const source =
			captchaSources(req).find((from) => answerField in from || tokenField in from) ?? {};
		const answer = source[answerField];
		const token = source[tokenField];
		const reject = () => res.status(StatusCodes.BAD_REQUEST).json({ error: 'Invalid captcha.' });
		if (!SECRET || typeof answer !== 'string' || typeof token !== 'string') {
			return reject();
		}
		const { default: jwt } = await import('jsonwebtoken');
		const key = captchaKey(SECRET);
		let claims: Params;
		try {
			claims = jwt.verify(token, key, { algorithms: ['HS256'] }) as Params;
		} catch {
			return reject();
		}
		// Each captcha allows one attempt, right or wrong: a solved captcha can't be replayed,
		// and a wrong guess can't be retried on the same image.
		if (
			typeof claims?.jti !== 'string' ||
			!(await spendOnce(claims.jti, Number(claims.exp) * 1000))
		) {
			return reject();
		}
		const expected = Buffer.from(`${claims?.cap ?? ''}`);
		const actual = Buffer.from(digest(key, answer));
		if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
			return reject();
		}
		dropFields(req, [answerField, tokenField]);
		next?.();
	};
