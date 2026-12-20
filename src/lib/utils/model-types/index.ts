import type { Params } from '$lib/types.js';
import { appState } from '$lib/tools/app-state.js';

type BroadcastPayloadOptions = {
	data: Params[];
	verb: 'create' | 'update' | 'destroy';
	room: string;
};
export const getBroadcastPayload = ({ data: dataIn, room, verb }: BroadcastPayloadOptions) => {
	return dataIn.map((data) => ({
		verb,
		data,
		room
	}));
};

/** Socket.IO room that every socket authenticated for `tenant` joins. */
export const tenantRoom = (tenant: string) => `tenant:${tenant}`;

/** Socket.IO room that every socket with a verified token joins. */
export const AUTHENTICATED_ROOM = 'authenticated';

/**
 * Publishes model changes to connected sockets.
 * - Multi-tenant: only to sockets of the tenant the change belongs to; dropped when that tenant
 *   is unknown, so one tenant's records never reach another tenant's clients.
 * - Single-tenant: only to sockets that connected with a valid token. Changes used to go to every
 *   socket, including anonymous ones, which got around the REST read policies. Set
 *   `application.publicBroadcasts: true` to send them to everyone again.
 */
export const broadcast = (load: Params[], tenant?: string) => {
	const { useBus, env } = appState();
	let room: string | undefined;
	if (env?.isMultitenant) {
		if (!tenant) {
			return;
		}
		room = tenantRoom(tenant);
	} else if (!env?.publicBroadcasts) {
		room = AUTHENTICATED_ROOM;
	}
	const bus = useBus();
	for (const data of load) {
		bus.broadcast(data, room);
	}
};
