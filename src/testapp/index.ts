/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, vi } from 'vitest';
import { appState } from "$lib/tools/app-state.js";
import type { Params, Response } from "$lib/types.js";
import { ObjectId } from 'mongodb';
import type { Job } from 'bullmq';

export const SECRET = 'top-secret';

export const base = __dirname;

export const mockModules = () => {
    vi.clearAllMocks();
    // vi.restoreAllMocks();
    appState({
        env: {
            SECRET,
            // Only SECRET and IO.emit are used by the code under test.
            IO: {
                emit() {
                    return true;
                }
            } as never,
        } as never,
        // Only broadcast is used by the code under test.
        useBus: (() => ({ broadcast: () => { } })) as never
    });

    vi.mock('mongodb', () => {
        const MongoClient = vi.fn();
        MongoClient.prototype.connect = vi.fn()
        MongoClient.prototype.db = vi.fn().mockImplementation(() => {
            return {
                collection() {
                    return {
                        aggregate() {
                            const _id = `${new ObjectId().toString()}`;
                            const data = { name: 'Samson', email: 'stve@gmail.com', _id };
                            return {
                                toArray: vi.fn(async () => {
                                    return [{ data: [data], recordCount: 1 }];
                                })
                            }
                        },
                        insertOne: vi.fn().mockImplementation(() => {
                            return { insertedCount: 1, ops: [{ _id: 1 }] }
                        }),
                        insertMany: vi.fn().mockImplementation(() => {
                            return { insertedCount: 1, ops: [{ _id: 1 }] }
                        })
                    }
                }
            };
        })
        class OI {
            constructor() { }
            toString() {
                return '67a2b1f94d1c3bd7610536a9';
            }
        }
        return { MongoClient, ObjectId: OI }
    });

    vi.mock('knex', () => {
        // Like real knex: the instance is a function called as db(table), with no `.db`.
        const knex = vi.fn().mockImplementation(() => {
            return vi.fn().mockImplementation(() => ({ insert: vi.fn() }));
        });
        return { default: knex };
    });
    /*
    vi.mock("redis", () => {
        const createClient = vi.fn().mockImplementation(() => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let messages: Params<(e: string, d: any) => void> = {};
            const ls = {
            } as any;

            const client = {
                async connect() {

                    if ('ready' in ls) {
                        ls['ready'](this);
                    }
                    // if (withError) {
                    //     throw Error("connection error");
                    //     // if ('error' in ls) {
                    //     //     ls['error']('test error');
                    //     // }
                    // } else {
                    //     if ('ready' in ls) {
                    //         ls['ready'](this);
                    //     }
                    // }
                },

                quit() {

                },
                duplicate() {
                    return this;
                },
                flushAll() { },
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                on(event: string, fn: (chan: string, data?: any) => void) {
                    if (event === 'message') {
                        messages[event] = fn;
                    } else {
                        ls[event] = fn;
                    }

                    return this;
                },
                psubscribe() { },
                subscribe() {
                    // return this.unsubscribe.bind(eventName);
                },
                unsubscribe() {
                    messages = {};
                },
                publish(event: string, data: Params) {
                    Object.values(messages).forEach((next: (ch: string, d: any) => void) => {
                        next(event, data);
                    })
                }
            }
            return client;

        });
        return { createClient };
    })*/
    vi.mock("redis", () => {
        // Behaves like node-redis v4 where it matters: a client (including a duplicate()) must
        // connect() before any command, and clients made from one another share pub/sub.
        const createClient = vi.fn().mockImplementation(() => {
            const handlers = {} as Record<string, ((m: string, c: string) => void)[]>;
            const makeClient = (): any => {
                let isOpen = false;
                const ensureOpen = () => {
                    if (!isOpen) throw new Error("The client is closed");
                };
                const client = {
                    get isOpen() { return isOpen; },
                    async connect() { isOpen = true; return client; },
                    async quit() { isOpen = false; },
                    async disconnect() { isOpen = false; },
                    duplicate() { return makeClient(); },
                    async flushAll() { ensureOpen(); },
                    on: vi.fn(() => client),
                    async psubscribe() { ensureOpen(); },
                    async pUnsubscribe() { ensureOpen(); },
                    async subscribe(evt: string, h: (d: string, c: string) => void) {
                        ensureOpen();
                        (handlers[evt] ??= []).push(h);
                    },
                    async unsubscribe(evt: string, h?: (d: string, c: string) => void) {
                        ensureOpen();
                        handlers[evt] = h ? (handlers[evt] ?? []).filter((x) => x !== h) : [];
                    },
                    async publish(evt: string, data: string) {
                        ensureOpen();
                        for (const h of [...(handlers[evt] ?? [])]) {
                            h(data, evt);
                        }
                        return (handlers[evt] ?? []).length;
                    }
                };
                return client;
            };
            return makeClient();
        });
        return { createClient };
    })

    vi.mock('jsonwebtoken', () => ({
        default: {

            sign: vi.fn(async () => {
                return 'signed';
            }),

            verify: vi.fn(async () => {
                const { env: { SECRET: old } } = appState();
                if (old !== SECRET) {
                    return null;
                }
                return 'verified';
            })
        }
    }));

    vi.mock('bullmq', () => {
        const bull = () => {
            const jobs: Job[] = [];
            const Queue = vi.fn();
            const QueueEvents = vi.fn();
            class Worker {
                constructor(queue: string, processor: (job: Job<unknown>, token?: unknown, signal?: AbortSignal) => Promise<(void | unknown)>) {
                    if (jobs.length) {
                        const [jb] = jobs;
                        processor(jb);
                    }
                }
                on(_evnt: string, _fn: (par: Params) => void) {

                }
            }
            Queue.prototype.add = async function (name: string, job: Job,) {
                job.name = name;
                this.job = job;
                jobs.push(job);
                return ({
                    ...job

                });
            };

            QueueEvents.prototype.on = vi.fn();

            return { Queue, Worker, QueueEvents };
        }
        return bull();

    })
    vi.mock('@socket.io/redis-emitter', () => {
        const Emitter = vi.fn();
        Emitter.prototype.emit = vi.fn()
        return { default: Emitter };
    })

}

