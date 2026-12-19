import type { Params } from "$lib/types.js";
import { appState } from "$lib/tools/app-state.js";

type BroadcastPayloadOptions = {
	data: Params[];
	verb: "create" | "update" | "destroy";
	room: string;
};
export const getBroadcastPayload = ({ data: dataIn, room, verb }: BroadcastPayloadOptions) => {
	return dataIn.map(data => ({
		verb,
		data,
		room,
	}));
};

/** Socket.IO room that every socket authenticated for `tenant` joins. */
export const tenantRoom = (tenant: string) => `tenant:${tenant}`;

/**
 * Publishes model changes to connected sockets. In a multi-tenant app the change only goes to
 * sockets of the tenant it belongs to, and is dropped when that tenant is unknown, so one
 * tenant's records never reach another tenant's clients.
 */
export const broadcast = (load: Params[], tenant?: string) => {
	const { useBus, env } = appState();
	let room: string | undefined;
	if (env?.isMultitenant) {
		if (!tenant) {
			return;
		}
		room = tenantRoom(tenant);
	}
	const bus = useBus();
	for (const data of load) {
		bus.broadcast(data, room);
	}
};
