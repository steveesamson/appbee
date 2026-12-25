import { defineApp } from '$lib/utils/helpers.js';
import { appName, multiTenant } from '../env.js';

export default defineApp({
	appName,
	port: 0,
	host: '127.0.0.1',
	spa: false,
	useMultiTenant: multiTenant,
	ioTransport: ['websocket'],
	services: true
});
