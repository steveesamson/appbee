import { isAbsolute, relative, resolve } from 'node:path';

/**
 * The folder to serve as static files, or undefined when the app has none.
 *
 * Without a `staticDir` the server used to serve the app's own folder, so anyone could
 * download `config/security.js` (with the JWT secret), models and every other source file.
 * The public folder must now be named, and must be a folder strictly inside the app.
 */
export const resolvePublicDir = (base: string, staticDir?: string): string | undefined => {
	if (staticDir === undefined || staticDir.trim() === '') {
		return undefined;
	}
	const root = resolve(base);
	const dir = resolve(root, staticDir);
	const rel = relative(root, dir);
	if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
		throw new Error(
			`view.staticDir '${staticDir}' must be a folder inside the app (for example 'public'); ` +
				'serving the app folder itself, or anything outside it, would expose its source and secrets.'
		);
	}
	return dir;
};
