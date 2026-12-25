import type {
	AppConfig,
	Params,
	Model,
	RedisStoreConfig,
	PolicyConfig,
	StoreConfigMap,
	ViewConfig,
	LdapConfig,
	SMTPConfig,
	CronConfig,
	SecretConfig,
	SecurityCore,
	TenantsConfig
} from '../types.ts';
import type { ModelSchema } from './valibot/schema.ts';

export const defineModel = <T extends ModelSchema>(modelConfig: Partial<Model<T>>) => modelConfig;
export const defineApp = (appConfig: AppConfig) => appConfig;
export const defineBus = (busConfig: RedisStoreConfig) => busConfig;
export const definePolicy = (policies: PolicyConfig) => policies;
export const defineStore = (storeConfig: StoreConfigMap) => storeConfig;
/** config/tenants.ts: how to find the tenants that config/store.ts doesn't name. */
export const defineTenants = (tenantsConfig: TenantsConfig) => tenantsConfig;
export const defineView = (viewConfig: ViewConfig) => viewConfig;
/**
 * config/security.ts. `core` is required and holds `tokenSecret`; tenants hold only your own settings.
 * The flat form, `defineSecret({ secret, ... })`, still works and is read as `core`.
 */
export function defineSecret<T extends object = Params>(
	secretConfig: SecretConfig<T>
): SecretConfig<T>;
/** @deprecated Put the settings under `core`: `defineSecret({ core: { tokenSecret, ... } })`. */
export function defineSecret<T extends SecurityCore>(secretConfig: T): T;
export function defineSecret(secretConfig: unknown) {
	return secretConfig;
}
export const defineLDAP = (ldapConfig: LdapConfig) => ldapConfig;
export const defineSmtp = (smtpConfig: SMTPConfig) => smtpConfig;
export const defineCron = (cronConfig: CronConfig) => cronConfig;
