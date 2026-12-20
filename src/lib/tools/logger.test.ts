import { afterEach, describe, expect, it, vi } from 'vitest';
import { log, setLogger, setLogLevel } from './logger.js';

describe('logger', () => {
	const sink = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });
	afterEach(() => {
		setLogger(console);
		setLogLevel(undefined);
		vi.unstubAllEnvs();
	});

	it('drops messages below the level and forwards the rest', () => {
		const target = sink();
		setLogger(target);
		setLogLevel('warn');
		log.debug('d');
		log.info('i');
		log.warn('w', 1);
		log.error('e');
		expect(target.debug).not.toHaveBeenCalled();
		expect(target.info).not.toHaveBeenCalled();
		expect(target.warn).toHaveBeenCalledWith('w', 1);
		expect(target.error).toHaveBeenCalledWith('e');
	});

	it('reads APPBEE_LOG_LEVEL, defaults to info, and can be silenced', () => {
		const target = sink();
		setLogger(target);
		log.debug('hidden');
		log.info('shown');
		expect(target.debug).not.toHaveBeenCalled();
		expect(target.info).toHaveBeenCalledWith('shown');
		vi.stubEnv('APPBEE_LOG_LEVEL', 'debug');
		log.debug('now shown');
		expect(target.debug).toHaveBeenCalledWith('now shown');
		setLogLevel('silent');
		log.error('muted');
		expect(target.error).not.toHaveBeenCalled();
	});
});
