// Who is signed in, and are they the GM? (GM-1, #37)
//
// A `.svelte.ts` module can hold runes, so `gm` is one shared reactive object:
// any component that reads gm.isGm re-renders when it changes.
//
// The gated campaign layout sets isGm from verified membership in the
// current campaign. It only decides what the UI shows; the real protection is
// row-level security on every table.

import { openedCampaignId } from '#lib/campaigns/current.svelte.ts';
import { clearPrivateCaches } from '#lib/lore/api.ts';
import { clearMapCaches, setMapViewer } from '#lib/map/campaign-maps.ts';
import { clearPortraitCaches } from '#lib/portraits.ts';
import { setSyncUser, syncCharacters, type LoginState } from '#lib/sync/characters.svelte.ts';
import { supabase } from './client.ts';
import { forgetLogin, localAccount, LOGIN_KEY, reportAccount, type LocalAccount } from './local-account.ts';

/** Why an emailed link didn't sign anyone in. Supabase uses one code for a link
 *  that expired and one that was already used. */
export type LinkError = 'expired' | 'failed';
const LINK_ERROR_PARAMS = ['error', 'error_code', 'error_description'];

// Did this page open from a confirmation link that failed (#226)? Those return
// to Home or the invite, with the reason in the hash or the query. Only the
// kind is kept: the description could be anyone's text, so it's never shown.
// The reset page explains its own links.
function readLinkError(): LinkError | null {
	if (typeof location === 'undefined') return null;
	if (location.pathname !== '/' && !location.pathname.startsWith('/join/')) return null;
	for (const part of [location.hash.slice(1), location.search]) {
		const params = new URLSearchParams(part);
		if (LINK_ERROR_PARAMS.some((name) => params.has(name)))
			return params.get('error_code') === 'otp_expired' ? 'expired' : 'failed';
	}
	return null;
}

/** Take the link's error out of the address bar, so a refresh doesn't repeat it. */
function tidyLinkError() {
	const url = new URL(location.href);
	const hash = new URLSearchParams(url.hash.slice(1));
	if (LINK_ERROR_PARAMS.some((name) => hash.has(name))) url.hash = '';
	for (const name of LINK_ERROR_PARAMS) url.searchParams.delete(name);
	history.replaceState(history.state, '', url);
}

export const gm = $state({
	ready: false, // false until Supabase has checked the login, or failed to reach the server
	// Whether that login is good for the cloud. Anything that asks the server
	// waits for 'confirmed': before that, a request may go out as nobody, and
	// "not a member" would be the wrong answer (#228).
	login: 'checking' as LoginState,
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
	recovering: false,
	// Set while the login form should explain a confirmation link that failed.
	// Read as the module loads, before Supabase reads the URL.
	linkError: readLinkError()
});

/** The failed link has been explained, or no longer matters. */
export function clearLinkError() {
	gm.linkError = null;
}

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

let started = false;
// The account this page loaded for: undefined until the first session event.
let pageUser: string | null | undefined;

// Supabase has started up: it has read the URL and settled the stored login.
let initialised = false;

