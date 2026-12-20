import type { Params, EventBusType, EventHandler, EventBusOptions } from '#lib/types.js';
import { appState } from '#lib/tools/app-state.js';
import { BusMessenger } from './bus-messenger.js';

import { log } from '#lib/tools/logger.js';

/** One registration. Its object identity is what unsubscribing removes. */
type Registration = { fn: EventHandler };

class DevBus implements EventBusType {
	static instance: DevBus;
	// Registrations per event, in the order they were added. Each one is its own object, so
	// two listeners can never overwrite each other (IDs taken from Date.now() used to collide
	// within the same millisecond) and the same function may be registered twice.
	private listeners = new Map<string, Registration[]>();
	name = 'DevBus';
	constructor() {
		if (!DevBus.instance) {
			DevBus.instance = this;
		}
		return DevBus.instance;
	}

	private add(eventName: string, registration: Registration) {
		const registrations = this.listeners.get(eventName) ?? [];
		registrations.push(registration);
		this.listeners.set(eventName, registrations);
	}

	private remove(eventName: string, registration: Registration) {
		const registrations = this.listeners.get(eventName);
		if (!registrations) return;
		const index = registrations.indexOf(registration);
		if (index !== -1) registrations.splice(index, 1);
		if (!registrations.length) this.listeners.delete(eventName);
	}

	once(eventName: string, fn: EventHandler) {
		const registration: Registration = {
			fn: (data: Params) => {
				// Remove first, so it can't fire twice even if fn emits the same event or throws.
				this.remove(eventName, registration);
				fn(data);
			}
		};
		this.add(eventName, registration);
	}
	on(eventName: string, fn: EventHandler) {
		const registration: Registration = { fn };
		this.add(eventName, registration);
		return () => this.remove(eventName, registration);
	}

	emit(eventName: string, data: Params) {
		// Iterate over a copy: listeners may subscribe or unsubscribe while being called.
		// An event with no listeners is simply a no-op.
		for (const { fn } of [...(this.listeners.get(eventName) ?? [])]) {
			try {
				fn(data);
			} catch (e) {
				// One failing listener must not stop the others.
				log.error(`DevBus: listener for '${eventName}' failed:`, e);
			}
		}
	}

	broadcast(load: Params, room?: string) {
		const {
			env: { IO }
		} = appState();
		if (room) {
			IO?.to(room).emit('comets', load);
		} else {
			IO?.emit('comets', load);
		}
		// const { verb, room, data } = load;
		// this.emit(`${verb}::${room}`, data);
	}
}

class ProdBus implements EventBusType {
	private bm: BusMessenger;
	private subscriber: import('redis').RedisClientType;
	private publisher: import('redis').RedisClientType;

	name = 'ProdBus';

	/**
	 * @param redisClient a connected client, used to publish.
	 * @param subscriber a separate connected client: a Redis connection in subscribe mode
	 * can't run other commands. Create it with `connectDuplicate`.
	 */
	constructor(
		redisClient: import('redis').RedisClientType,
		subscriber: import('redis').RedisClientType
	) {
		this.bm = new BusMessenger(redisClient);
		this.publisher = redisClient;
		this.subscriber = subscriber;
	}

	private report(action: string, eventName: string) {
		return (e: unknown) => log.error(`ProdBus: ${action} '${eventName}' failed:`, e);
	}

	on(eventName: string, fn: EventHandler) {
		const listener = (message: string) => {
			fn(this.bm.toObject(message));
		};
		this.subscriber.subscribe(eventName, listener).catch(this.report('subscribe', eventName));
		// Remove only this listener; other listeners on the same channel keep working.
		return () => {
			this.subscriber.unsubscribe(eventName, listener).catch(this.report('unsubscribe', eventName));
		};
	}
	once(eventName: string, fn: EventHandler) {
		let fired = false;
		const onceWrapper = (message: string) => {
			if (fired) return;
			fired = true;
			this.subscriber
				.unsubscribe(eventName, onceWrapper)
				.catch(this.report('unsubscribe', eventName));
			fn(this.bm.toObject(message));
		};
		this.subscriber.subscribe(eventName, onceWrapper).catch(this.report('subscribe', eventName));
	}
	emit(eventName: string, args: Params) {
		this.publisher
			.publish(eventName, this.bm.toString(args))
			.catch(this.report('publish', eventName));
	}

	broadcast(load: Params, room?: string) {
		this.bm.emit('comets', load, room);
	}
}

const prodbuses: Params<EventBusType> = {};

const initEventBus = (busOptions?: EventBusOptions) => (): EventBusType => {
	if (busOptions) {
		const { profile, redisClient, subscriber } = busOptions;
		const existingBus = prodbuses[profile];
		if (existingBus) {
			return existingBus;
		}
		const newBus = new ProdBus(redisClient, subscriber);
		prodbuses[profile] = newBus;
		return newBus;
	}
	return new DevBus();
};
export { initEventBus };
