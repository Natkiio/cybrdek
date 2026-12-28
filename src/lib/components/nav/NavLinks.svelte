<script lang="ts">
	// One titled list of links, used in the laptop menus and the phone drawer (#214).
	import type { NavLink } from './links.ts';

	let {
		heading,
		badge,
		links,
		current,
		columns = false
	}: { heading: string; badge?: string; links: readonly NavLink[]; current?: NavLink; columns?: boolean } = $props();
</script>

<p class="heading"><span class="name">{heading}</span>{#if badge}<span class="badge">{badge}</span>{/if}</p>
<ul class:columns>
	{#each links as link (link.href)}
		<li>
			<a href={link.href} class:gm-only={link.gmOnly} aria-current={link === current ? 'page' : undefined}>
				{#if link.gmOnly}<span aria-hidden="true">◆ </span>{/if}<span class="label">{link.label}</span>
				{#if link.badge}<span class="badge">{link.badge}</span>{/if}
			</a>
		</li>
	{/each}
</ul>

<style>
	.heading {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.5rem 0.6rem 0.25rem;
		font-family: var(--f-label);
		font-size: 0.6rem;
		letter-spacing: 0.14em;
		color: var(--muted);
		text-transform: uppercase;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.badge {
		flex: none;
		padding: 0.15rem 0.35rem;
		border: 1px solid var(--red);
		color: var(--red);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	/* Long lists: two columns where each still gets 9rem, else one. */
	ul.columns {
		columns: 2 9rem;
		column-gap: 0.25rem;
	}

	li {
		break-inside: avoid;
	}

	a {
		display: flex;
		align-items: center;
		min-height: 44px;
		padding: 0 0.6rem;
		border: 1px solid transparent;
		color: var(--value);
		font-family: var(--f-mono);
		letter-spacing: 0.08em;
	}

	a:hover,
	a:focus-visible {
		border-color: var(--frame-dim);
		background: var(--bg-2);
	}

	a {
		gap: 0.5rem;
	}

	.label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	a[aria-current='page'] {
		color: var(--red);
	}

	.gm-only {
		color: var(--red-soft);
	}
</style>
