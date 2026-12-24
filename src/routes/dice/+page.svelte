<script lang="ts">
	import DiceRoller from '#lib/components/DiceRoller.svelte';
</script>

<h1>DICE</h1>
<p class="dim">Private to this device. To roll for your campaign, use DICE inside it.</p>

<DiceRoller />

<style>
	.dim {
		color: var(--muted);
	}
</style>
