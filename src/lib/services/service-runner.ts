import { Queue, Worker, type Job as BullJob } from 'bullmq';
import type { RedisClientType } from 'redis';
import type { AppModel, Params, RequestAware, Service, Source } from '$lib/types.js';
import { ownConnection } from '$lib/tools/bull-queue.js';
import { onShutdown } from '$lib/tools/shutdown.js';
import { errorMessage } from '$lib/utils/handle-error.js';
import { log } from '$lib/tools/logger.js';
import { isActive } from './service-model.js';
import { findService, setNotifier, transition } from './services.js';

type Command = { id: string };

/** Kept short: what matters about a failure is in the log. */
const KEEP = { removeOnComplete: true, removeOnFail: { count: 1000 } };

/** Two apps may share a Redis: neither may run the other's services. */
const queueNames = (appName: string) => {
	const app = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
	return { control: `appbee-services-${app}-control`, runs: `appbee-services-${app}-runs` };
};

const openQueue = (name: string, client: RedisClientType) => {
	const queue = new Queue(name, ownConnection(client));
	queue.on('error', (e: Error) => log.error(`services: queue ${name}:`, e.message));
	onShutdown(`queue ${name}`, () => queue.close());
	return queue;
};

/** On the server and the worker: lets a changed service reach the workers. */
export const connectServices = (client: RedisClientType, appName: string) => {
	const control = openQueue(queueNames(appName).control, client);
	setNotifier(async (id) => {
		await control.add('sync', { id } satisfies Command, {
			...KEEP,
			attempts: 5,
			backoff: { type: 'exponential', delay: 1000 }
		});
	});
};

export type ServiceRunnerOptions = {
	client: RedisClientType;
	appName: string;
	concurrency: number;
	multiTenant: boolean;
	model: () => AppModel;
	jobs: Jobs;
	useSource: (source: string) => Source;
	useTenant: (tenant: string) => Promise<Source | undefined>;
};

/**
 * In the worker: keeps BullMQ's job schedulers matching the Services table, and runs the jobs.
 * The schedule is in Redis, so each run happens once however many workers there are.
 */
export const runServices = async ({
	client,
	appName,
	concurrency,
	multiTenant,
	model,
	jobs,
	useSource,
	useTenant
}: ServiceRunnerOptions) => {
	const names = queueNames(appName);
	const runs = openQueue(names.runs, client);

	const jobOf = (name: string) => {
		const job = Object.hasOwn(jobs, name) ? (jobs as Params)[name] : undefined;
		return typeof job === 'function' ? job : undefined;
	};
	/** The process's own time zone unless the service names one, as useCronMaster does. */
	const zoneOf = ({ timeZone }: Service) =>
		timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;

	/** Puts the service on the schedule. An unchanged schedule is kept, with its next run. */
	const schedule = async (service: Service) => {
		if (!jobOf(service.jobName)) throw new Error(`There is no job named '${service.jobName}'.`);
		const [pattern, tz] = [service.cronExpression, zoneOf(service)];
		const id = `${service.id}`;
		const existing = await runs.getJobScheduler(id);
		if (existing?.pattern === pattern && existing.tz === tz) return;
		await runs.upsertJobScheduler(
			id,
			{ pattern, tz },
			{ name: 'run', data: { id } satisfies Command, opts: KEEP }
		);
	};

	/**
	 * Makes the schedule match the service as it is in the database now, whatever the message that
	 * asked said, so messages may be repeated or arrive late. When the service changes meanwhile,
	 * it looks again.
	 */
	const sync = async (id: string) => {
		for (;;) {
			const service = await findService(id);
			if (service && isActive(service)) {
				try {
					await schedule(service);
				} catch (e) {
					// A job or cron that can't be used is for the person to fix; a lost Redis isn't.
					if (!client.isReady) throw e;
					const reason = errorMessage(e) ?? 'Unknown error';
					if (await transition(id, [service.status], 'stopped', reason)) {
						await runs.removeJobScheduler(id);
						log.error(`Service ${service.name} (${id}) was stopped:`, reason);
						return;
					}
					continue;
				}
				if (service.status === 'starting' && !(await transition(id, ['starting'], 'running'))) {
					continue;
				}
			} else {
				await runs.removeJobScheduler(id);
				if (service?.status === 'stopping') await transition(id, ['stopping'], 'stopped');
			}
			const now = await findService(id);
			const settled =
				isActive(now) === isActive(service) &&
				now?.cronExpression === service?.cronExpression &&
				now?.timeZone === service?.timeZone &&
				now?.jobName === service?.jobName &&
				now?.status !== 'starting' &&
				now?.status !== 'stopping';
			if (settled || !now) return;
		}
	};

	/** What a job gets as its second argument, to give to a model. */
	const awareOf = async ({ tenant }: Service): Promise<RequestAware<{ tenant?: string }>> => {
		if (!multiTenant) return { source: useSource('core'), context: {} };
		const source = await useTenant(tenant);
		if (!source) throw new Error(`Unknown tenant '${tenant}'.`);
		return { source, context: { tenant } };
	};

	const run = async ({ id }: Command) => {
		const service = await findService(id);
		if (!service || !isActive(service)) {
			// Stopped, disabled or deleted since this run was queued.
			return sync(id);
		}
		try {
			const job = jobOf(service.jobName);
			if (!job) throw new Error(`There is no job named '${service.jobName}'.`);
			await job(service.params, await awareOf(service));
		} catch (e) {
			log.error(`Service ${service.name} (${id}) failed:`, e);
			throw e;
		}
	};

	const { data = [], error } = await model().find({ query: {}, limit: 0, beeSkipCount: true });
	if (error) throw new Error(`services: the Services table could not be read: ${error}`);
	const services = data as Service[];
	const known = new Set(services.filter(isActive).map(({ id }) => `${id}`));
	for (const { key } of await runs.getJobSchedulers(0, -1)) {
		if (!known.has(key)) await sync(key);
	}
	for (const { id, status } of services) {
		if (known.has(`${id}`) || status === 'stopping') await sync(`${id}`);
	}

	const listen = (name: string, work: (command: Command) => Promise<void>, limit: number) => {
		const worker = new Worker(name, (job: BullJob<Command>) => work(job.data), {
			...ownConnection(client),
			concurrency: limit
		});
		worker.on('error', (e: Error) => log.error(`services: worker ${name}:`, e.message));
		onShutdown(`worker ${name}`, () => worker.close());
	};
	listen(names.control, ({ id }) => sync(id), 1);
	listen(names.runs, run, concurrency);
};
