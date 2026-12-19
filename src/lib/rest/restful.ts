import { StatusCodes } from "http-status-codes";
import { guardRead } from "../utils/valibot/read-guard.js";
import { guardWriteFilter } from "../utils/valibot/write-guard.js";
import type {  Response, Request , PreCreate, GetModel, PutContext, DeleteContext, GetContext, PostContext } from "../types.js";

import { log } from "$lib/tools/logger.js";

/**
 * Answers a failed model call with `{ error }` and its HTTP status. Models set `status` when
 * they know it (400 bad filter, 404 no match, 409 duplicate); anything else is a server error.
 */
const sendModelError = (res: Response, { error, status }: { error?: string; status?: number }) => {
	const code = status ?? StatusCodes.INTERNAL_SERVER_ERROR;
	if (code >= 500) {
		log.error(error);
	}
	return res.status(code).json({ error: error || "The operation failed." });
};

const handleGet = (getModel: GetModel) => async (req: Request, res: Response) => {
	const model = getModel(req);
	const { error: invalid, options } = guardRead(model, req.context as GetContext);
	if (invalid) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: invalid });
	}
	const { error, status, ...rest } = await model.find(options!);
	if (error) {
		return sendModelError(res, { error, status });
	}
	res.status(StatusCodes.OK).json({ ...rest });
};
const handleCreate = (getModel: GetModel, preCreate?: PreCreate) => async (
	req: Request,
	res: Response,
) => {
	const { data: _data, params, ...rest } = req.context as PostContext;
	const model = getModel(req);
	let injection = {};

	if (preCreate) {
		if (typeof preCreate !== "function") {
			throw Error("Params Injector must be a funcion that returns an object");
		}
		injection = preCreate(req);
	}

	const { error, status, data } = await model.create({ ...rest, data: { ..._data, ...injection } });

	if (data) {
		model.publishCreate(req.aware(), data);
		res.status(StatusCodes.CREATED).json({ data: data });
	} else {
		sendModelError(res, { error, status });
	}

};
// type BaseDeleteOptions = {
// 	params?: {
// 		id?: unknown;
// 	},
// 	query?: Params;
// }
// type BaseSqlUpdateOptions = BaseDeleteOptions & {
// 	data: Params;
// }

// type BaseMongoDBUpdateOptions = BaseDeleteOptions & {
// 	[key in MongoUpdateType]?: Params;
// }
// type UpdateOptions = BaseSqlUpdateOptions | BaseMongoDBUpdateOptions;

const handleUpdate = (getModel: GetModel) => async (
	req: Request,
	res: Response,
) => {
	const { query: qry = {}, params = {}, data:input } = req.context as PutContext;
	const model = getModel(req);
	const query = { ...qry, ...params }
	const invalid = guardWriteFilter(query);
	if (invalid) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: invalid });
	}
	const { error, status, data } = await model.update({ query, data:input });
	if (error) {
		return sendModelError(res, { error, status });
	}

	if (!data) {
		// Always answer: no matching record used to leave the request hanging.
		return res.status(StatusCodes.NOT_FOUND).json({ error: "No matching record was found." });
	}
	model.publishUpdate(req.aware(), data);
	res.status(StatusCodes.OK).json({ data });
};
const handleDelete = (getModel: GetModel) => async (req: Request, res: Response) => {
	const { query: qry = {}, params = {} } = req.context as DeleteContext;
	const model = getModel(req);
	const query = { ...qry, ...params }
	const invalid = guardWriteFilter(query);
	if (invalid) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: invalid });
	}
	const { data, error: findError, status: findStatus } = await model.find({ query });
	if (findError) {
		return sendModelError(res, { error: findError, status: findStatus });
	}
	if (!data) {
		// Always answer: no matching record used to leave the request hanging.
		return res.status(StatusCodes.NOT_FOUND).json({ error: "No matching record was found." });
	}
	const { error, status } = await model.destroy({ query });
	if (error) {
		return sendModelError(res, { error, status });
	}
	model.publishDestroy(req.aware(), data);
	res.status(StatusCodes.OK).json({ data });
};

export { handleGet, handleCreate, handleUpdate, handleDelete };
