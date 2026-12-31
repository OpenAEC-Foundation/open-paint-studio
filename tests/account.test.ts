// The OpenAEC account for the house style (issue #23): what the app takes from the Rust side, and what it asks of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SIGNED_OUT, accountErrorLabel, accountOf, cancelSignIn, firstEnvironment, loadAccount, signIn, signOut } from '../src/account.js';
import { OPENAEC_HOUSE_STYLE, fetchHouseStyle, loadTradeNames } from '../src/huisstijl.js';

const sam = { signedIn: true, name: 'Sam', email: 'sam@example.com', environments: [{ host: 'voorbeeld', soort: 'Lid' }], cloud: 'https://cloud.example' };

/** The desktop app: `answer` plays the Rust side. */
async function desktop(answer: (command: string) => unknown, run: (calls: { command: string; args: unknown }[]) => Promise<void>) {
  const calls: { command: string; args: unknown }[] = [];
  Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async (command: string, args: unknown) => { calls.push({ command, args }); return answer(command); } } } });
  try { await run(calls); } finally { delete (globalThis as { window?: unknown }).window; }
}

test('the account keeps what the screen shows, and never throws', () => {
  assert.deepEqual(accountOf(sam), { signedIn: true, name: 'Sam', email: 'sam@example.com', environments: [{ host: 'voorbeeld', soort: 'Lid' }] });
  assert.deepEqual(accountOf({ signedIn: true, name: null, environments: [null, {}, { host: ' ' }, { host: 'a' }] }), { signedIn: true, name: '', email: '', environments: [{ host: 'a' }] });
  // It did not fit in the credential store: the screen says so.
  assert.equal(accountOf({ ...sam, untilClosed: true }).untilClosed, true); assert.equal(accountOf({ ...sam, untilClosed: false }).untilClosed, undefined);
  for (const nobody of [null, undefined, 1, 'x', {}, { signedIn: false, name: 'Sam' }, { signedIn: 'yes' }]) assert.equal(accountOf(nobody), SIGNED_OUT);
});

test('the environment of the house style comes first', () => {
  const environments = [{ host: '3b' }, { host: '3bm' }, { host: 'bouw.example' }];
  assert.equal(firstEnvironment(environments, '3bm.cloud.open-aec.eu'), '3bm');
  assert.equal(firstEnvironment(environments, 'bouw.example'), 'bouw.example');
  assert.equal(firstEnvironment(environments, 'elders.example'), '3b');
  assert.equal(firstEnvironment(environments), '3b');
  assert.equal(firstEnvironment([], '3bm'), '');
});

test('an error of signing in has a sentence, cancelling has none', () => {
  assert.equal(accountErrorLabel('cancelled'), null);
  assert.equal(accountErrorLabel('port_in_use'), 'accountErrorPort');
  assert.equal(accountErrorLabel('credential_store'), 'accountErrorStore');
  assert.equal(accountErrorLabel('offline'), 'accountErrorOffline');
  for (const other of ['failed', 'toString', new Error('x'), undefined]) assert.equal(accountErrorLabel(other), 'accountErrorGeneric');
});

test('looking who is signed in opens no browser', async () => {
  await desktop(() => sam, async calls => {
    assert.equal((await loadAccount()).name, 'Sam');
    assert.deepEqual(calls.map(call => call.command), ['account_status']);
  });
  await desktop(() => { throw 'credential_store'; }, async () => { assert.equal(await loadAccount(), SIGNED_OUT); });
});

test('signing in gives the language, cancelling and signing out ask the Rust side', async () => {
  await desktop(command => command === 'account_sign_in' ? sam : null, async calls => {
    assert.equal((await signIn('nl')).signedIn, true);
    await cancelSignIn();
    assert.equal(await signOut(), SIGNED_OUT);
    assert.deepEqual(calls.map(call => call.command), ['account_sign_in', 'account_cancel', 'account_sign_out']);
    assert.deepEqual(calls[0].args, { language: 'nl' });
  });
  await desktop(() => { throw 'timeout'; }, async () => { await assert.rejects(signIn('en'), error => error as unknown === 'timeout'); });
});

test('outside the desktop app nothing is asked: no account, no trade names, the OpenAEC style', async () => {
  const fetched: unknown[] = [], realFetch = globalThis.fetch;
  globalThis.fetch = (async (...args: unknown[]) => { fetched.push(args); throw new Error('no network'); }) as typeof fetch;
  try {
    assert.equal(await loadAccount(), SIGNED_OUT); assert.equal(await signIn('nl'), SIGNED_OUT); assert.equal(await signOut(), SIGNED_OUT); await cancelSignIn();
    assert.deepEqual(await loadTradeNames('voorbeeld'), []); assert.equal(await fetchHouseStyle('voorbeeld', ''), OPENAEC_HOUSE_STYLE);
  } finally { globalThis.fetch = realFetch; }
  assert.deepEqual(fetched, []);
});

test('the web view cannot ask for a token', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const handler = /generate_handler!\[([^\]]*)\]/.exec(read('../src-tauri/src/lib.rs'))![1];
  assert.match(handler, /account::account_sign_in/);
  assert.doesNotMatch(handler, /token/i);
  // Nor can it reach the cloud itself: only its own files, the Rust side and the local API.
  const csp: string = JSON.parse(read('../src-tauri/tauri.conf.json')).app.security.csp;
  assert.match(csp, /connect-src 'self' ipc: http:\/\/ipc\.localhost http:\/\/127\.0\.0\.1:47831;/);
});
