import { describe, expect, it, vi } from 'vitest';
import { onShutdown, pendingShutdowns, runShutdown } from './shutdown.js';

describe('shutdown', () => {
	it('closes resources newest first, keeps going past failures, and empties the list', async () => {
		await runShutdown();
		const order: string[] = [];
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		onShutdown('db', () => {
			order.push('db');
		});
		onShutdown('broken', () => {
			throw new Error('nope');
		});
		onShutdown('queue', async () => {
			order.push('queue');
		});
		expect(pendingShutdowns()).toBe(3);
		await runShutdown();
		expect(order).toEqual(['queue', 'db']);
		expect(error).toHaveBeenCalledWith(expect.stringContaining('broken'), 'nope');
		expect(pendingShutdowns()).toBe(0);
		await runShutdown();
		expect(order).toEqual(['queue', 'db']);
		error.mockRestore();
	});

	it('lets a resource unregister itself', async () => {
		const close = vi.fn();
		const off = onShutdown('temp', close);
		off();
		await runShutdown();
		expect(close).not.toHaveBeenCalled();
	});
});
