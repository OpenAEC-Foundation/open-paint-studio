// Paint's own link for AI assistants (src/paintAgent.ts, issue #22 part 4), with a fake backend instead of Tauri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTINUE, continueStep, frontOf, samePath, startPaintAgent, tellFront, type AgentWindow, type Continue, type Link, type OpenTab } from '../src/paintAgent.js';
import type { Params } from '../src/openaec-kit/session.js';

interface Asked { ticket: number; command: string; params: Params | null }

/** A backend that records every call, and a window that records what it is asked. */
function fake(run: (id: string, params: Params) => unknown = id => ({ did: id }), goOn: (kept: Continue) => Promise<void> = async () => {}) {
  const calls: { command: string; args?: Record<string, unknown> }[] = [], handlers = new Map<string, (params: Params) => unknown>(), doing: (string | null)[] = [], continued: Continue[] = [];
  let send: ((event: { payload: Asked }) => void) | null = null, unlistened = false;
  const link: Link = {
    inApp: true,
    invoke: async <T>(command: string, args?: Record<string, unknown>) => { calls.push({ command, args }); return null as T; },
    listen: async <T>(event: string, handler: (event: { payload: T }) => void) => {
      assert.equal(event, 'agent-command');
      send = handler as unknown as typeof send;
      return () => { unlistened = true; };
    },
    execute: async (id, params, by) => { assert.equal(by, 'assistant'); return run(id, params); },
    onCommand: (id, handler) => { handlers.set(id, handler); return () => handlers.delete(id); },
  };
  const window: AgentWindow = { loaded: async () => {}, goOn: async kept => { continued.push(kept); await goOn(kept); }, doing: command => { doing.push(command); }, openPaths: () => [] };
  /** Sends a command as the backend does, and waits until its answer went back. */
  const ask = async (payload: Asked) => {
    const reply = () => calls.find(call => call.command === 'agent_reply' && call.args?.ticket === payload.ticket);
    send!({ payload });
    for (let i = 0; i < 200 && !reply(); i++) await new Promise(resolve => setTimeout(resolve, 1));
    return reply()?.args;
  };
  return { link, window, calls, handlers, doing, continued, ask, unlistened: () => unlistened };
}

test('nothing happens outside the desktop app', async () => {
  const { link, window, calls } = fake();
  const stop = await startPaintAgent(() => window, { ...link, inApp: false });
  stop();
  assert.deepEqual(calls, []);
});

test('it carries out app.folders and app.screenshot, and starts the link after the drafts are back', async () => {
  const { link, window, calls, handlers, unlistened } = fake();
  let loaded = false;
  const stop = await startPaintAgent(() => ({ ...window, loaded: async () => { loaded = true; } }), link);
  assert.ok(loaded);
  assert.deepEqual([...handlers.keys()], ['app.folders', 'app.screenshot']);
  assert.equal(calls[0]?.command, 'agent_start');
  stop();
  assert.equal(handlers.size, 0);
  assert.ok(unlistened());
});

test('a command goes to the session as the assistant, and its answer goes back with its ticket', async () => {
  const { link, window, doing, continued, ask } = fake();
  const stop = await startPaintAgent(() => window, link);
  assert.deepEqual(await ask({ ticket: 7, command: 'canvas.flip', params: { direction: 'horizontal' } }), { ticket: 7, ok: { did: 'canvas.flip' }, error: null });
  assert.deepEqual(await ask({ ticket: 8, command: 'document.info', params: null }), { ticket: 8, ok: { did: 'document.info' }, error: null });
  assert.deepEqual(doing, ['canvas.flip', null, 'document.info', null]);
  assert.deepEqual(continued, []);
  stop();
});

test('an error comes back as text with its ticket, and the sign goes away', async () => {
  const { link, window, doing, ask } = fake(id => { if (id === 'file.save') throw new Error('The file is in use.'); throw 'plain text'; });
  const stop = await startPaintAgent(() => window, link);
  assert.deepEqual(await ask({ ticket: 1, command: 'file.save', params: {} }), { ticket: 1, ok: null, error: 'The file is in use.' });
  assert.deepEqual(await ask({ ticket: 2, command: 'canvas.clear', params: {} }), { ticket: 2, ok: null, error: 'plain text' });
  assert.deepEqual(doing, ['file.save', null, 'canvas.clear', null]);
  stop();
});

test('an answer that cannot be sent still gets an answer', async () => {
  const { link, window, calls, ask } = fake(() => ({ big: 1n }));
  let first = true;
  const stop = await startPaintAgent(() => window, { ...link, invoke: async (command, args) => {
    if (command === 'agent_reply' && first) { first = false; calls.push({ command: 'failed', args }); throw new Error('cannot serialize'); }
    return link.invoke(command, args);
  } });
  const answer = await ask({ ticket: 3, command: 'document.info', params: {} });
  assert.equal(answer?.ticket, 3);
  assert.match(String(answer?.error), /could not send its answer: cannot serialize/);
  stop();
});

