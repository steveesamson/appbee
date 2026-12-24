import {
	type GetContext,
	type NextFunction,
	type Params,
	type Request,
	type Response
} from '$lib/types.js';
import { v } from '$lib/common/valibot.js';
import { hasConditions } from '$lib/utils/model-types/common.js';

// export type Base<T extends Params = Params> = v.ObjectSchema<
//     { [K in keyof T]: v.BaseSchema<T[K], T[K], v.BaseIssue<T[K]>> },
//     undefined
// >;
export type ModelSchema = v.ObjectSchema<
	v.ObjectEntries,
	v.ErrorMessage<v.ObjectIssue> | undefined
>;

export type BeeBase = v.ObjectSchema<
	{ id: v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>> },
	undefined
>;

type Optional<TSchema extends v.GenericSchema> = v.OptionalSchema<TSchema, undefined>;
type ClientTime = Optional<v.StringSchema<undefined>>;
type PageNumber = Optional<
	v.SchemaWithPipe<
		readonly [
			v.NumberSchema<undefined>,
			v.IntegerAction<number, undefined>,
			v.ToMinValueAction<number, 0>
		]
	>
>;
type ConditionEntries<T extends BeeBase> = {
	params: Optional<v.AnySchema>;
	query: v.SchemaWithPartial<T, undefined>;
};
type Conditioned<TEntries extends v.ObjectEntries> = v.SchemaWithPipe<
	readonly [
		v.ObjectSchema<TEntries, undefined>,
		v.CheckAction<v.InferOutput<v.ObjectSchema<TEntries, undefined>>, string>
	]
>;

/**
 * The schemas `useSchema` derives from a model schema. The return type is written out because
 * valibot's inferred types use names it does not export: without it TypeScript cannot write
 * a declaration for this file, and the package shipped `useSchema` without types.
 */
export type ModelSchemas<T extends BeeBase> = {
	readSchema: v.ObjectSchema<
		{
			includes: Optional<
				v.UnionSchema<[v.StringSchema<undefined>, v.LiteralSchema<1, undefined>], undefined>
			>;
			offset: PageNumber;
			limit: PageNumber;
			orderBy: Optional<v.PicklistSchema<v.PicklistOptions, undefined>>;
			orderDirection: Optional<
				v.UnionSchema<
					[v.LiteralSchema<'asc', undefined>, v.LiteralSchema<'desc', undefined>],
					undefined
				>
			>;
			search: Optional<v.StringSchema<undefined>>;
			query: v.SchemaWithPartial<T, undefined>;
			params: v.AnySchema;
		},
		undefined
	>;
	createSchema: v.ObjectSchema<
		{
			__client_time: ClientTime;
			data: v.SchemaWithPartial<T, ['id']>;
			params: Optional<v.AnySchema>;
		},
		undefined
	>;
	updateSchema: Conditioned<
		ConditionEntries<T> & { __client_time: ClientTime; data: v.SchemaWithPartial<T, undefined> }
	>;
	deleteSchema: Conditioned<ConditionEntries<T>>;
	sanitizeRead: (req: Request, res: Response, next: NextFunction) => void;
	/**
	 * Runs route parameters through the model's field schemas before update and delete validate
	 * them, as `sanitizeRead` does for reads: a MongoDB `/notes/:id` then filters on an ObjectId.
	 */
	sanitizeParams: (req: Request, res: Response, next?: NextFunction) => void;
};

/**
 * Replaces each value whose key the model declares with what that field's schema makes of it
 * (a hex string becomes an ObjectId, "30" a number when the schema converts it). Undeclared keys
 * and values the schema rejects are kept, for the guards after it to accept or refuse.
 */
const parseDeclared = (entries: v.ObjectEntries, values?: Params) => {
	if (!values || typeof values !== 'object') {
		return;
	}
	for (const [key, schema] of Object.entries(entries)) {
		if (values[key] !== undefined) {
			const { output, success } = v.safeParse(schema, values[key]);
			if (success) {
				values[key] = output;
			}
		}
	}
};

export const useSchema = <T extends BeeBase>(baseSchema: T): ModelSchemas<T> => {
	const withOmittedId = v.partial(baseSchema, ['id']);
	const createSchema = v.object({
		__client_time: v.optional(v.string()),
		data: withOmittedId,
		params: v.optional(v.any())
	});
	const conditionSchema = v.object({
		params: v.optional(v.any()),
		query: v.partial(baseSchema)
	});
	const readSchema = v.object({
		includes: v.optional(v.union([v.string(), v.literal(1)])),
		offset: v.optional(v.pipe(v.number(), v.integer(), v.toMinValue(0))),
		limit: v.optional(v.pipe(v.number(), v.integer(), v.toMinValue(0))),
		orderBy: v.optional(v.keyof(baseSchema)),
		orderDirection: v.optional(v.union([v.literal('asc'), v.literal('desc')])),
		search: v.optional(v.string()),
		query: v.partial(baseSchema),
		params: v.any()
	});
	const sanitizeRead = (req: Request, res: Response, next: NextFunction) => {
		const { query, params, ...rest } = req.context as GetContext;
		parseDeclared(baseSchema.entries, query);
		parseDeclared(baseSchema.entries, params);
		req.context = { query, params, ...rest };
		next();
	};
	const sanitizeParams = (req: Request, _res: Response, next?: NextFunction) => {
		parseDeclared(baseSchema.entries, (req.context as { params?: Params } | undefined)?.params);
		next?.();
	};

	const updateSchema = v.pipe(
		v.object({
			__client_time: v.optional(v.string()),
			data: v.partial(baseSchema),
			...conditionSchema.entries
		}),
		v.check(
			(input) => hasConditions(input.params) || hasConditions(input.query),
			'Either params or query is required'
		)
	);
	const deleteSchema = v.pipe(
		conditionSchema,
		v.check(
			(input) => hasConditions(input.params) || hasConditions(input.query),
			'Either params or query is required'
		)
	);

	return { readSchema, createSchema, updateSchema, deleteSchema, sanitizeRead, sanitizeParams };
};

export type Infer<T extends ModelSchema> = v.InferOutput<T>;
