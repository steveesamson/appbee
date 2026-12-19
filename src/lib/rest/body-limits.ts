/** Size limits for request bodies. Every value is configurable through the application config. */
export type BodyLimits = {
	/** Largest JSON, url-encoded or raw body, in bytes. */
	bodyLimit: number;
	/** Largest single uploaded file, in bytes. */
	fileSize: number;
	/** Most files in one multipart request. */
	files: number;
	/** Most non-file fields in one multipart request. */
	fields: number;
	/** Largest non-file field value, in bytes. */
	fieldSize: number;
};

export const DEFAULT_BODY_LIMITS: BodyLimits = {
	bodyLimit: 1024 * 1024,
	fileSize: 10 * 1024 * 1024,
	files: 10,
	fields: 100,
	fieldSize: 1024 * 1024,
};
