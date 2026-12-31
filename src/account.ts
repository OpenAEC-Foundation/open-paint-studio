// The OpenAEC account (issue #23), only used to fetch the house style of the company from a SuperCloud environment. The
// Rust side (src-tauri/src/account.rs) signs in in the system browser and keeps the tokens in the credential store of the
// operating system, shared by every OpenAEC tool. This side only knows what the screen shows, never a token.
import { call, onDesktop } from './huisstijl';
import type { Label } from './labels';

export interface Environment { host: string; soort?: string | null }
export interface Account { signedIn: boolean; name: string; email: string; environments: Environment[]; /** Only until Paint closes: it is in memory, not in the credential store. */ untilClosed?: boolean }
export const SIGNED_OUT: Account = { signedIn: false, name: '', email: '', environments: [] };

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
/** The account from what the Rust side returns. Anything missing or wrong is left out, never thrown. */
export function accountOf(value: unknown): Account {
  const found = value as { signedIn?: unknown; name?: unknown; email?: unknown; environments?: unknown; untilClosed?: unknown } | null | undefined;
  if (!found || found.signedIn !== true) return SIGNED_OUT;
  const environments = (Array.isArray(found.environments) ? found.environments : []).filter((e): e is Environment => !!e && !!text((e as Environment).host));
  return { signedIn: true, name: text(found.name), email: text(found.email), environments, ...found.untilClosed === true ? { untilClosed: true } : {} };
}

/** Who is signed in on this computer; nobody when that cannot be read. */
export async function loadAccount(): Promise<Account> {
  if (!onDesktop()) return SIGNED_OUT;
  try { return accountOf(await call('account_status')); } catch { return SIGNED_OUT; }
}
/** Opens the browser and waits for the user to come back. Only from a click. Throws the error of the Rust side. */
export async function signIn(language: string): Promise<Account> {
  return onDesktop() ? accountOf(await call('account_sign_in', { language })) : SIGNED_OUT;
}
export async function cancelSignIn(): Promise<void> {
  if (onDesktop()) await call('account_cancel').catch(() => {});
}
/** Signs out in every OpenAEC tool on this computer. */
export async function signOut(): Promise<Account> {
  if (onDesktop()) await call('account_sign_out');
  return SIGNED_OUT;
}

/** The environment to show first: the one of the house style that is chosen now, else the first one. A short name (`3bm`) lives under the cloud (`3bm.cloud.open-aec.eu`). */
export function firstEnvironment(environments: Environment[], host = ''): string {
  return (environments.find(e => !!host && (host === e.host || host.startsWith(`${e.host}.`))) ?? environments[0])?.host ?? '';
}

const errors: Record<string, Label> = {
  timeout: 'accountErrorTimeout', port_in_use: 'accountErrorPort', access_denied: 'accountErrorDenied', offline: 'accountErrorOffline', credential_store: 'accountErrorStore', browser: 'accountErrorBrowser',
};
/** The label for an error of signing in or out; null when the user cancelled it, which needs no message. */
export function accountErrorLabel(e: unknown): Label | null {
  return e === 'cancelled' ? null : (typeof e === 'string' && Object.hasOwn(errors, e) ? errors[e] : 'accountErrorGeneric');
}
