import { defineTenants } from '$lib/utils/helpers.js';
import { useEncrypt } from '$lib/tools/security.js';
import type { AppModel } from '$lib/types.js';
import { connection } from '../connection.js';

const tenants = (model: Models) => (model as unknown as { Tenants: () => AppModel }).Tenants();

export default defineTenants({
	async resolve(name, { model }) {
		const { data, error } = await tenants(model).find({ query: { name } });
		if (error) throw new Error(error);
		if (!data?.active) return undefined;
		// Fails for a tenant whose secret can't be read, and shows migrate gives the key.
		const { decrypt } = await useEncrypt();
		return { store: connection(await decrypt(data.secret)) };
	},
	async list({ model }) {
		const { data, error } = await tenants(model).find({
			query: { active: true },
			orderBy: 'name'
		});
		if (error) throw new Error(error);
		return (data as { name: string }[]).map(({ name }) => name);
	}
});
