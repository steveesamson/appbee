// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { docsSyncTarget, planDocsVersion } from './doc-versions.mjs';

describe('planDocsVersion', () => {
	it('does nothing when the version has docs', () => {
		expect(planDocsVersion(['2.0.0', '2.0.1'], '2.0.1')).toEqual({ action: 'none' });
	});

	it('copies the newest version, not the highest string', () => {
		expect(planDocsVersion(['2.9.0', '2.10.0'], '2.10.1')).toEqual({
			action: 'copy',
			from: '2.10.0'
		});
	});

	it('renames a draft started under another number at release', () => {
		expect(planDocsVersion(['2.0.0', '2.0.1'], '2.1.0', '2.0.0')).toEqual({
			action: 'rename',
			from: '2.0.1'
		});
	});

	it('copies at release when there is no draft', () => {
		expect(planDocsVersion(['2.0.0'], '2.0.1', '2.0.0')).toEqual({
			action: 'copy',
			from: '2.0.0'
		});
	});

	it('refuses several drafts', () => {
		expect(() => planDocsVersion(['2.0.0', '2.0.1', '2.1.0'], '3.0.0', '2.0.0')).toThrow(
			/Several unreleased/
		);
	});

	it('refuses a version older than the newest docs', () => {
		expect(() => planDocsVersion(['2.1.0'], '2.0.5')).toThrow(/older/);
	});
});

describe('docsSyncTarget', () => {
	it('writes the newest version, a draft when newer than the release', () => {
		expect(docsSyncTarget(['2.0.1', '2.10.0', '2.9.0'], '2.0.1')).toEqual({
			version: '2.10.0',
			draft: true
		});
	});

	it('marks the released version as no draft', () => {
		expect(docsSyncTarget(['2.0.0', '2.0.1'], '2.0.1')).toEqual({ version: '2.0.1', draft: false });
	});

	it('refuses when there are no docs folders', () => {
		expect(() => docsSyncTarget([], '2.0.1')).toThrow(/No docs version/);
	});
});
