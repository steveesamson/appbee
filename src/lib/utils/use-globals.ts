import fs from 'fs-extra';
import path from 'node:path';

/** The declaration file that types `Models` for the app's code, from its loaded models. */
const renderGlobals = (modelNames: string[]) => `
	import type { AppModel, DBAware } from "appbee";
	declare global {
	  export interface Models {
		${modelNames.map((name) => `${name}: (req: DBAware) => AppModel;`).join("\n\t\t")}
	  }
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- apps add their jobs here
    export interface Jobs {}
	}
  export {}
	`;

/**
 * In development, writes `<base>/types/extensions.d.ts` declaring every loaded model.
 *
 * It used to remember models in module state and list only ones it had not seen before, so the
 * second configure in a process (tests, restarts) wrote an empty `Models` interface. It now
 * writes the full list each time, sorted, and only touches the file when the content changes.
 */
export const useGlobals = async (isDev: boolean, base: string, models: Models) => {
  if (!isDev) {
    return;
  }
  const content = renderGlobals(Object.keys(models).sort());
  const dest = path.join(base, "types", "extensions.d.ts");
  const current = await fs.readFile(dest, "utf8").catch(() => undefined);
  if (current !== content) {
    await fs.outputFile(dest, content);
  }
};
