
	import type { AppModel, DBAware } from "appbee";
	declare global {
	  export interface Models {
		Accounts: (req: DBAware) => AppModel;
		Posts: (req: DBAware) => AppModel;
		Stories: (req: DBAware) => AppModel;
		Users: (req: DBAware) => AppModel;
		Vehicles: (req: DBAware) => AppModel;
		Weather: (req: DBAware) => AppModel;
	  }
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- apps add their jobs here
    export interface Jobs {}
	}
  export {}
	