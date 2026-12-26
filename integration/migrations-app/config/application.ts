import { defineApp } from '$lib/utils/helpers.js';

export default defineApp({
	appName: 'Migrations',
	port: 0,
	host: '127.0.0.1',
	spa: false,
	useMultiTenant: true,
	ioTransport: ['websocket']
});
