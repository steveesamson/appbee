import type { Params } from '$lib/types.js';
import { Emitter } from '@socket.io/redis-emitter';
import type { RedisClientType } from 'redis';

import { log } from '$lib/tools/logger.js';

class BusMessenger {
	private emitter: Emitter;
	constructor(redisClient: RedisClientType) {
		this.emitter = new Emitter(redisClient);
		log.debug('Emitter created >> BusMessenger');
	}

	toObject(str: string) {
		return JSON.parse(str);
	}
	toString(obj: Params) {
		return JSON.stringify(obj);
	}
	emit(eventName: string, args: Params, room?: string) {
		if (room) {
			this.emitter.to(room).emit(eventName, args);
		} else {
			this.emitter.emit(eventName, args);
		}
	}
}
export { BusMessenger };
