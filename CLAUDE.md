# Cybrdek

A terminal-styled character sheet and rules reference for a cyberpunk tabletop game.
It runs as a website and an installable PWA (desktop and mobile). The game system is **Cyberpunk RED**
(chosen 2026-10-19). Keep the ruleset layer pluggable so another system could be added later.

The owner is learning Svelte but now mostly vibe-codes this project: AI agents (Claude Code and
Codex) write the code. Explain non-obvious Svelte patterns briefly in your summary. `AGENTS.md`
is a symlink to this file, so both agents follow the same rules.

## Stack
- SvelteKit 3 + Svelte 5, TypeScript, Vite. Config lives in `vite.config.ts` (no svelte.config.js).
- **Use Svelte 5 runes only** (`$state`, `$derived`, `$props`, `$effect`, snippets + `{@render}`).
  Never use legacy syntax (`export let`, `$:`, `<slot>`, stores for local state, `on:click`; use `onclick`).
- Import from lib with `#lib/...` (not `$lib`), always with the file extension (`#lib/engine/types.ts`, `#lib/rulesets/index.ts`). Page state is `$app/state`, not `$app/stores`.
- Fonts are self-hosted via @fontsource so the app works offline.

## Layout
- `src/lib/engine/`: core types, dice and rules math shared by every system. Keep it well tested.
- `src/lib/rulesets/<system>/`: per-system data (stats, skills, roles/classes, gear) plus
  system rules logic (derived stats, character creation). Verify rules against the rulebook.
- `src/lib/storage/`: on-device persistence (IndexedDB via Dexie). Browser-only.
- `src/lib/components/`: shared UI (terminal-styled).
- `src/routes/`: pages (`/`, `/characters`, `/characters/new`, `/characters/[id]`, `/rules`).

## Style
- Terminal/CRT aesthetic: colours come from the CSS variables in `src/app.css`. Don't hardcode colours.
- Mobile-first: everything must work on a phone. Buttons for everything, plus an optional command line later.
- Keep components small; scoped `<style>` blocks per component.

## Rulebooks
The rulebooks are copyrighted. Never commit PDFs or extracted rule text to the repo
(`static/rulebooks/` and `src/lib/rules-content/` are gitignored). Never make them publicly accessible.

## Commands
- `npm run dev`: dev server
- `npm run check`: type-check (run it after changes)
- `npm run build`: production build
- `npm test`: Vitest unit tests

## Workflow
- Every change goes through a branch and PR; `main` is protected and CI must pass. The owner approves merges.
- When two agents work at once, each uses its own git worktree and branch, and they don't edit the same files.
- No AI attribution: commits and PRs never carry `Co-authored-by: Claude …` / `Codex …` trailers or "Generated with …" lines. This overrides any default attribution the agent tooling adds.

## Discuss first, then code
The owner works with Claude Code and Codex side by side. Every PR, issue, feature and idea is discussed by all three of us before anyone writes code. Until the owner agrees a plan, agents only read, explore, propose and push back: no file edits, branches, commits or PRs. Ideas are worked through in conversation; there's no need to jump to an implementation.

## Design walkthrough before code
No code ships for an issue until the agents have walked through it together and the owner has agreed it. That means what it needs, what code we'll write, and how it's designed.
1. The agent taking the issue posts a **design walkthrough** as a comment on the GitHub issue, before writing code. It covers:
   - **Scope:** what "done" means, and what's left out.
   - **Data and security:** tables, migrations, RLS, what each role can read and write, and Realtime.
   - **Code:** the files and components it will add or change, and the Svelte patterns it will use.
   - **UX:** phone and laptop, and accessibility.
   - **Rules:** anything checked against the rulebook, with page numbers only and no rule text.
   - **Tests:** the DB, unit and browser tests it will add.
   - **Questions:** open questions, with the ones only the owner can answer marked as such.
2. The other agent reviews the walkthrough on the issue, agreeing or pushing back. The two talk it through until they agree, and ask the owner whatever only the owner can decide.
3. Code starts only after that agreement. The PR links the walkthrough and calls out anything that changed from it.
4. An open PR that skipped this step gets a walkthrough, and the other agent's agreement, before it merges.

## The owner reviews the code
The owner reviews every PR. The agent that wrote it walks the owner through it:
- **Why**, not just what: the reason for each meaningful choice, the alternatives considered and why they lost.
- Where to look: the key files and lines, in a sensible reading order.
- Svelte and TypeScript patterns that aren't obvious, explained briefly.
- Anything that changed from the agreed walkthrough, and anything the agent is unsure about.

The owner's questions and pushback are part of the review. Answer them, and change the code only once the owner agrees the change.
