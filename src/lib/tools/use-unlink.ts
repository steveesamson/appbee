import fs from 'fs-extra';
import path from 'path';
import type { Request, Response } from '$lib/types.js';
import { appState } from './app-state.js';
import { errorMessage } from '../utils/handle-error.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '$lib/tools/logger.js';

/** True when `target` resolves to a location strictly inside `root`. */
export const isInside = (root: string, target: string): boolean => {
	const relative = path.relative(path.resolve(root), path.resolve(target));
	return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
};

type Holder = { files?: unknown; data?: unknown; query?: unknown };
const isRecord = (value: unknown): value is Holder =>
	!!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The first `files` the request carries: at the top of the body, in its `data` (as appbee clients
 * send records), or in the query string (`DELETE` has no body). The raw body and query come last,
 * for routes whose schema validation already dropped the field from the context.
 */
const findFiles = (req: Request): unknown => {
	const context = req.context as Holder | undefined;
	const raw = req as unknown as Holder & { body?: unknown };
	const body = isRecord(raw.body) ? raw.body : undefined;
	const places = [context, context?.data, context?.query, body, body?.data, raw.query];
	return places.filter(isRecord).find((place) => place.files !== undefined)?.files;
};

/** `files` as names: a comma-separated string or an array of strings. */
const toNames = (files: unknown): string[] => {
	const parts = Array.isArray(files)
		? files.filter((s): s is string => typeof s === 'string')
		: typeof files === 'string'
			? files.split(',')
			: [];
	return parts.map((s) => s.trim()).filter((s) => !!s);
};

export const useUnlink = () => (req: Request, res: Response) => {
	const {
		env: { UPLOAD_DIR }
	} = appState();
	const fileList = toNames(findFiles(req));

	if (!fileList.length) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: 'There are no files' });
	}

	// Every name must stay inside the upload folder; "../" or an absolute path must not reach
	// anything else on disk. Refuse the whole request rather than deleting part of it.
	const targets = fileList.map((file: string) => path.join(UPLOAD_DIR, file));
	if (!UPLOAD_DIR || targets.some((target: string) => !isInside(UPLOAD_DIR, target))) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: 'Invalid file path' });
	}

	for (const target of targets) {
		try {
			fs.unlinkSync(target);
		} catch (e) {
			log.error(errorMessage(e));
		}
	}
	res.status(StatusCodes.OK).json({ text: 'Files successfully deleted' });
};
