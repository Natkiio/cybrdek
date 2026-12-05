import type { BrowserContext } from '@playwright/test';

// Making a character needs an account (#140). This signs a fake player in and
// answers the cloud with an empty account that accepts every save, so tests of
// the creator and sheet run offline. Sync itself is tested in character-sync.pw.ts.
const REF = 'hntlvhspyllaaidvxlox';

export async function signedIn(context: BrowserContext, id = 'runner') {
	await context.route(/supabase\.co/, (route) => {
		const path = new URL(route.request().url()).pathname;
		const json = (value: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
		if (path.endsWith('/rpc/save_character')) return json(JSON.parse(route.request().postData() ?? '{}').saved_at);
		if (path.endsWith('/rpc/is_campaign_gm') || path.endsWith('/rpc/is_gm')) return json(false);
		if (path.includes('/storage/')) return route.abort(); // no portraits
		return json(path.includes('/auth/') ? {} : []);
	});
	await context.addInitScript(
		([ref, user]) => {
			localStorage.setItem(
				`sb-${ref}-auth-token`,
				JSON.stringify({
					access_token: `token-${user}`,
					refresh_token: 'refresh',
					token_type: 'bearer',
					expires_in: 3600,
					expires_at: Math.floor(Date.now() / 1000) + 3600,
					user: { id: user, aud: 'authenticated', email: `${user}@example.com`, app_metadata: {}, user_metadata: {}, created_at: '' }
				})
			);
		},
		[REF, id]
	);
}
