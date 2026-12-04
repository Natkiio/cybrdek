<script lang="ts">
	import { parseSheetCommand, type SheetCommand } from '#lib/rulesets/red/commands.ts';

	let { onaction }: { onaction: (action: SheetCommand) => string | Promise<string> } = $props();
	let open = $state(false);
	let input = $state('');
	let history = $state<string[]>([]);
	let cursor = $state(0);
	let output = $state<{ text: string; error: boolean }[]>([]);
	let busy = $state(false);
	let field = $state<HTMLInputElement>();

	async function submit() {
		if (busy || !input.trim()) return;
		const command = input.trim();
		input = '';
		history = [...history, command].slice(-30);
		cursor = history.length;
		const parsed = parseSheetCommand(command);
		if (!parsed.ok) {
			output = [...output, { text: parsed.error, error: true }].slice(-5);
			return;
		}
		busy = true;
		try { output = [...output, { text: await onaction(parsed.action), error: false }].slice(-5); }
		catch (error) { output = [...output, { text: error instanceof Error ? error.message : 'Command failed.', error: true }].slice(-5); }
		finally { busy = false; }
	}

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Enter') { event.preventDefault(); void submit(); }
		else if (event.key === 'ArrowUp' && history.length) {
			event.preventDefault();
			cursor = Math.max(0, cursor - 1);
			input = history[cursor];
		} else if (event.key === 'ArrowDown' && history.length) {
			event.preventDefault();
			cursor = Math.min(history.length, cursor + 1);
			input = history[cursor] ?? '';
		}
	}

	function toggle() {
		open = !open;
		if (open) queueMicrotask(() => field?.focus());
	}
</script>

<section class="command-line" aria-label="Sheet command line">
	<button class="toggle" type="button" aria-expanded={open} onclick={toggle}>CMD {open ? '−' : '+'}</button>
	{#if open}
		<div class="terminal">
			<label for="sheet-command">COMMAND</label>
			<div class="entry"><span aria-hidden="true">&gt;</span><input id="sheet-command" bind:this={field} bind:value={input} onkeydown={keydown} autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="help" disabled={busy} /><button type="button" disabled={busy || !input.trim()} onclick={submit}>RUN</button></div>
			{#if output.length}<div class="output" role="status" aria-live="polite">{#each output as line, i (i)}<p class:error={line.error}>{line.text}</p>{/each}</div>{/if}
		</div>
	{/if}
</section>

<style>
	.command-line { min-width: 0; margin: 0.75rem 0; }
	.toggle, .entry button { min-height: 44px; color: var(--red); border: 1px solid var(--red-dim); background: var(--bg-2); cursor: pointer; }
	.toggle { padding: 0 0.8rem; }
	.terminal { min-width: 0; padding: 0.6rem; border: 1px solid var(--frame-dim); background: var(--bg-1); }
	.terminal label { display: block; margin-bottom: 0.3rem; color: var(--label); font-size: 0.7rem; }
	.entry { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 0.35rem; min-width: 0; }
	.entry span { color: var(--red); }
	.entry input { min-width: 0; width: 100%; min-height: 44px; background: var(--bg-2); color: var(--value); border: 1px solid var(--frame-dim); font: inherit; }
	.entry button { padding: 0 0.6rem; }
	.output { min-width: 0; margin-top: 0.4rem; overflow-wrap: anywhere; color: var(--value); font-size: 0.8rem; }
	.output p { margin: 0.2rem 0; }
	.output .error { color: var(--red); }
</style>
