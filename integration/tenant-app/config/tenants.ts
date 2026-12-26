import { defineTenants } from '$lib/utils/helpers.js';
import { useEncrypt } from '$lib/tools/security.js';
import type { AppModel } from '$lib/types.js';
import type { Tenant } from '../modules/tenants/model.js';
import { connection } from '../connection.js';

export type TenantSettings = Pick<Tenant, 'apiKey' | 'plan'>;

const tenants = (model: Models) => (model as unknown as { Tenants: () => AppModel }).Tenants();

// The interval is long, so a change that shows sooner came from refreshTenant.
export default defineTenants({
	recheckEvery: 3600,
	async resolve(name, { model }) {
		if (name === 'fixed') throw new Error('resolve must not be called for config/store.ts');
		const { data, error } = await tenants(model).find({
			query: { name },
			relaxExclude: true
		});
		if (error) throw new Error(error);
		// A query on a unique key gives the one record.
		const row = data as Tenant | undefined;
		if (!row?.active) return undefined;
		const { decrypt } = await useEncrypt();
		const settings: TenantSettings = { apiKey: await decrypt(row.apiKey), plan: row.plan };
		return { store: connection(name), security: settings };
	},
	// acme.shop.test is acme's site. closed.test is refused; any other host leaves it to the token.
	identify({ hostname }) {
		if (hostname === 'closed.test') return false;
		return hostname.endsWith('.shop.test') ? hostname.slice(0, -'.shop.test'.length) : undefined;
	},
	async list({ model }) {
		const { data, error } = await tenants(model).find({ query: {} });
		if (error) throw new Error(error);
		return ((data ?? []) as Tenant[]).filter((row) => row.active).map((row) => row.name);
	}
});
