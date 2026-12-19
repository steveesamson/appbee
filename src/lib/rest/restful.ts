import { StatusCodes } from "http-status-codes";
import { guardRead } from "../utils/valibot/read-guard.js";
import type {  Response, Request , PreCreate, GetModel, PutContext, DeleteContext, GetContext, PostContext } from "../types.js";

const handleGet = (getModel: GetModel) => async (req: Request, res: Response) => {
	const model = getModel(req);
	const { error: invalid, options } = guardRead(model, req.context as GetContext);
	if (invalid) {
		return res.status(StatusCodes.BAD_REQUEST).json({ error: invalid });
	}
	const { error, ...rest } = await model.find(options!);
	if (error) {
		console.error(error);
		return res.status(StatusCodes.OK).json({ error });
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

	const { error, data } = await model.create({ ...rest, data: { ..._data, ...injection } });

	if (data) {
		model.publishCreate(req.aware(), data);
		res.status(StatusCodes.CREATED).json({ data: data });
	} else {
		res.status(StatusCodes.OK).json({ error });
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
	const { error, data } = await model.update({ query, data:input });
	if (error) {
		return res.status(StatusCodes.OK).json({ error });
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
	const { data, error: findError } = await model.find({ query });
	if (findError) {
		return res.status(StatusCodes.OK).json({ error: findError });
	}
	if (!data) {
		// Always answer: no matching record used to leave the request hanging.
		return res.status(StatusCodes.NOT_FOUND).json({ error: "No matching record was found." });
	}
	const { error } = await model.destroy({ query });
	if (error) {
		return res.status(StatusCodes.OK).json({ error });
	}
	model.publishDestroy(req.aware(), data);
	res.status(StatusCodes.OK).json({ data });
};

export { handleGet, handleCreate, handleUpdate, handleDelete };
