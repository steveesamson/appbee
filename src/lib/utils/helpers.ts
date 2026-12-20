import type {
	AppConfig,
	Model,
	RedisStoreConfig,
	PolicyConfig,
	StoreConfigMap,
	ViewConfig,
	LdapConfig,
	SMTPConfig,
	CronConfig
} from '../types.ts';
import type { ModelSchema } from './valibot/schema.ts';

export const defineModel = <T extends ModelSchema>(modelConfig: Partial<Model<T>>) => modelConfig;
export const defineApp = (appConfig: AppConfig) => appConfig;
export const defineBus = (busConfig: RedisStoreConfig) => busConfig;
export const definePolicy = (policies: PolicyConfig) => policies;
export const defineStore = (storeConfig: StoreConfigMap) => storeConfig;
export const defineView = (viewConfig: ViewConfig) => viewConfig;
export const defineSecret = <T>(secretConfig: T) => secretConfig;
export const defineLDAP = (ldapConfig: LdapConfig) => ldapConfig;
export const defineSmtp = (smtpConfig: SMTPConfig) => smtpConfig;
export const defineCron = (cronConfig: CronConfig) => cronConfig;
