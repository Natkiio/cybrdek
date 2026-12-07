// Edge Function (Deno). Supabase provides SUPABASE_URL, SUPABASE_ANON_KEY and
// the service role key to every function; none of them are in this repo.
import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { handle } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
	auth: { persistSession: false, autoRefreshToken: false }
});

Deno.serve((req) =>
	handle(req, {
		async prepare(authorization, campaign, kind, source) {
			// As the caller, so auth.uid() and their membership decide.
			const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
				auth: { persistSession: false, autoRefreshToken: false },
				global: { headers: { Authorization: authorization } }
			});
			const { data, error } = await caller.rpc('discord_prepare', { campaign, kind, source });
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
