// Builds the docs page of the newest docs version (src/doc-versions/v<x.y.z>/docs.md) from README.md,
// so the two never drift apart. README.md is the only file to edit.

export const README_PATH = 'README.md';

const HEAD = `<svelte:head>

<title>appbee docs</title>
<meta property="og:type" content="website" />
<meta property="og:title" content="appbee docs" />
<meta
	name="description"
	content="A TypeScript framework for REST and Socket.IO APIs on Express, with MongoDB and SQL models."
/>
</svelte:head>

`;

const NOTICE = '<!-- Generated from README.md by `pnpm docs:sync`. Edit README.md instead. -->\n\n';

// Links that only make sense on GitHub: the docs site is where they point.
const SITE_LINK =
	/^\[(?:Docs|Demo|Demo and Docs)\]\(https:\/\/steveesamson\.github\.io\/appbee[^)]*\)\n/gm;

// The docs site gives headings no ids, so in-page links would go nowhere.
const ANCHOR_LINK = /\[([^\]]+)\]\(#[^)]*\)/g;

// Links to files in the repo (LICENSE, docs/...) are relative on GitHub; on the docs site they
// would 404, so they point at the file on GitHub instead.
const REPO_FILE_LINK = /\]\((?![a-z][a-z0-9+.-]*:|#|\/)([^)\s]+)\)/gi;
const REPO_URL = 'https://github.com/steveesamson/appbee/blob/main/';

// Diagrams are files in diagrams/. Each docs version has its own copy next to its page, so the page
// imports them, and an older version keeps the diagrams it was released with.
const DIAGRAM = /!\[([^\]]*)\]\(diagrams\/([a-z0-9-]+)\.svg\)/g;

/** @param {string} name e.g. `add-tenant` */
const diagramVariable = (name) =>
	name.replace(/-([a-z0-9])/g, (_, char) => char.toUpperCase()) + 'Diagram';

/** @param {string} text */
const escapeAttribute = (text) =>
	text.replace(/[&"<>{}]/g, (char) => `&#${char.charCodeAt(0)};`).replace(/\s+/g, ' ');

/**
 * The docs page content for a README.
 * @param {string} readme
 * @returns {string}
 */
export const toDocsPage = (readme) => {
	const diagrams = new Set([...readme.matchAll(DIAGRAM)].map(([, , name]) => name));
	const imports = [...diagrams].map(
		(name) => `\timport ${diagramVariable(name)} from './diagrams/${name}.svg';\n`
	);
	const script = imports.length ? `<script>\n${imports.join('')}</script>\n\n` : '';
	const body = readme
		.replace(
			DIAGRAM,
			(_, alt, name) => `<img src={${diagramVariable(name)}} alt="${escapeAttribute(alt)}" />`
		)
		.replace(SITE_LINK, '')
		.replace(/\n{3,}/g, '\n\n')
		.replace(ANCHOR_LINK, '$1')
		.replace(REPO_FILE_LINK, `](${REPO_URL}$1)`);
	return script + HEAD + NOTICE + body;
};
