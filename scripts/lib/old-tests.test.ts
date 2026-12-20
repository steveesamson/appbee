// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compatPath, oldTestFiles, rewriteImports } from './old-tests.mjs';

describe('old tests', () => {
	it('picks test files, test components and everything in test folders under src', () => {
		expect(
			oldTestFiles([
				'src/lib/__tests__/store.svelte.test.ts',
				'src/lib/__tests__/helpers.ts',
				'src/tests/form.svelte.test.ts',
				'src/tests/fixture.svelte',
				'src/lib/form-action.test.svelte',
				'src/lib/utils.test.ts',
				'src/lib/utils.ts',
				'src/lib/form.svelte',
				'scripts/lib/semver-changes.test.ts'
			])
		).toEqual([
			'src/lib/__tests__/store.svelte.test.ts',
			'src/lib/__tests__/helpers.ts',
			'src/tests/form.svelte.test.ts',
			'src/tests/fixture.svelte',
			'src/lib/form-action.test.svelte',
			'src/lib/utils.test.ts'
		]);
	});

	it('places them next to the current code without replacing current tests', () => {
		expect(compatPath('src/lib/__tests__/helpers.ts')).toBe('src/lib/__compat_tests__/helpers.ts');
		expect(compatPath('src/tests/fixture.svelte')).toBe('src/__compat_tests__/fixture.svelte');
		expect(compatPath('src/lib/utils.test.ts')).toBe('src/lib/utils.compat.test.ts');
		expect(compatPath('src/lib/form-action.test.svelte')).toBe(
			'src/lib/form-action.compat.test.svelte'
		);
	});

	it('keeps the .svelte.test suffix, so the copy runs in the same vitest project', () => {
		expect(compatPath('src/lib/index.svelte.test.ts')).toBe('src/lib/index.compat.svelte.test.ts');
	});

	it('points imports of copied files at their copies, leaving other imports alone', () => {
		const copied = new Set([
			'src/lib/form-action.svelte.test.ts',
			'src/lib/form-action.test.svelte',
			'src/tests/kit.svelte.test.ts',
			'src/tests/kit-form.svelte'
		]);
		const source = [
			"import Fixture from './form-action.test.svelte';",
			"import type { Params } from './types.js';",
			"import { describe } from 'vitest';"
		].join('\n');

		expect(rewriteImports('src/lib/form-action.svelte.test.ts', source, copied)).toBe(
			[
				"import Fixture from './form-action.compat.test.svelte';",
				"import type { Params } from './types.js';",
				"import { describe } from 'vitest';"
			].join('\n')
		);
		expect(
			rewriteImports(
				'src/tests/kit.svelte.test.ts',
				"import KitForm from './kit-form.svelte';",
				copied
			)
		).toBe("import KitForm from './kit-form.svelte';");
	});

	it('renames import prefixes that changed since the old release', () => {
		const source = [
			"import { appState } from '$lib/tools/app-state.js';",
			"vi.mock('$lib/utils/configurer.js');",
			'import { fixture } from "@testapp/index.js";',
			"import $libLike from 'my-$lib/x.js';"
		].join('\n');
		expect(rewriteImports('src/lib/a.test.ts', source, new Set())).toBe(
			[
				"import { appState } from '#lib/tools/app-state.js';",
				"vi.mock('#lib/utils/configurer.js');",
				'import { fixture } from "#testapp/index.js";',
				"import $libLike from 'my-$lib/x.js';"
			].join('\n')
		);
	});
});
