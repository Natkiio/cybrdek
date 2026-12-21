// Who is signed in, and are they the GM? (GM-1, #37)
//
// A `.svelte.ts` module can hold runes, so `gm` is one shared reactive object:
// any component that reads gm.isGm re-renders when it changes.
//
// isGm comes from the database function public.is_campaign_gm(), for the
// current campaign. It only decides what the UI shows; the real protection is
// row-level security on every table.

import { campaign, VOYAGE_CITY_ID } from '#lib/campaigns/current.svelte.ts';
import { clearPrivateCaches } from '#lib/lore/api.ts';
import { clearMapCaches, setMapViewer } from '#lib/map/campaign-maps.ts';
import { clearPortraitCaches } from '#lib/portraits.ts';
import { setSyncUser, syncCharacters } from '#lib/sync/characters.svelte.ts';
import { supabase } from './client.ts';

export const gm = $state({
	ready: false, // false until the first session check finishes (including the online GM lookup)
	// True once we know who is signed in. Needs no network, so pages that only
	// read this device's data wait on this rather than on `ready`.
	session: false,
	email: null as string | null,
	userId: null as string | null,
	isGm: false,
	// True while this tab holds a password-reset session for the signed-in
	// account: the reset email's link signed them in, and they haven't chosen a
	// new password yet (#206). Only guides the UI: the link's session is a real
	// sign-in either way.
	recovering: false
});

// Which account opened a reset link in this tab. sessionStorage, so it survives
// a reload of /account/reset (and the account-change reload below) but not the tab.
const RECOVERY_KEY = 'cybrdek.recovery';

function readRecovery(): string | null {
	try {
		return sessionStorage.getItem(RECOVERY_KEY);
	} catch {
		return null; // storage blocked: the reset page explains instead
	}
}

function writeRecovery(userId: string | null) {
	try {
		if (userId) sessionStorage.setItem(RECOVERY_KEY, userId);
		else sessionStorage.removeItem(RECOVERY_KEY);
	} catch {
		/* storage blocked */
	}
}

