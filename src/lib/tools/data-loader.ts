import {
	type DataLoader,
	type DataLoaderOptions,
	type LoaderJob,
	type Params,
	type ResolveData
} from '#lib/types.js';
import { v } from '#lib/common/valibot.js';
import toDedupeArray from '#lib/utils/string-to-dedupe-array.js';
import dedupeArray from '#lib/utils/dedupe-array.js';
import logDebug from './log-debug.js';

interface IntermediateJob extends LoaderJob {
	jobData?: Params;
	jobMap?: Params<string>;
	selects?: string[];
}

type LoaderResponse = {
	recordCount?: number;
	data?: Params[];
	error?: string;
};

export const compileMap = (mapString = ''): Params<string> => {
	if (mapString) {
		return toDedupeArray(mapString).reduce((acc: Params<string>, next: string) => {
			const [from, to = next] = next.split('=>').map((s: string) => s.trim());
			acc[from] = to;
			return acc;
		}, {});
	}
	return {};
};

export const useDataLoader: DataLoader = <T>() => {
	return async ({
		name,
		input,
		pipeline = [],
		debug = false
	}: DataLoaderOptions<T>): Promise<ResolveData<T>> => {
		const log = logDebug(debug);
		log(`##********** Loading ${name} ********##`);

		const isArray = Array.isArray(input);
		const data: T[] = isArray ? input : [input];

		const jubs: IntermediateJob[] = pipeline.filter(
			({ includes }: IntermediateJob) =>
				!!includes && ((typeof includes === 'string' && includes !== '!') || includes == 1)
		);

		if (!jubs.length) return input;

		const jobs: IntermediateJob[] = jubs.map((next: IntermediateJob) => {
			const { to, includes: incl } = next;
			if (typeof incl === 'string' && !!incl) {
				if (incl === '1') {
					return { ...next, includes: 1 };
				}
				const includes = toDedupeArray(`${incl},${to}`).join(',');
				return { ...next, includes, selects: toDedupeArray(incl) };
			}
			return next;
		});
		log({ data });

		const requests = jobs.map(({ model, from, to, includes }: IntermediateJob) => {
			const targetSchema = model.schema.entries[to];

			const payload = dedupeArray(
				data.map((next: T) => {
					const { output, success, issues } = v.safeParse(
						targetSchema,
						`${(next as Params)[from]}`
					);
					if (!success) {
						throw Error(`DataLoader errror: ${issues[0].message} in loader:${name}`);
					}
					return output;
				})
			);

			log({ [to]: payload });
			return model.find({ query: { [to]: payload }, includes });
		});

		const res = (await Promise.all(requests)) as LoaderResponse[];
		log({ res });

		for (let index = 0; index < res.length; ++index) {
			const { data: jobData } = res[index];
			if (!jobData) continue;
			const job: IntermediateJob = jobs[index];
			job.jobMap = job.map ? compileMap(job.map) : {};
			job.jobData = jobData;
		}

		log({ jobs });

		const loadedData = data.map((next: T) => {
			for (const { from, to, jobData = {}, jobMap = {}, selects = undefined } of jobs) {
				// if (Array.isArray(jobData) && ![1, data.length].includes(jobData.length)) {
				//     throw Error("Data loader pipeline must return a single object, not an array of objects.");
				// }

				const nextDatas = Array.isArray(jobData) ? jobData : [jobData];
				const match = nextDatas.find((nextData) => {
					const keyOnData = `${(next as Params)[from]}`;
					const keyOnJobData = `${(nextData as Params)[to]}`;
					return keyOnData === keyOnJobData;
				});

				if (!match) continue;
				// Work on a copy: several input rows can point at the same loaded record, and
				// renaming fields on the shared record left nothing to rename for the next row.
				const foundMatch: Params = selects
					? selects.reduce((acc: Params, s: string) => {
							acc[s] = match[s];
							return acc;
						}, {})
					: { ...match };

				for (const [frm, too] of Object.entries(jobMap)) {
					foundMatch[too] = foundMatch[frm];
					delete foundMatch[frm];
				}
				const { id: _, ...rest } = foundMatch;

				next = { ...rest, ...next };
			}
			return next;
		});
		return (isArray ? loadedData : loadedData[0]) as ResolveData<T>;
	};
};