// An email link brings its own login, or the reason it failed. Supabase reads
// that first, so the stored login doesn't get shown ahead of it.
const openedFromEmailLink =
	typeof location !== 'undefined' &&
	/(^|[#?&])(access_token|code|error|error_code|error_description)=/.test(location.hash + location.search);

/** Start tracking the session. Safe to call more than once. */
export function startGmSession() {
	if (started) return;
	started = true;
	// The stored login opens this device's characters straight away. Renewing an
	// expired one can take half a minute offline, so that isn't waited for (#228).
	const stored = localAccount();
	if (stored && !openedFromEmailLink) showAccount(stored, 'checking');

	supabase().auth.onAuthStateChange((event, session) => {
		initialised = true;
		if (session) reportAccount({ id: session.user.id, email: session.user.email ?? null });
		else if (event === 'SIGNED_OUT') reportAccount(null);
		// The stored login decides, not the event: no session can just mean no
		// connection, and an event can arrive after someone has signed out.
		const account = localAccount();
		// Supabase has read the URL by its first event. Someone already signed in
		// has nothing to fix, so they aren't told.
		if (pageUser === undefined && gm.linkError) tidyLinkError();
		// A reset link signs its account in and says so with this event, once.
		// Note it before anything else, so the account-change reload below
		// can't lose it, and only in the tab the link opened.
		if (event === 'PASSWORD_RECOVERY' && account && openedFromResetLink) {
			openedFromResetLink = false;
			writeRecovery(account.id);
		}
		showAccount(account, session?.user.id === account?.id ? 'confirmed' : 'unreachable');
	});

	// Another tab signed out, switched account or cleared this site's storage.
	// Read what's there now: the event's own values may already be out of date.
	if (typeof window !== 'undefined')
		window.addEventListener('storage', (event) => {
			if (event.key !== null && event.key !== LOGIN_KEY) return;
			const account = localAccount();
			if (pageUser !== undefined && (account?.id ?? null) !== pageUser) showAccount(account, 'checking');
		});
}

/** Show the app as this account (or nobody). Every account change comes through here. */
function showAccount(account: LocalAccount | null, login: LoginState) {
	const userId = account?.id ?? null;
	if (userId) clearLinkError();
	// Any other account (or signing out, here or in another tab) ends a reset.
	if (readRecovery() !== userId) writeRecovery(null);
	gm.recovering = !!userId && readRecovery() === userId;
	// A private campaign's pages hold what this account was allowed to see,
	// and gm.isGm can stay false from one player to the next. So when the
	// account changes, here or in another tab, start every page clean.
	if (pageUser !== undefined && userId !== pageUser && openedCampaignId() !== null) {
		location.reload();
		return;
	}
	// Once confirmed, the same person's login stays so (as in setSyncUser).
	if (userId !== pageUser || gm.login !== 'confirmed') gm.login = login;
	pageUser = userId;
	setSyncUser(userId ?? undefined, login);
	const email = account?.email ?? null;
	const sameUser = email === gm.email && gm.session;
	gm.email = email;
	gm.userId = userId;
	gm.session = true;
	setMapViewer(userId); // map caches are kept per account
	// A different person (or nobody) is never the GM until checked again.
	if (!sameUser) gm.isGm = false;
	// Campaign access resolves separately in its route layout.
	gm.ready = !userId || gm.login !== 'checking';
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
	const leaving = localAccount()?.id;
	await inTime(syncCharacters()); // last chance to save edits to the cloud
	// Another tab changed account while that ran: that login isn't ours to end.
	if (localAccount()?.id !== leaving) return;
	// Remove the login here, with nothing awaited since that check. Supabase's own
	// sign-out then has no session to look up, so it needs no network and can't
	// finish late and take the next account's login with it (#228).
	const token = forgetLogin();
	// Ending it on the server too is a best effort: it needs a connection.
	if (token) void supabase().auth.admin.signOut(token).catch(() => {});
	clearPrivateCaches(); // before Supabase signs out: that reloads private campaign pages
	await clearMapCaches();
	await clearPortraitCaches();
	// Someone logged in from another tab while those cleared: leave them be.
	if (token && localAccount()) return;
	if (initialised) await inTime(supabase().auth.signOut());
	// Still here if Supabase hasn't started up, or keeps the login in memory
	// (localStorage blocked) and couldn't reach the server.
	if (!token) reportAccount(null);
	if (pageUser !== null && !localAccount()) showAccount(null, 'confirmed');
}

/** Wait for `work`, but not for long: signing out has to work on bad Wi-Fi. */
function inTime(work: Promise<unknown>, ms = 5000) {
	return Promise.race([work, new Promise((done) => setTimeout(done, ms))]);
}