// Did *this* page open from a reset link? Read once, as the module loads: before
// the Supabase client exists, so before it reads and tidies the URL. Supabase
// also broadcasts PASSWORD_RECOVERY to the other open tabs, and only this tab
// should treat it as a reset.
let openedFromResetLink =
	typeof location !== 'undefined' && /(^|[#&])type=recovery(&|$)/.test(location.hash);

/** The new password is saved (or the reset was abandoned): back to a normal session. */
export function clearRecovery() {
	writeRecovery(null);
	gm.recovering = false;
}

const GM_CHECK_TIMEOUT_MS = 10000;

let started = false;
// Bumped on every session change. A GM lookup that finishes after a newer
// change (sign-out, another account) is stale and gets ignored.
let generation = 0;
// The account this page loaded for: undefined until the first session event.
let pageUser: string | null | undefined;

/** Start tracking the session. Safe to call more than once. */
export function startGmSession() {
	if (started) return;
	started = true;
	supabase().auth.onAuthStateChange((event, session) => {
		const userId = session?.user.id ?? null;
		// A reset link signs its account in and says so with this event, once.
		// Note it before anything else, so the account-change reload below
		// can't lose it, and only in the tab the link opened. Any other account
		// (or signing out, here or in another tab) ends it.
		if (event === 'PASSWORD_RECOVERY' && userId && openedFromResetLink) {
			openedFromResetLink = false;
			writeRecovery(userId);
		} else if (readRecovery() !== userId) writeRecovery(null);
		gm.recovering = !!userId && readRecovery() === userId;
		// A private campaign's pages hold what this account was allowed to see,
		// and gm.isGm can stay false from one player to the next. So when the
		// account changes, here or in another tab, start every page clean.
		if (pageUser !== undefined && userId !== pageUser && campaign.id !== VOYAGE_CITY_ID) {
			location.reload();
			return;
		}
		pageUser = userId;
		setSyncUser(userId ?? undefined);
		const email = session?.user.email ?? null;
		const sameUser = email === gm.email && gm.ready;
		gm.email = email;
		gm.userId = userId;
		gm.session = true;
		setMapViewer(userId); // map caches are kept per account
		// A different person (or nobody) is never the GM until checked again.
		if (!sameUser) gm.isGm = false;
		// Don't await inside the callback: supabase-js warns that it can deadlock.
		void refreshGm(++generation);
	});
}

async function refreshGm(mine: number) {
	if (!gm.email) {
		gm.isGm = false;
		gm.ready = true;
		return;
	}
	// A stalled connection (bad venue wifi) must not leave `ready` false forever.
	const { data, error } = await supabase()
		.rpc('is_campaign_gm', { campaign: campaign.id })
		.abortSignal(AbortSignal.timeout(GM_CHECK_TIMEOUT_MS));
	if (mine !== generation) return; // the session changed while we waited
	gm.isGm = !error && data === true;
	gm.ready = true;
}

function friendly(error: { code?: string; message: string } | null): string | null {
	if (!error) return null;
	if (error.code === 'invalid_credentials') return 'Wrong email or password.';
	if (error.code === 'email_not_confirmed') return 'Confirm your email first. Check your inbox, or send the link again.';
	if (error.code === 'same_password') return "That's your current password. Choose a new one.";
	if (error.code === 'weak_password') return 'That password is too weak. Use at least 8 characters.';
	return error.message;
}

/** Sign in with a password. Returns a readable error, or null. `unconfirmed` is
 *  true when the account exists but its email isn't confirmed yet (#206). */
export async function signIn(email: string, password: string): Promise<{ error: string | null; unconfirmed: boolean }> {
	const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
	return { error: friendly(error), unconfirmed: error?.code === 'email_not_confirmed' };
}

/** Where a confirmation link brings you back to: the invite you started from,
 *  so it still joins once you're confirmed, or Home. */
function confirmReturn(returnPath: string) {
	return `${location.origin}${returnPath}`;
}

/** Create an account. With email confirmation on, there's no session until the
 *  link in the email is opened: `needsConfirm` says so (#206). Supabase also
 *  answers this way for an address that already has an account, so the screen
 *  that follows must not claim the account is new. */
export async function signUp(
	email: string,
	password: string,
	returnPath = '/'
): Promise<{ error: string | null; needsConfirm: boolean }> {
	const { data, error } = await supabase().auth.signUp({
		email: email.trim(),
		password,
		options: { emailRedirectTo: confirmReturn(returnPath) }
	});
	// "Already has an account" gets the same neutral screen as a new address, so
	// sign-up never tells anyone which addresses have accounts.
	if (error?.code === 'user_already_exists') return { error: null, needsConfirm: true };
	if (error) return { error: friendly(error), needsConfirm: false };
	return { error: null, needsConfirm: !data.session };
}

/** Send the sign-up confirmation email again. Same rules as the reset email:
 *  one message for any failure, whatever the account. */
export async function resendConfirmation(email: string, returnPath = '/'): Promise<string | null> {
	try {
		const { error } = await supabase().auth.resend({
			type: 'signup',
			email: email.trim(),
			options: { emailRedirectTo: confirmReturn(returnPath) }
		});
		return error ? SEND_FAILED : null;
	} catch {
		return SEND_FAILED;
	}
}

/** Email a password-reset link that comes back to /account/reset.
 *  Supabase answers the same whether or not the address has an account, so a
 *  null here only means "sent if it exists". Any error (too many requests,
 *  email service down, offline) gets one message that doesn't depend on the
 *  account either. */
export async function requestPasswordReset(email: string): Promise<string | null> {
	try {
		const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), {
			redirectTo: `${location.origin}/account/reset`
		});
		return error ? SEND_FAILED : null;
	} catch {
		return SEND_FAILED;
	}
}

const SEND_FAILED = "Couldn't send the email right now. Try again in a minute.";

/** Set or change the signed-in account's password. */
export async function changePassword(password: string): Promise<string | null> {
	const { error } = await supabase().auth.updateUser({ password });
	return friendly(error);
}

export async function signOut() {
	await syncCharacters(); // last chance to save edits to the cloud
	clearPrivateCaches(); // first: signing out reloads private campaign pages
	await clearMapCaches();
	await clearPortraitCaches();
	await supabase().auth.signOut();
}
