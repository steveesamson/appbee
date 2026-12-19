import { scrypt, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";
import type { Token, Encrypt, Params } from "$lib/types.js";
import { appState } from "$lib/tools/app-state.js";

const scryptAsync = promisify(scrypt);

/** Tokens expire after this long unless `security.tokenExpiresIn` says otherwise. */
const DEFAULT_TOKEN_TTL = "1d";
const ALGORITHM = "HS256";

const readSecret = (): string | undefined => {
	const { env: { SECRET } = {} as { SECRET?: string } } = appState();
	if (!SECRET) {
		console.error("security: no secret configured (config/security.ts `secret`); tokens are disabled.");
	}
	return SECRET;
};

const useToken = async (): Promise<Token> => {
	const { default: jwt } = await import("jsonwebtoken");
	return {
		async sign(load: Params): Promise<string | undefined> {
			const SECRET = readSecret();
			if (!SECRET) return undefined;
			try {
				// `security.tokenExpiresIn` may be a number of seconds, a string like "2h", or
				// false for tokens that never expire. A payload with its own `exp` keeps it.
				const { env: { security = {} } } = appState();
				const ttl = security.tokenExpiresIn === undefined ? DEFAULT_TOKEN_TTL : security.tokenExpiresIn;
				const options: Params = { algorithm: ALGORITHM };
				if (ttl !== false && ttl !== null && !(load && "exp" in load)) {
					options.expiresIn = ttl;
				}
				return jwt.sign(load, SECRET, options);
			} catch (e) {
				console.error(e);
				return undefined;
			}
		},
		async verify(token: string): Promise<Params | string | number | undefined> {
			const SECRET = readSecret();
			if (!SECRET) return undefined;
			try {
				// Pin the algorithm so a token can't choose how it is checked.
				return jwt.verify(token, SECRET, { algorithms: [ALGORITHM] });
			} catch {
				return undefined;
			}
		},
	}
},
	useEncrypt = async (): Promise<Encrypt> => {
		return {
			async verify(suppliedPassword: string, storedPassword: string): Promise<boolean> {
				try {
					const [hashedPassword, salt] = storedPassword.split(".");
					if (!hashedPassword || !salt) return false;
					const expected = Buffer.from(hashedPassword, "hex");
					const buf = (await scryptAsync(suppliedPassword, salt, 64)) as Buffer;
					// Constant-time comparison: timing must not reveal how much of the hash matched.
					return expected.length === buf.length && timingSafeEqual(buf, expected);
				} catch {
					return false;
				}
			},
			async hash(plain: string): Promise<string | undefined> {
				try {
					// 16-byte salt. Hashes made with the old 8-byte salt still verify, since the salt
					// is stored with the hash.
					const salt = randomBytes(16).toString("hex");
					const buf = (await scryptAsync(plain, salt, 64)) as Buffer;
					return `${buf.toString("hex")}.${salt}`;
				} catch {
					return undefined;
				}
			},
		}
	};

export { useToken, useEncrypt };
