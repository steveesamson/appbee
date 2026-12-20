import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import extend from 'lodash/extend.js';
import fs from 'fs-extra';
import Busboy, { type FileInfo } from 'busboy';
import type { Request, Response, NextFunction, Params, MultiPartFile } from '$lib/types.js';
import { errorMessage } from '../utils/handle-error.js';
import { StatusCodes } from 'http-status-codes';
import type { Readable } from 'node:stream';
import { DEFAULT_BODY_LIMITS, type BodyLimits } from './body-limits.js';

/** A name a client may use for a stored file: a bare file name, no folders. */
const isSafeFileName = (fileName: string): boolean =>
	!!fileName &&
	fileName === path.basename(fileName) &&
	fileName !== '.' &&
	fileName !== '..' &&
	!fileName.includes('\0');

const useFileUploader = (
	req: Request,
	res: Response,
	next: NextFunction,
	limits: BodyLimits = DEFAULT_BODY_LIMITS
) => {
	const data: Params = {};
	const files: MultiPartFile[] = [];
	const writes: Promise<void>[] = [];
	const tempPaths: string[] = [];
	let limitHit = false;
	let failed = false;

	// Temp files that were never moved with renameTo are removed once the response is done.
	const cleanUp = () => {
		for (const tmp of tempPaths) {
			fs.remove(tmp).catch(() => {});
		}
	};
	res.once('close', cleanUp);

	const fail = (status: number, error: string) => {
		if (failed) return;
		failed = true;
		req.unpipe();
		req.resume();
		res.status(status).json({ error });
	};

	let busboy: ReturnType<typeof Busboy>;
	try {
		busboy = Busboy({
			headers: req.headers,
			limits: {
				fileSize: limits.fileSize,
				files: limits.files,
				fields: limits.fields,
				fieldSize: limits.fieldSize
			}
		});
	} catch (e) {
		fail(StatusCodes.BAD_REQUEST, errorMessage(e) ?? 'Invalid multipart request.');
		return;
	}

	busboy.on('file', (fieldname: string, file: Readable, fileInfo: FileInfo) => {
		const { filename = '', encoding, mimeType: mimetype } = fileInfo;
		const ext = path.extname(path.basename(filename));
		// A random name per upload: concurrent users sending the same file name must never
		// overwrite or read each other's files.
		const saveTo = path.join(os.tmpdir(), `appbee-${randomUUID()}${ext}`);
		tempPaths.push(saveTo);

		file.on('limit', () => {
			limitHit = true;
			file.resume();
		});
		writes.push(
			new Promise<void>((resolve, reject) => {
				const out = fs.createWriteStream(saveTo);
				out.on('finish', () => resolve());
				out.on('error', reject);
				file.on('error', reject);
				file.pipe(out);
			})
		);

		const nextFile: MultiPartFile = {
			fieldname,
			filename,
			encoding,
			path: saveTo,
			mimetype,
			ext,
			renameTo: async function (dir: string, fileName: string) {
				if (!isSafeFileName(fileName)) {
					return { error: `Invalid file name - ${fileName}` };
				}
				try {
					await fs.ensureDir(dir);
				} catch (err) {
					return { error: `Error while creating directory - ${dir} -${errorMessage(err)}` };
				}
				const dest = path.join(dir, fileName);
				try {
					// move, unlike rename, also works when the temp folder is on another disk.
					await fs.move(saveTo, dest, { overwrite: true });
					return { data: { text: 'Document uploaded successfully.', src: dest } };
				} catch (e) {
					return {
						error: errorMessage(e),
						data: { text: 'Document uploaded successfully.', src: dest }
					};
				}
			}
		};
		files.push(nextFile);
	});
	busboy.on('field', (fieldname: string, val) => {
		data[fieldname] = val;
	});
	busboy.on('filesLimit', () => {
		limitHit = true;
	});
	busboy.on('fieldsLimit', () => {
		limitHit = true;
	});
	busboy.on('partsLimit', () => {
		limitHit = true;
	});
	busboy.on('error', (e: unknown) => {
		fail(StatusCodes.BAD_REQUEST, errorMessage(e) ?? 'Invalid multipart request.');
	});
	busboy.on('close', () => {
		// Hand over only once every file is fully on disk.
		Promise.all(writes).then(
			() => {
				if (failed) return;
				if (limitHit) {
					return fail(StatusCodes.REQUEST_TOO_LONG, 'Upload exceeds the allowed size or count.');
				}
				req.body = extend(req.body || {}, { data });
				req.files = files;
				next();
			},
			(e: unknown) => {
				fail(StatusCodes.INTERNAL_SERVER_ERROR, errorMessage(e) ?? 'Upload failed.');
			}
		);
	});

	req.pipe(busboy);
};

export default useFileUploader;
