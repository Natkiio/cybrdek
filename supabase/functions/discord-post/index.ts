// Edge Function (Deno). Supabase provides SUPABASE_URL and the service role key to every function; none of them are in this repo.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { handle } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
	auth: { persistSession: false, autoRefreshToken: false }
});

Deno.serve((req) =>
	handle(req, {
		async userOf(jwt) {
			// Checked with Supabase Auth, so an expired or forged token gets nobody.
			const { data, error } = await admin.auth.getUser(jwt);
			return error ? null : (data.user?.id ?? null);
		},
		async prepare(user, campaign, kind, source) {
			const { data, error } = await admin.rpc('discord_prepare', { caller: user, campaign, kind, source });
			if (error) throw error;
			return data;
		},
		async target(delivery) {
			const { data, error } = await admin.rpc('discord_target', { delivery });
			if (error) throw error;
			return (data as string | null) ?? null;
		},
		async finish(delivery, ok, http) {
			await admin.rpc('discord_finish', { delivery, ok, http });
		},
		async send(webhook, payload) {
			const res = await fetch(webhook, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(8000)
			});
			return res.status;
		}
	})
);
