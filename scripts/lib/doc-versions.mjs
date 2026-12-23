// The docs site keeps one folder per release: src/doc-versions/v<x.y.z>/docs.md.
// A released folder is never edited; the coming release's docs go in a newer (draft) folder.
import { existsSync, readdirSync } from 'node:fs';
import { parse } from './semver.mjs';

export const DOC_VERSIONS_DIR = 'src/doc-versions';

/**
 * The docs page of a version, e.g. src/doc-versions/v2.1.0/docs.md.
 * @param {string} version without the `v`
 */
export const docsPagePath = (version) => `${DOC_VERSIONS_DIR}/v${version}/docs.md`;

/**
 * Versions that have a docs folder, without the `v`, in no particular order.
 * @param {string} [root]
 */
export const listDocVersions = (root = DOC_VERSIONS_DIR) =>
	existsSync(root)
		? readdirSync(root, { withFileTypes: true })
				.filter((entry) => entry.isDirectory() && /^v\d+\.\d+\.\d+$/.test(entry.name))
				.map((entry) => entry.name.slice(1))
		: [];

/**
 * Oldest first.
 * @param {string} a
 * @param {string} b
 */
export const compareVersions = (a, b) => {
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
	return 0;
};

/**
 * What to do so that `version` has a docs folder.
 *
 * - Its folder exists: nothing.
 * - With `released` (the last released version): one folder newer than it is a draft for the
 *   coming release, started under another number (e.g. v2.0.2 when the release is v2.1.0).
 *   Rename that one. Two or more drafts are an error: a person picks one.
 * - Otherwise copy the newest folder, so the old one is kept as it is.
 *
 * @param {string[]} existing versions that have a folder, without the `v`
 * @param {string} version the version that needs one
 * @param {string} [released]
 * @returns {{ action: 'none' } | { action: 'copy' | 'rename', from: string }}
 */
export const planDocsVersion = (existing, version, released) => {
	parse(version);
	if (existing.includes(version)) return { action: 'none' };
	if (existing.length === 0) throw new Error('No docs version to start from.');
	const sorted = [...existing].sort(compareVersions);
	if (released) {
		const drafts = sorted.filter((v) => compareVersions(v, released) > 0);
		if (drafts.length > 1) {
			throw new Error(
				`Several unreleased docs versions (${drafts.join(', ')}); keep one for v${version}.`
			);
		}
		if (drafts.length === 1) return { action: 'rename', from: drafts[0] };
	}
	const from = sorted[sorted.length - 1];
	if (compareVersions(from, version) > 0) {
		throw new Error(`v${version} is older than the newest docs version, v${from}.`);
	}
	return { action: 'copy', from };
};

/**
 * The docs folder README.md is written to: the newest one. It may be written only while it is
 * newer than `released` (a draft for the coming release); a released folder stays as it is.
 *
 * @param {string[]} existing versions that have a folder, without the `v`
 * @param {string} released the last released version (package.json's between releases)
 * @returns {{ version: string, draft: boolean }}
 */
export const docsSyncTarget = (existing, released) => {
	if (existing.length === 0) throw new Error('No docs version to write to.');
	const version = [...existing].sort(compareVersions)[existing.length - 1];
	return { version, draft: compareVersions(version, released) > 0 };
};
