// Whose characters this device may show, without asking the network (#228).
//
// Supabase keeps the login in localStorage. It removes it on sign-out, or when
// the server says the login is no longer good, but keeps it when it simply
// can't connect. So the stored login answers "whose device copies are these?"
// at once, even offline with an expired token. It proves nothing to the cloud:
// every request there still needs a valid token.

import { SUPABASE_URL } from './config.ts';

/** Where Supabase keeps the login (its own default name, so older logins carry on). */
export const LOGIN_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

export interface LocalAccount {
	id: string;
	email: string | null;
}

// Supabase keeps the login in memory when localStorage is blocked. Then the
// last account it told us about is all there is to go on.
let reported: LocalAccount | null = null;
let usable: boolean | undefined;

function storage(): Storage | undefined {
	try {
		if (usable === undefined) {
			localStorage.setItem('cybrdek.storage-check', '1');
			localStorage.removeItem('cybrdek.storage-check');
			usable = true;
		}
		return usable ? localStorage : undefined;
	} catch {
		usable = false;
		return undefined;
	}
}

function storedLogin(): { access_token: string; user: { id: string; email?: string } } | null {
	try {
		const login = JSON.parse(storage()?.getItem(LOGIN_KEY) ?? 'null');
		// The parts Supabase itself needs before it will use a stored login.
		const whole = login?.access_token && login.refresh_token && login.expires_at && typeof login.user?.id === 'string';
		return whole ? login : null;
	} catch {
		return null; // damaged: Supabase treats it as signed out too
	}
}

/** The account signed in on this device, or null. Immediate, and works offline. */
export function localAccount(): LocalAccount | null {
	if (!storage()) return reported;
	const user = storedLogin()?.user;
	return user ? { id: user.id, email: user.email ?? null } : null;
}

/** What Supabase last said, for browsers that block localStorage. */
export function reportAccount(account: LocalAccount | null) {
	reported = account;
}

/** Remove the stored login. Returns its token, so the server can be told to end it. */
export function forgetLogin(): string | null {
	const token = storedLogin()?.access_token ?? null;
	storage()?.removeItem(LOGIN_KEY);
	return token;
}
