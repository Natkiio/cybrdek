import { defineEnvVars } from '@sveltejs/kit/env';

// Environment variables (SvelteKit 3 declares them here; server code imports
// them from '$app/env/private').
export const variables = defineEnvVars({
	MAINTENANCE: {
		description: 'Set to 1 (Production only, in Vercel) to show the maintenance page instead of the app (#208).',
		// Read when the server starts, not baked into the build. Unset = off.
		schema: (value) => value === '1'
	}
});
