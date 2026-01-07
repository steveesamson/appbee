import type { DBAware, AppModel } from "$lib/common/types.js";
declare global {
    export interface Models {
        Service: (req: DBAware) => AppModel;
    }
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    export interface Plugins { }
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    export interface Jobs { }
}
export { };
