<script lang="ts">
	import DiceRoller from '#lib/components/DiceRoller.svelte';
</script>

<h1>DICE</h1>
<p class="dim">D10-based dice roller.</p>

<DiceRoller />

<style>
	.dim {
		color: var(--muted);
	}
</style>