test('document.continue goes to the window, not to the session; a refusal goes back, so the work stays where it is', async () => {
  const { link, window, doing, continued, ask } = fake(() => assert.fail('not to the session'), async kept => { if (kept.path === 'busy.ifcx') throw new Error('The app has changes of its own in this file.'); });
  const stop = await startPaintAgent(() => window, link);
  assert.deepEqual(await ask({ ticket: 4, command: CONTINUE, params: { path: 'a.ifcx', chosen: true } }), { ticket: 4, ok: null, error: null });
  assert.deepEqual(await ask({ ticket: 5, command: CONTINUE, params: { path: 'busy.ifcx', now: 'x', saved: 'y' } }), { ticket: 5, ok: null, error: 'The app has changes of its own in this file.' });
  assert.deepEqual(continued.map(kept => kept.path), ['a.ifcx', 'busy.ifcx']);
  assert.deepEqual(doing, []);
  stop();
});

test('commands are carried out one after the other, in the order they came', async () => {
  const order: string[] = [];
  const { link, window, ask } = fake(async id => { order.push(`start ${id}`); await new Promise(resolve => setTimeout(resolve, id === 'a.slow' ? 20 : 0)); order.push(`end ${id}`); });
  const stop = await startPaintAgent(() => window, link);
  const both = Promise.all([ask({ ticket: 1, command: 'a.slow', params: {} }), ask({ ticket: 2, command: 'b.fast', params: {} })]);
  await both;
  assert.deepEqual(order, ['start a.slow', 'end a.slow', 'start b.fast', 'end b.fast']);
  stop();
});

test('the drawing in front is told only when it changed, and the last one once the link started', async () => {
  const { link, window, calls } = fake();
  const front = frontOf({ path: 'C:/a.ifcx', chosen: true, unsaved: false });
  tellFront(front);
  const stop = await startPaintAgent(() => window, link);
  tellFront({ ...front });
  tellFront({ ...front, unsaved: true });
  tellFront({ ...front, unsaved: true });
  assert.deepEqual(calls.filter(call => call.command === 'agent_front').map(call => call.args), [{ front }, { front: { ...front, unsaved: true } }]);
  assert.deepEqual(calls.map(call => call.command), ['agent_start', 'agent_front', 'agent_front']);
  stop();
  tellFront({ ...front, path: 'C:/b.ifcx' });
  assert.equal(calls.length, 3);
});

test('the Front of a tab', () => {
  assert.deepEqual(frontOf({ path: 'C:/plan.ifcx', chosen: true, unsaved: true }), { path: 'C:/plan.ifcx', chosen: true, elsewhere: false, unsaved: true, kept: false });
  assert.deepEqual(frontOf({ path: undefined, chosen: false, unsaved: false }), { path: null, chosen: false, elsewhere: false, unsaved: false, kept: false });
  assert.deepEqual(frontOf({ path: '', chosen: false, unsaved: true, elsewhere: true }), { path: null, chosen: false, elsewhere: true, unsaved: true, kept: false });
});

