// Writes the newest docs version's page from README.md, and copies diagrams/ next to it, formatted with the repo's Prettier config.
//   node scripts/docs-sync.mjs                     write src/doc-versions/v<newest>/docs.md
//   node scripts/docs-sync.mjs --check             exit 1 if it is out of date
//   node scripts/docs-sync.mjs --released <x.y.z>  the last release, when package.json is already
//                                                  bumped (prepare-release.yml)
//
// A released version's page is never rewritten: README.md changes after a release go into a
// draft folder for the coming release, started with scripts/docs-version.mjs.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import * as prettier from 'prettier';
import pkg from '../package.json' with { type: 'json' };
import { README_PATH, toDocsPage } from './lib/docs-page.mjs';
import { docsPagePath, docsSyncTarget, listDocVersions } from './lib/doc-versions.mjs';

const { values } = parseArgs({
	options: { check: { type: 'boolean' }, released: { type: 'string' } }
});
const released = values.released?.replace(/^v/, '') ?? pkg.version;
const { version, draft } = docsSyncTarget(listDocVersions(), released);
const path = docsPagePath(version);

const readme = await readFile(README_PATH, 'utf8');
const options = (await prettier.resolveConfig(path)) ?? {};
const page = await prettier.format(toDocsPage(readme), { ...options, filepath: path });
const current = await readFile(path, 'utf8').catch(() => '');

/**
 * The diagrams in a folder, by file name.
 * @param {string} dir
 */
const readDiagrams = async (dir) => {
	const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.svg')).sort();
	return Promise.all(
		names.map(async (name) => ({ name, svg: await readFile(join(dir, name), 'utf8') }))
	);
};
const diagramsDir = join(dirname(path), 'diagrams');
const diagrams = await readDiagrams('diagrams');
const currentDiagrams = await readDiagrams(diagramsDir);

if (current === page && JSON.stringify(currentDiagrams) === JSON.stringify(diagrams)) {
	console.log(`${path} matches ${README_PATH}.`);
} else if (!draft) {
	console.error(
		`${README_PATH} has changed since v${version} was released, and released docs are kept as they are.` +
			` Start the docs for the coming release: node scripts/docs-version.mjs <x.y.z>, then pnpm docs:sync`
	);
	process.exit(1);
} else if (values.check) {
	console.error(`${path} is out of date with ${README_PATH}. Run: pnpm docs:sync`);
	process.exit(1);
} else {
	await writeFile(path, page);
	await rm(diagramsDir, { recursive: true, force: true });
	await mkdir(diagramsDir, { recursive: true });
	for (const { name, svg } of diagrams) await writeFile(join(diagramsDir, name), svg);
	console.log(`Wrote ${path} from ${README_PATH}.`);
}
