// Runs the test suite of a previous release against the current code. A test
// that passed then and fails now means behavior callers could rely on changed.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]s$/;
// Components that exist only for tests, e.g. form-action.test.svelte.
const TEST_COMPONENT = /\.(test|spec)\.svelte$/;
// Folders that hold only tests and their helpers.
const TEST_DIR = /\/(__tests__|tests)\//;
// The suffix a compat copy keeps, so it lands in the same vitest project
// (e.g. *.svelte.test.ts runs in the browser-like one).
const TEST_SUFFIX = /((?:\.svelte)?\.(?:test|spec)\.(?:svelte|[cm]?[jt]s))$/;

/**
 * Where an old test file goes so it runs next to the current code without
 * replacing the current tests. Files in a test folder (__tests__ or tests) move
 * to a sibling __compat_tests__ folder (keeping their relative imports
 * working); other test files and test components get a ".compat" infix.
 * @param {string} file
 */
export const compatPath = (file) =>
	TEST_DIR.test(file)
		? file.replace(TEST_DIR, '/__compat_tests__/')
		: file.replace(TEST_SUFFIX, '.compat$1');

/**
 * Files to copy from the old release: its test files and test components, plus
 * every file in its test folders (helpers the tests import).
 * @param {string[]} files
 */
export const oldTestFiles = (files) =>
	files.filter(
		(file) =>
			file.startsWith('src/') &&
			(TEST_FILE.test(file) || TEST_COMPONENT.test(file) || TEST_DIR.test(file))
	);

/**
 * Import prefixes that were renamed since earlier releases, so their tests still
 * resolve: SvelteKit 3 (appbee 2.1.0) dropped $lib and aliases for subpath imports.
 */
export const RENAMED_IMPORTS = { '$lib/': '#lib/', '@testapp/': '#testapp/' };

/**
 * Points an old test file's relative imports of other copied files (e.g. its
 * test component) at their compat copies, so the old test uses the old helper,
 * and renames import prefixes listed in RENAMED_IMPORTS.
 * @param {string} file the file's path in the old release
 * @param {string} source its content
 * @param {Set<string>} copied paths, in the old release, of every copied file
 */
export const rewriteImports = (file, source, copied) =>
	source
		.replace(/(['"])(\.\.?\/[^'"\n]+)\1/g, (match, quote, specifier) => {
			const target = path.posix.join(path.posix.dirname(file), specifier);
			if (!copied.has(target)) return match;
			const relative = path.posix.relative(
				path.posix.dirname(compatPath(file)),
				compatPath(target)
			);
			return quote + (relative.startsWith('.') ? relative : `./${relative}`) + quote;
		})
		.replace(/(['"])([^'"\n]+)\1/g, (match, quote, specifier) => {
			for (const [from, to] of Object.entries(RENAMED_IMPORTS)) {
				if (specifier.startsWith(from)) return quote + to + specifier.slice(from.length) + quote;
			}
			return match;
		});

/**
 * @param {string} ref
 * @returns {{ skipped: string } | { failed: string[], ran: number }}
 */
export const runOldTests = async (ref) => {
	const git = (/** @type {string[]} */ ...args) =>
		execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	const files = oldTestFiles(git('ls-tree', '-r', '--name-only', ref, '--', 'src').split('\n'));
	const tests = files.filter((file) => TEST_FILE.test(file));
	if (tests.length === 0) return { skipped: `the release at ${ref} has no tests` };

	const written = [];
	const report = path.resolve('.release-tmp/old-tests.json');
	try {
		const copied = new Set(files);
		for (const file of files) {
			const target = compatPath(file);
			await mkdir(path.dirname(target), { recursive: true });
			await writeFile(target, rewriteImports(file, git('show', `${ref}:${file}`), copied));
			written.push(target);
		}
		await mkdir(path.dirname(report), { recursive: true });
		try {
			execFileSync(
				'pnpm',
				[
					'exec',
					'vitest',
					'--run',
					'--reporter=json',
					`--outputFile=${report}`,
					...tests.map(compatPath)
				],
				{ stdio: 'ignore' }
			);
		} catch {
			// vitest exits non-zero when a test fails; the report says which.
		}
		const result = JSON.parse(await readFile(report, 'utf8'));
		/** @type {string[]} */
		const failed = [];
		for (const suite of result.testResults ?? []) {
			for (const test of suite.assertionResults ?? []) {
				if (test.status === 'failed') failed.push(test.fullName);
			}
			if (suite.status === 'failed' && !(suite.assertionResults ?? []).length) {
				failed.push(`${path.relative(process.cwd(), suite.name)} (could not run)`);
			}
		}
		return { failed, ran: result.numTotalTests ?? 0 };
	} finally {
		const dirs = new Set(written.filter((f) => f.includes('/__compat_tests__/')).map(path.dirname));
		for (const dir of dirs) await rm(dir, { recursive: true, force: true });
		for (const file of written) await rm(file, { force: true });
		await rm(report, { force: true });
	}
};
