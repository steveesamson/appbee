<script lang="ts">
	import './layout.css';
	import pkg from '../../package.json' with { type: 'json' };
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { latest, versions } from '../doc-versions/index.js';

	const { children } = $props();

	const home = resolve('/[[version]]', {});
	// The docs version on screen: the URL's, or the newest at `/`.
	const version = $derived(page.params.version ?? latest);
	// Marks the Docs link active on every docs version.
	const onDocs = $derived(page.route.id === '/[[version]]');

	const showVersion = (event: Event & { currentTarget: HTMLSelectElement }) => {
		const next = event.currentTarget.value;
		goto(next === latest ? home : resolve('/[[version]]', { version: next }));
	};
</script>

<header class="sticky top-0 z-30 border-b border-base-300 bg-base-100/90 backdrop-blur">
	<nav class="navbar mx-auto max-w-4xl gap-2 px-4">
		<a href={home} class="flex flex-1 items-baseline gap-2" aria-label="appbee home">
			<span class="text-2xl font-bold tracking-tight"
				>app<span class="font-normal text-base-content/60">bee</span></span
			>
		</a>
		<label class="flex items-center gap-1 text-sm">
			<span class="sr-only">Docs version</span>
			<select class="select w-auto select-sm" value={version} onchange={showVersion}>
				{#each versions as v (v)}
					<option value={v}>{v}{v === latest ? ' (latest)' : ''}</option>
				{/each}
			</select>
		</label>
		<ul class="menu menu-horizontal gap-1 p-0">
			<li>
				<a href={home} class={[onDocs && 'menu-active']} aria-current={onDocs ? 'page' : undefined}
					>Docs</a
				>
			</li>
			<li><a href="https://www.npmjs.com/package/appbee">npm</a></li>
			<li><a href="https://github.com/steveesamson/appbee">GitHub</a></li>
		</ul>
	</nav>
</header>

<main class="mx-auto max-w-4xl px-4 py-10">
	<!-- Typography for the markdown page. -->
	<article class="prose max-w-none prose-headings:scroll-mt-20 prose-pre:rounded-box">
		{@render children()}
	</article>
</main>

<footer class="footer footer-center border-t border-base-300 p-6 text-sm text-base-content/60">
	<p>
		appbee v{pkg.version} ·
		<a class="link" href="https://github.com/steveesamson/appbee">GitHub</a>
	</p>
</footer>
