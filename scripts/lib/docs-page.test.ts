// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { toDocsPage } from './docs-page.mjs';

describe('toDocsPage', () => {
	it('adds the page head and a do-not-edit notice', () => {
		const page = toDocsPage('# appbee\n');

		expect(page.startsWith('<svelte:head>')).toBe(true);
		expect(page).toContain('<title>appbee docs</title>');
		expect(page).toContain('Edit README.md instead');
		expect(page.endsWith('# appbee\n')).toBe(true);
	});

	it('drops the link that points at the docs site itself', () => {
		const readme =
			'# appbee\n\nIntro.\n\n[Demo and Docs](https://steveesamson.github.io/appbee)\n\n## Upgrading from 1.x\n';

		const page = toDocsPage(readme);

		expect(page).not.toContain('[Demo and Docs]');
		expect(page).toContain('Intro.\n\n## Upgrading from 1.x');
	});

	it('turns in-page links into plain text, keeping other links', () => {
		const readme =
			'See [File attachments](#file-attachments) and [npm](https://www.npmjs.com/package/appbee).\n';

		const page = toDocsPage(readme);

		expect(page).toContain('See File attachments and [npm](https://www.npmjs.com/package/appbee).');
	});

	it("imports the version's own copy of each diagram", () => {
		const readme =
			'# appbee\n\n![Add "one" {now}](diagrams/add-tenant.svg)\n\n![Again](diagrams/add-tenant.svg)\n';

		const page = toDocsPage(readme);

		expect(page.match(/import addTenantDiagram from '.\/diagrams\/add-tenant.svg';/g)).toHaveLength(
			1
		);
		expect(page).toContain(
			'<img src={addTenantDiagram} alt="Add &#34;one&#34; &#123;now&#125;" />'
		);
		expect(page).toContain('<img src={addTenantDiagram} alt="Again" />');
	});

	it('points links to files in the repo at GitHub', () => {
		const readme = 'Licensed under [MIT](LICENSE); see [the guide](https://valibot.dev).\n';

		const page = toDocsPage(readme);

		expect(page).toContain(
			'[MIT](https://github.com/steveesamson/appbee/blob/main/LICENSE); see [the guide](https://valibot.dev).'
		);
	});
});
