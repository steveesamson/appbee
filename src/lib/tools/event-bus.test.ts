import { expect, it, describe, vi, beforeAll, afterAll } from 'vitest';
import { initEventBus } from './event-bus.js';
import { appState } from '#lib/tools/app-state.js';
import type { AppState, Configuration, StoreConfigMap } from '../types.js';
import { clearMocks, base, mockModules } from '#testapp/index.js';
import { useRedis, connectDuplicate } from './redis.js';
import loader from '../utils/loader.js';

let config: Configuration;
let storeMap: StoreConfigMap;
describe('event-bus.js', () => {
	beforeAll(async () => {
		mockModules();
		const { loadConfig } = loader(base);
		config = await loadConfig();
		storeMap = config.store;
	});

	afterAll(() => {
		clearMocks();
	});

	describe('initEventBus', () => {
		it('should be defined', () => {
			expect(initEventBus).toBeDefined();
			expect(initEventBus).toBeTypeOf('function');
		});

		describe('DevBus', () => {
			it('should create a DevBus', () => {
				const eventBus = initEventBus();
				expect(eventBus).toBeDefined();
				expect(eventBus).toBeTypeOf('function');
				const bus = eventBus();
				expect(bus.name).toBe('DevBus');
			});
			it('should register event with on, emit and handle emit', () => {
				const eventBus = initEventBus();
				const bus = eventBus();
				const cb = vi.fn();
				bus.on('add', cb);
				bus.emit('add', { foo: 'bar' });
				bus.emit('add', { foo: 'bar' });
				expect(cb).toHaveBeenCalledTimes(2);
				expect(cb).toHaveBeenCalledWith({ foo: 'bar' });
			});
			it('should register event with once, emit and handle emit only once', () => {
				const eventBus = initEventBus();
				const bus = eventBus();
				const cb = vi.fn();
				bus.once('send', cb);
				bus.emit('send', { foo: 'bar' });
				bus.emit('send', { foo: 'bar' });
				expect(cb).toHaveBeenCalledTimes(1);
				expect(cb).toHaveBeenCalledWith({ foo: 'bar' });
			});
			it('keeps every listener registered in the same millisecond', () => {
				vi.useFakeTimers();
				const bus = initEventBus()();
				const first = vi.fn();
				const second = vi.fn();
				bus.on('same-ms', first);
				bus.on('same-ms', second);
				vi.useRealTimers();
				bus.emit('same-ms', { n: 1 });
				expect(first).toHaveBeenCalledOnce();
				expect(second).toHaveBeenCalledOnce();
			});
			it('does nothing when emitting or unsubscribing with no listeners', () => {
				const bus = initEventBus()();
				expect(() => bus.emit('nobody-listens', {})).not.toThrow();
				const off = bus.on('short-lived', vi.fn());
				off();
				expect(() => off()).not.toThrow();
				expect(() => bus.emit('short-lived', {})).not.toThrow();
			});
			it('unsubscribes only the listener it was given', () => {
				const bus = initEventBus()();
				const kept = vi.fn();
				const dropped = vi.fn();
				bus.on('partial', kept);
				const off = bus.on('partial', dropped);
				off();
				bus.emit('partial', {});
				expect(kept).toHaveBeenCalledOnce();
				expect(dropped).not.toHaveBeenCalled();
			});
			it('fires a once listener a single time, even if it re-emits the event', () => {
				const bus = initEventBus()();
				const cb = vi.fn(() => bus.emit('reentrant', {}));
				bus.once('reentrant', cb);
				bus.emit('reentrant', {});
				expect(cb).toHaveBeenCalledOnce();
			});
			it('keeps calling other listeners when one throws', () => {
				vi.spyOn(console, 'error').mockImplementation(() => {});
				const bus = initEventBus()();
				const after = vi.fn();
				bus.on('faulty', () => {
					throw new Error('listener bug');
				});
				bus.on('faulty', after);
				bus.emit('faulty', {});
				expect(after).toHaveBeenCalledOnce();
			});
			it('should broadcast event on appState.IO', () => {
				const eventBus = initEventBus();
				const astate: AppState = appState();
				const bus = eventBus();
				const broadcast = vi.spyOn(bus, 'broadcast');
				const emit = vi.spyOn(astate.env.IO!, 'emit');
				bus.broadcast({ foo: 'bar' });
				expect(broadcast).toHaveBeenCalledTimes(1);
				expect(broadcast).toHaveBeenCalledWith({ foo: 'bar' });
				expect(emit).toHaveBeenCalledWith('comets', { foo: 'bar' });
			});
		});

		describe('ProdBus', () => {
			let redisClient;
			let subscriber;
			const profile = 'unit-test';
			beforeAll(async () => {
				mockModules();
				redisClient = await useRedis(storeMap['queue'], 'test-case');
				subscriber = await connectDuplicate(redisClient!, 'test-subscriber');
			});

			it('should create a ProdBus', async () => {
				const eventBus = initEventBus({
					redisClient: redisClient!,
					subscriber: subscriber!,
					profile
				});
				expect(eventBus).toBeDefined();
				expect(eventBus).toBeTypeOf('function');
				const bus = eventBus();
				expect(bus.name).toBe('ProdBus');
			});
			it('should register event with on, emit and handle emit', () => {
				const eventBus = initEventBus({
					redisClient: redisClient!,
					subscriber: subscriber!,
					profile
				});
				const bus = eventBus();
				const cb = vi.fn();
				const other = vi.fn();
				const unsubscribe = bus.on('add', cb);
				bus.on('add', other);
				bus.emit('add', { foo: 'bar' });
				bus.emit('add', { foo: 'bar' });
				expect(cb).toHaveBeenCalledTimes(2);
				expect(cb).toHaveBeenCalledWith({ foo: 'bar' });
				unsubscribe();
				bus.emit('add', { foo: 'bar' });
				// Unsubscribing removes only that listener.
				expect(cb).toHaveBeenCalledTimes(2);
				expect(other).toHaveBeenCalledTimes(3);
			});
			it('should register event with once, emit and handle emit only once', () => {
				const eventBus = initEventBus({
					redisClient: redisClient!,
					subscriber: subscriber!,
					profile
				});
				const bus = eventBus();
				const cb = vi.fn();
				bus.once('send', cb);
				bus.emit('send', { foo: 'bar' });
				bus.emit('send', { foo: 'bar' });
				expect(cb).toHaveBeenCalledTimes(1);
				expect(cb).toHaveBeenCalledWith({ foo: 'bar' });
			});
			it('should send event on bus broadcast', () => {
				const eventBus = initEventBus({
					redisClient: redisClient!,
					subscriber: subscriber!,
					profile
				});
				const bus = eventBus();
				const broadcast = vi.spyOn(bus, 'broadcast');
				bus.broadcast({ foo: 'bar' });
				expect(broadcast).toHaveBeenCalledTimes(1);
				expect(broadcast).toHaveBeenCalledWith({ foo: 'bar' });
			});
		});
	});
});