export const clearMocks = () => {
    vi.clearAllMocks();
}


export const mockResponse = (key: string, shouldBe: string) => {

    const res = {
        json: (e: Params) => {
            expect(e[key]).toBe(shouldBe);
        },
        status: (_s: number) => {
            return res;
        }
    } as Response;

    return res;
}

export const data = { name: 'Samson', email: 'stve@gmail.com', id: 12345 };


/** A stand-in for a knex instance: `Db(table)` and `new Db()` both return a chainable builder. */
type FakeDb = {
    (...args: string[]): Params;
    new(...args: string[]): Params;
    prototype: Params;
};
function DbBuilder(this: unknown, ...args: string[]): unknown {
    if (!(this instanceof DbBuilder)) {
        return new (DbBuilder as unknown as FakeDb)(...args);
    }
}
export const Db = DbBuilder as unknown as FakeDb;
Db.prototype.count = function () {
    return this;
}
Db.prototype.offset = function () {
    return this;
}
Db.prototype.limit = function () {
    return this;
}
Db.prototype.orderBy = function () {
    return this;
}
Db.prototype.select = async function () {
    return [data];
}
Db.prototype.insert = async function () {
    return [data.id];
}
Db.prototype.update = async function () {
    return this;
}
Db.prototype.del = async function () {
    return { id: data.id };
}
Db.prototype.withSchema = function () {
    return this;
}
Db.prototype.from = function () {
    return this;
}
Db.prototype.first = async function () {
    return { recordCount: 1 };
}
Db.prototype.as = function () {
    return this;
}
Db.prototype.where = function () {
    return this;
}
Db.prototype.whereIn = function () {
    return this;
}
Db.prototype.whereNotIn = function () {
    return this;
}
Db.prototype.orWhere = function () {
    return this;
}

export const mongoData = { name: 'Samson', email: 'stve@gmail.com', id: '67a2b1f94d1c3bd7610536a9' };
export class Mango {
    private withError: boolean = false;
    constructor(withError: boolean = false) {
        this.withError = withError;
    }
    collection() {
        const { withError } = this;
        return {
            aggregate() {


                const data = { name: 'Samson', email: 'stve@gmail.com', _id: '67a2b1f94d1c3bd7610536a9' };
                return {
                    toArray: async () => {
                        return [{ data: [data], recordCount: 1 }];
                    }
                }
            },
            insertOne() {
                return withError ? { acknowledged: false } : { acknowledged: true, insertedId: '67a2b1f94d1c3bd7610536a9' }
            },
            insertMany() {
                return withError ? { acknowledged: 0 } : { acknowledged: true, insertedIds: { 0: '67a2b1f94d1c3bd7610536a9' } }
            },
            find() {
                return { toArray: async () => (withError ? [] : [{ _id: '67a2b1f94d1c3bd7610536a9' }]) };
            },
            updateOne() {
                return withError ? { modifiedCount: 0 } : { modifiedCount: 1 }
            },
            updateMany() {
                return withError ? { modifiedCount: 0 } : { modifiedCount: 1 }
            },
            deleteOne() {
                return withError ? { deletedCount: 0 } : { deletedCount: 1 }
            },
            deleteMany() {
                return withError ? { deletedCount: 0 } : { deletedCount: 1 }
            }
        }
    }
}

/**
 * Types a test fixture that is deliberately partial or shaped the old way (string schemas,
 * string offsets), so tests can pass it where the full type is expected.
 */
export const fixture = <T>(value: unknown): T => value as T;
