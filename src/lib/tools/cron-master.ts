import cronRunner, { type ScheduledTask } from 'node-cron';
import { format } from 'date-fns/format';
import type { AddCronReturn, AppModel, BoolType, CronConfig, CronJob, CronMaster, DBAware, Params } from '../types.js';
import { workerState } from './app-state.js';
import { useDataPager } from './data-pager.js';

import { log } from "$lib/tools/logger.js";

const createCronMaster = (): CronMaster => {
    const cronStack: Params<CronJob> = {};
    return {
        get length() {
            return Object.keys(cronStack).length;
        },
        start(cronKey: string): boolean {
            const task = cronStack[cronKey];

            if (task) {
                task.runner.start();
                task.status = 'running';
                log.debug(`Started Job:${task.name}.`);
                return true;
            }
            log.debug(`Job ${cronKey} does not exist.`);
            return false;
        },
        stop(cronKey: string): boolean {
            const task = cronStack[cronKey];
            if (task) {
                task.runner.stop();
                task.status = 'stopped';
                // delete cronStack[cronKey];
                log.debug(`Stopped Job:${task.name}.`);
                return true;
            }
            return false;
        },
        stopAll(): BoolType {
            for (const job of Object.values(cronStack)) {
                job.runner.stop();
                job.status = 'stopped';
            }
            log.debug(`Stopped All Jobs.`);
            return true;
        },
        evict(cronKey: string): boolean {
            const task = cronStack[cronKey];
            if (task) {
                if (task.status === 'running') {

                    task.runner.stop();
                }
                delete cronStack[cronKey];
                log.debug(`Evicted Job:${task.name}.`);
                return true;
            }
            return false;
        },
        add(cron: CronConfig): AddCronReturn {
            const exists = cronStack[cron.key];
            if (exists) {
                exists.runner.stop();
                delete cronStack[cron.key];
            }
            if (!cronRunner.validate(cron.schedule)) {
                log.error('Invalid cron expression: ', cron.name, cron.schedule);
                return undefined;
            }
            const timezone = (cron.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone) as string;
            // node-cron 4 dropped the `scheduled` option and schedule() always starts the task, so
            // disabled jobs used to run anyway. createTask() makes a stopped task; start it only
            // when the job is enabled.
            const runner: ScheduledTask = cronRunner.createTask(cron.schedule, cron.task, { timezone, name: cron.key });
            const job: CronJob = { runner, name: cron.name, key: cron.key, status: 'disabled' };
            if (cron.enabled) {
                runner.start();
                job.status = 'running';
            }

            cronStack[cron.key] = job;
            if (cron.immediate && cron.enabled) {
                cron.task();
            }
            log.debug(`Added Job:${cron.name}.`);

            // Cancel the job
            return () => {
                runner.stop();
                delete cronStack[cron.key];
            };
        },
        has(cronKey: string): boolean {
            return cronKey in cronStack;
        },
        dateToCronExpression(expressionDate: Date): string {
            return format(expressionDate, 'm H d M *');
        },
        init(req: DBAware): void {
            const { useQueue, model } = workerState();
            const jobsQueue = useQueue('cronJobs');

            const servicePager = useDataPager({
                // The cron master keeps its schedule in the app's `Service` model.
                model: (model as unknown as Record<string, (req: DBAware) => AppModel>).Service(req),
                params: { status: ['running', 'starting'] },
                onPage: (services?: Params[], next?: () => void) => {
                    if (services) {
                        for (const svc of services) {
                            const {
                                name,
                                action,
                                timeZone,
                                cronExpression,
                                params,
                                createdBy,
                                id
                            } = svc;

                            jobsQueue.addJob({
                                name,
                                action,
                                timeZone,
                                cronExpression,
                                params,
                                createdBy,
                                id,
                                command: 'start'
                            });
                        }
                    }
                    if (next) {
                        next();
                    }
                },
            });
            servicePager.start();
            log.debug('Cron routine started.');
        }
    }
}
const useCronMaster: CronMaster = createCronMaster();

export { useCronMaster };