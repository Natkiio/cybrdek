<script lang="ts">
	import { messageImage } from '#lib/messages/api.ts';
	let { path }: { path: string } = $props();
	let url = $state('');
	let error = $state(false);
	$effect(() => {
		let live = true;
		let objectUrl = '';
		url = '';
		error = false;
		void messageImage(path).then((next) => {
			if (!live) { URL.revokeObjectURL(next); return; }
			objectUrl = next;
			url = next;
		}).catch(() => { if (live) error = true; });
		return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
	});
</script>

{#if url}<img src={url} alt="Transmission attachment" />{:else if error}<p class="dim">Image unavailable.</p>{/if}

<style>
	img { display: block; max-width: 100%; max-height: 40dvh; object-fit: contain; border: 1px solid var(--frame-dim); }
	.dim { color: var(--muted); }
</style>
