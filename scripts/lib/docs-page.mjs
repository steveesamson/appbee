// Builds the docs site's home page (src/routes/+page.md) from README.md,
// so the two never drift apart. README.md is the only file to edit.

export const README_PATH = 'README.md';
export const DOCS_PAGE_PATH = 'src/routes/+page.md';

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

/**
 * The docs page content for a README.
 * @param {string} readme
 * @returns {string}
 */
export const toDocsPage = (readme) => {
	const body = readme
		.replace(SITE_LINK, '')
		.replace(/\n{3,}/g, '\n\n')
		.replace(ANCHOR_LINK, '$1')
		.replace(REPO_FILE_LINK, `](${REPO_URL}$1)`);
	return HEAD + NOTICE + body;
};
