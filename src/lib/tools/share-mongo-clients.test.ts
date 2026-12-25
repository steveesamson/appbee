import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openSource, shareMongoClients } from './data-source.js';
import { setLogLevel } from './logger.js';

type FakeClient = {
	url: string;
	connect: ReturnType<typeof vi.fn>;
	close: ReturnType<typeof vi.fn>;
	emit: (event: string) => void;
};
const { clients, failing } = vi.hoisted(() => ({
	clients: [] as FakeClient[],
	failing: { now: false }
}));

vi.mock('mongodb', () => ({
	MongoClient: class {
		handlers: Record<string, () => void> = {};
		connect = vi.fn(async () => {
			if (failing.now) throw new Error('no server');
		});
		close = vi.fn(async () => {});
		constructor(public url: string) {
			clients.push(this);
		}
		on(event: string, fn: () => void) {
			this.handlers[event] = fn;
		}
		emit(event: string) {
			this.handlers[event]();
		}
		db(name: string) {
			return { name, client: this };
		}
	}
}));

const at = (database: string, user = 'shop') => ({
	type: 'mongodb' as const,
	host: 'db',
	port: 27017,
	user,
	password: 'p',
	database
});

describe('shareMongoClients', () => {
	beforeEach(() => {
		setLogLevel('silent');
		clients.length = 0;
		failing.now = false;
	});

	it('gives sources with the same server and login one client, opened once', async () => {
		const connect = shareMongoClients();
		const [acme, globex] = await Promise.all([
			openSource(at('acme'), connect),
			openSource(at('globex'), connect)
		]);
		expect(clients).toHaveLength(1);
		expect(clients[0].connect).toHaveBeenCalledTimes(1);
		expect([acme.source.db.name, globex.source.db.name]).toEqual(['acme', 'globex']);
	});

	it('keeps another login, and sources opened without it, apart', async () => {
		const connect = shareMongoClients();
		await openSource(at('acme'), connect);
		await openSource(at('globex', 'other'), connect);
		await openSource(at('core'));
		expect(clients).toHaveLength(3);
	});

	it('closes the client with its last source only, whichever closes twice', async () => {
		const connect = shareMongoClients();
		const acme = await openSource(at('acme'), connect);
		const globex = await openSource(at('globex'), connect);
		await acme.close();
		await acme.close();
		expect(clients[0].close).not.toHaveBeenCalled();
		await globex.close();
		expect(clients[0].close).toHaveBeenCalledTimes(1);
		await openSource(at('acme'), connect);
		expect(clients).toHaveLength(2);
	});

	it("counts another source's work as use of the client", async () => {
		const connect = shareMongoClients();
		const acme = await openSource(at('acme'), connect);
		await openSource(at('globex'), connect);
		clients[0].emit('connectionCheckedOut');
		expect(acme.busy()).toBe(true);
		clients[0].emit('connectionCheckedIn');
		expect(acme.busy()).toBe(false);
		expect(acme.lastUsed()).toBeGreaterThan(0);
	});

	it('closes a client that fails to connect, and tries again for the next source', async () => {
		const connect = shareMongoClients();
		failing.now = true;
		const failed = await Promise.allSettled([
			openSource(at('acme'), connect),
			openSource(at('globex'), connect)
		]);
		expect(failed.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
		expect(clients).toHaveLength(1);
		expect(clients[0].close).toHaveBeenCalledTimes(1);
		failing.now = false;
		await openSource(at('acme'), connect);
		expect(clients).toHaveLength(2);
	});
});
