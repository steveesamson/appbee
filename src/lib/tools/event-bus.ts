import type { Params, EventBusType, EventHandler, EventBusOptions } from "$lib/types.js";
import { appState } from "$lib/tools/app-state.js";
import { BusMessenger } from "./bus-messenger.js";


class DevBus implements EventBusType {
	static instance: DevBus;
	listeners: Params<Params<EventHandler>> = {};
	shortId: { generate: () => string } = {
		generate() {
			return `fn-${new Date().getTime()}`;
		}
	}
	name = "DevBus";
	constructor() {
		if (!DevBus.instance) {
			DevBus.instance = this;
		}
		return DevBus.instance;
	}

	private addListener(eventName: string, fn: EventHandler, key: string) {
		const registeredListeners = this.listeners[eventName] || {};
		registeredListeners[key] = fn;
		this.listeners[eventName] = registeredListeners;
	}

	private removeListener(eventName: string, fnId: string) {
		const lisMap = this.listeners[eventName];
		delete lisMap[fnId];
	}

	once(eventName: string, fn: EventHandler) {
		const fnId = this.shortId.generate();
		const onceWrapper = (data: Params) => {
			fn(data);
			this.removeListener(eventName, fnId);
		};
		this.addListener(eventName, onceWrapper, fnId);
	}
	on(eventName: string, fn: EventHandler) {
		const fnId = this.shortId.generate();
		this.addListener(eventName, fn, fnId);
		return () => this.removeListener(eventName, fnId);
	}

	emit(eventName: string, data: Params) {
		const fns = Object.values(this.listeners[eventName]);
		fns.forEach((f: EventHandler) => {
			f(data);
		});
	}

	broadcast(load: Params, room?: string) {
		const { env: { IO } } = appState();
		if (room) {
			IO?.to(room).emit("comets", load);
		} else {
			IO?.emit("comets", load);
		}
		// const { verb, room, data } = load;
		// this.emit(`${verb}::${room}`, data);
	}
}

class ProdBus implements EventBusType {

	private bm: BusMessenger;
	private subscriber: import('redis').RedisClientType;
	private publisher: import('redis').RedisClientType;

	name = "ProdBus";

	/**
	 * @param redisClient a connected client, used to publish.
	 * @param subscriber a separate connected client: a Redis connection in subscribe mode
	 * can't run other commands. Create it with `connectDuplicate`.
	 */
	constructor(redisClient: import('redis').RedisClientType, subscriber: import('redis').RedisClientType) {
		this.bm = new BusMessenger(redisClient);
		this.publisher = redisClient;
		this.subscriber = subscriber;
	}

	private report(action: string, eventName: string) {
		return (e: unknown) => console.error(`ProdBus: ${action} '${eventName}' failed:`, e);
	}

	on(eventName: string, fn: EventHandler) {
		const listener = (message: string) => {
			fn(this.bm.toObject(message));
		};
		this.subscriber.subscribe(eventName, listener).catch(this.report("subscribe", eventName));
		// Remove only this listener; other listeners on the same channel keep working.
		return () => {
			this.subscriber.unsubscribe(eventName, listener).catch(this.report("unsubscribe", eventName));
		};
	}
	once(eventName: string, fn: EventHandler) {
		let fired = false;
		const onceWrapper = (message: string) => {
			if (fired) return;
			fired = true;
			this.subscriber.unsubscribe(eventName, onceWrapper).catch(this.report("unsubscribe", eventName));
			fn(this.bm.toObject(message));
		};
		this.subscriber.subscribe(eventName, onceWrapper).catch(this.report("subscribe", eventName));
	}
	emit(eventName: string, args: Params) {
		this.publisher.publish(eventName, this.bm.toString(args)).catch(this.report("publish", eventName));
	}

	broadcast(load: Params, room?: string) {
		this.bm.emit("comets", load, room);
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
