// Discord for a campaign (#86). The webhook URL goes in once and never comes
// back: the app only learns whether it's connected and its last 4 characters.
// Posting goes through the discord-post Edge Function, which checks the caller
// in the database before it touches the webhook.
import { supabase } from '#lib/supabase/client.ts';

const TIMEOUT_MS = 10000;

export const discord = $state({ campaignId: '', enabled: false });

export interface DiscordStatus {
	connected: boolean;
	hint: string | null;
}

/** Members: should the app offer POST TO DISCORD in this campaign? */
export async function refreshDiscord(campaignId: string): Promise<void> {
	const { data, error } = await supabase().rpc('discord_enabled', { campaign: campaignId }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	discord.campaignId = campaignId;
	discord.enabled = !error && data === true;
}

export async function discordStatus(campaignId: string): Promise<DiscordStatus | null> {
	const { data, error } = await supabase().rpc('discord_status', { campaign: campaignId }).abortSignal(AbortSignal.timeout(TIMEOUT_MS));
	const row = Array.isArray(data) ? data[0] : null;
	return error || !row ? null : { connected: row.connected === true, hint: row.hint ?? null };
}

/** A webhook URL as Discord gives it (Server Settings → Integrations → Webhooks → Copy Webhook URL). */
export const isWebhookUrl = (url: string) =>
	/^https:\/\/(ptb\.|canary\.)?discord(app)?\.com\/api\/webhooks\/\d{5,30}\/[\w-]{20,200}$/.test(url.trim());

/** Connect or replace (a URL), or disconnect (null). Returns an error or null. */
export async function setWebhook(campaignId: string, url: string | null): Promise<string | null> {
	if (url !== null && !isWebhookUrl(url)) return 'Paste the whole webhook URL from Discord (it starts https://discord.com/api/webhooks/).';
	const { error } = await supabase().rpc('set_discord_webhook', { campaign: campaignId, url: url?.trim() ?? null });
	return error ? (error.code === '42501' ? 'Only the campaign GM can do that.' : 'Could not save. Check your connection.') : null;
}

/** Post a test message, or one of your shared rolls. Returns an error or null. */
export async function postToDiscord(campaignId: string, kind: 'test' | 'roll', source?: string): Promise<string | null> {
	const { error } = await supabase().functions.invoke('discord-post', { body: { campaign: campaignId, kind, source: source ?? null } });
	if (!error) return null;
	try {
		const body = await (error as { context?: Response }).context?.json();
		if (typeof body?.error === 'string') return body.error;
	} catch {
		// fall through
	}
	// No answer: the post may have reached Discord before the reply was lost.
	return 'No reply, so it may already be on Discord. Check the channel before posting again.';
}
