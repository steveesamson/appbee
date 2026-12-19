import { createHmac, timingSafeEqual } from "node:crypto";
import { StatusCodes } from "http-status-codes";
import type { NextFunction, Params, Request, Response } from "$lib/types.js";
import svgCaptcha from "svg-captcha";
import { appState } from "./app-state.js";

/** How long a captcha stays valid, in seconds. */
const CAPTCHA_TTL_SECONDS = 5 * 60;

const digest = (secret: string, answer: string) =>
	createHmac("sha256", secret).update(`${answer}`.trim().toLowerCase()).digest("hex");

/**
 * Sends a captcha image with a signed, expiring token. The answer itself never leaves the
 * server: the token holds only an HMAC of it, so the client can't read or brute-force it.
 * Check the client's answer with `use.verifyCaptcha()`.
 */
export const useCaptcha = () => async (req: Request, res: Response) => {
	const { env: { SECRET } } = appState();
	if (!SECRET) {
		return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({ error: "Captcha is not configured." });
	}
	const { default: jwt } = await import("jsonwebtoken");
	const captcha = svgCaptcha.create({ ignoreChars: "0o1il", noise: 3 });
	const token = jwt.sign({ cap: digest(SECRET, captcha.text) }, SECRET, { expiresIn: CAPTCHA_TTL_SECONDS, algorithm: "HS256" });
	res.status(StatusCodes.OK).json({ data: encodeURIComponent(captcha.data), token });
};

/**
 * Middleware that checks a captcha answer against the token `use.captcha()` issued.
 * By default it reads `captcha` (the answer) and `captchaToken` from the request data.
 */
export const useCaptchaVerifier = ({ answerField = "captcha", tokenField = "captchaToken" } = {}) =>
	async (req: Request, res: Response, next?: NextFunction) => {
		const { env: { SECRET } } = appState();
		const source: Params = (req.context as { data?: Params })?.data ?? (req.context as Params) ?? {};
		const answer = source[answerField];
		const token = source[tokenField];
		const reject = () => res.status(StatusCodes.BAD_REQUEST).json({ error: "Invalid captcha." });
		if (!SECRET || typeof answer !== "string" || typeof token !== "string") {
			return reject();
		}
		const { default: jwt } = await import("jsonwebtoken");
		let claims: Params;
		try {
			claims = jwt.verify(token, SECRET, { algorithms: ["HS256"] }) as Params;
		} catch {
			return reject();
		}
		const expected = Buffer.from(`${claims?.cap ?? ""}`);
		const actual = Buffer.from(digest(SECRET, answer));
		if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
			return reject();
		}
		next?.();
	};