test('document.continue: what happens with the tabs that are open', () => {
  const tab = (id: string, path: string | null, unsaved = false, openedText: string | null = 'file'): OpenTab => ({ id, path, unsaved, openedText });
  const opened = { path: 'C:/a.ifcx', text: 'file', base: 'base' };
  const tabs = [tab('1', 'C:/a.ifcx'), tab('2', null)];
  const touched = { id: '2', untouched: false }, untouched = { id: '2', untouched: true };

  // A file: the tab that has it comes to the front, or it opens (in the new, empty tab when there is one).
  assert.deepEqual(continueStep({ path: 'C:/a.ifcx', chosen: true }, tabs, touched, 20), { kind: 'front', id: '1' });
  assert.deepEqual(continueStep({ path: 'C:/b.ifcx', chosen: true }, tabs, touched, 20), { kind: 'open', path: 'C:/b.ifcx', chosen: true });
  assert.deepEqual(continueStep({ path: 'C:/b.ifcx', chosen: false }, tabs, untouched, 20), { kind: 'open', path: 'C:/b.ifcx', chosen: false, reuse: '2' });
  // Saved work of a session without a window is the file itself.
  assert.deepEqual(continueStep({ path: 'C:/a.ifcx', chosen: false, opened, now: 'same', saved: 'same' }, tabs, touched, 20), { kind: 'front', id: '1' });
  // An empty, new drawing is only of use beside others.
  assert.deepEqual(continueStep({ path: null, chosen: false }, tabs, touched, 20), { kind: 'nothing' });
  assert.deepEqual(continueStep({ path: null, chosen: false, now: 'empty', saved: 'empty' }, tabs, untouched, 20), { kind: 'nothing' });

  // Unsaved work: in a tab of its own, in the tab of that file, or in the new, empty tab.
  assert.deepEqual(continueStep({ path: null, chosen: false, now: 'drawn', saved: '' }, tabs, touched, 20), { kind: 'work', path: null, chosen: false, opened: null, now: 'drawn', saved: '' });
  assert.deepEqual(continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, tabs, touched, 20), { kind: 'work', path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file', replace: '1' });
  assert.deepEqual(continueStep({ path: 'C:/c.ifcx', chosen: false, now: 'drawn', saved: 'file' }, tabs, untouched, 20), { kind: 'work', path: 'C:/c.ifcx', chosen: false, opened: null, now: 'drawn', saved: 'file', reuse: '2' });

  // Refused, so nothing is lost: the tab has changes of its own, or the file was saved here in the meantime.
  assert.throws(() => continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [tab('1', 'C:/a.ifcx', true)], touched, 20), /changes of its own/);
  assert.throws(() => continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [tab('1', 'C:/a.ifcx', false, 'saved again')], touched, 20), /saved in the app in the meantime/);
  // As many tabs as Paint keeps: refused, unless the drawing is open already or the empty tab takes it.
  const full = Array.from({ length: 3 }, (_, i) => tab(String(i), `C:/${i}.ifcx`));
  assert.throws(() => continueStep({ path: 'C:/new.ifcx', chosen: true }, full, { id: '2', untouched: false }, 3), /3 drawings open/);
  assert.throws(() => continueStep({ path: null, chosen: false, now: 'drawn', saved: '' }, full, { id: '2', untouched: false }, 3), /3 drawings open/);
  assert.deepEqual(continueStep({ path: 'C:/1.ifcx', chosen: true }, full, null, 3), { kind: 'front', id: '1' });
  assert.deepEqual(continueStep({ path: 'C:/new.ifcx', chosen: true }, full, { id: '2', untouched: true }, 3), { kind: 'open', path: 'C:/new.ifcx', chosen: true, reuse: '2' });
  // One part of a file: Paint has no parts, so it never goes on with another one.
  assert.throws(() => continueStep({ path: 'C:/a.ifcx', chosen: true, part: 'plan 2' }, tabs, touched, 20), /part/);
});

test('a command that never ends gets an answer after the time limit, and the ones after it go on', async () => {
  const { link, window, doing, ask } = fake(id => id === 'never.ends' ? new Promise(() => {}) : { did: id });
  const stop = await startPaintAgent(() => window, { ...link, answerWithin: 30 });
  const first = await ask({ ticket: 1, command: 'never.ends', params: {} });
  assert.equal(first?.ticket, 1);
  assert.match(String(first?.error), /did not finish never\.ends within 0 s\. It may still be done/);
  assert.deepEqual(await ask({ ticket: 2, command: 'document.info', params: {} }), { ticket: 2, ok: { did: 'document.info' }, error: null });
  assert.deepEqual(doing, ['never.ends', null, 'document.info', null]);
  stop();
});

test('one file is one tab: on Windows without case, the kind of slash and \\\\?\\', () => {
  assert.ok(samePath('C:\\Werk\\Plan.ifcx', 'c:/werk/plan.IFCX'));
  assert.ok(samePath('\\\\?\\C:\\Werk\\plan.ifcx', 'C:\\Werk\\plan.ifcx'));
  assert.ok(!samePath('/home/an/Plan.ifcx', '/home/an/plan.ifcx'));
  assert.ok(samePath('/home/an/plan.ifcx', '/home/an/plan.ifcx'));
  assert.deepEqual(continueStep({ path: 'c:/werk/plan.ifcx', chosen: true }, [{ id: '1', path: 'C:\\Werk\\Plan.ifcx', unsaved: false, openedText: null }], null, 20), { kind: 'front', id: '1' });
});

test('started twice before the first start was done: only the last one listens, so a command runs once', async () => {
  const { link, window, ask } = fake();
  let runs = 0, listeners = 0;
  const counted: Link = { ...link, execute: async (id, params, by) => { runs++; return link.execute(id, params, by); }, listen: async (event, handler) => { listeners++; const end = await link.listen(event, handler); return () => { listeners--; end(); }; } };
  let open!: () => void;
  const slow = new Promise<void>(resolve => { open = resolve; });
  const first = startPaintAgent(() => ({ ...window, loaded: () => slow }), counted);
  const second = startPaintAgent(() => ({ ...window, loaded: () => slow }), counted);
  open();
  const [stopFirst, stopSecond] = await Promise.all([first, second]);
  assert.equal(listeners, 1);
  stopFirst();
  assert.equal(listeners, 1);
  assert.deepEqual(await ask({ ticket: 9, command: 'document.info', params: {} }), { ticket: 9, ok: { did: 'document.info' }, error: null });
  assert.equal(runs, 1);
  stopSecond();
  assert.equal(listeners, 0);
});
