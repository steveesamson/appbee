import fs from 'fs-extra';
import path from 'path';
import type { Request, Response } from '#lib/types.js';
import { appState } from './app-state.js';
import { errorMessage } from '../utils/handle-error.js';
import { StatusCodes } from 'http-status-codes';

import { log } from '#lib/tools/logger.js';

/** True when `target` resolves to a location strictly inside `root`. */
export const isInside = (root: string, target: string): boolean => {
	const relative = path.relative(path.resolve(root), path.resolve(target));
	return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
};

export const useUnlink = () => (req: Request, res: Response) => {
	const {
		env: { UPLOAD_DIR }
	} = appState();
	const { files = undefined } = req.context as { files?: string };
	const fileList: string[] =
		typeof files === 'string'
			? files
					.split(',')
					.map((s: string) => s.trim())
					.filter((s: string) => !!s)
			: [];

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
