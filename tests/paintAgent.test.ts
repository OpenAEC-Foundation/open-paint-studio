// Paint's own link for AI assistants (src/paintAgent.ts, issue #22 part 4), with a fake backend instead of Tauri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chosenBefore, CONTINUE, continueStep, frontOf, onRecent, pathRisk, recentActions, rememberChosen, samePath, startPaintAgent, tellFront, type AgentWindow, type Continue, type Link, type OpenTab } from '../src/paintAgent.js';
import type { Params } from '../src/openaec-kit/session.js';

interface Asked { ticket: number; command: string; params: Params | null }

/** A backend that records every call, and a window that records what it is asked. */
function fake(run: (id: string, params: Params) => unknown = id => ({ did: id }), goOn: (kept: Continue, risk: (path: string) => string | null) => Promise<void> = async () => {}) {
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
  const window: AgentWindow = { loaded: async () => {}, goOn: async (kept, risk) => { continued.push(kept); await goOn(kept, risk); }, doing: command => { doing.push(command); }, openPaths: () => [] };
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

  // Apart, in a new tab without a file, so nothing is lost: the tab has changes of its own, or the file was saved here meanwhile.
  const apart = { kind: 'work', path: null, chosen: false, opened: null, now: 'drawn', saved: '', apart: 'tab' };
  assert.deepEqual(continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [tab('1', 'C:/a.ifcx', true)], touched, 20), apart);
  assert.deepEqual(continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [tab('1', 'C:/a.ifcx', false, 'saved again'), tab('2', null)], untouched, 20), { ...apart, reuse: '2' });
  // And refused when there is no room for it: the session without a window keeps it.
  assert.throws(() => continueStep({ path: 'C:/a.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [tab('1', 'C:/a.ifcx', true)], touched, 1), /changes of its own in this file\. Paint has 1 drawings open, so nothing was taken over/);
  // As many tabs as Paint keeps: refused, unless the drawing is open already or the empty tab takes it.
  const full = Array.from({ length: 3 }, (_, i) => tab(String(i), `C:/${i}.ifcx`));
  assert.throws(() => continueStep({ path: 'C:/new.ifcx', chosen: true }, full, { id: '2', untouched: false }, 3), /3 drawings open/);
  assert.throws(() => continueStep({ path: null, chosen: false, now: 'drawn', saved: '' }, full, { id: '2', untouched: false }, 3), /3 drawings open/);
  assert.deepEqual(continueStep({ path: 'C:/1.ifcx', chosen: true }, full, null, 3), { kind: 'front', id: '1' });
  assert.deepEqual(continueStep({ path: 'C:/new.ifcx', chosen: true }, full, { id: '2', untouched: true }, 3), { kind: 'open', path: 'C:/new.ifcx', chosen: true, reuse: '2' });
  // One part of a file: Paint has no parts, so it never goes on with another one.
  assert.throws(() => continueStep({ path: 'C:/a.ifcx', chosen: true, part: 'plan 2' }, tabs, touched, 20), /part/);
});

test('a command that takes too long gets an answer after the time limit; nothing runs beside it until it ended', async () => {
  let release!: () => void;
  const late = new Promise<void>(resolve => { release = resolve; });
  const { link, window, doing, ask } = fake(id => id === 'slow.one' ? late.then(() => ({ did: id })) : { did: id });
  const stop = await startPaintAgent(() => window, { ...link, answerWithin: 30 });
  const first = await ask({ ticket: 1, command: 'slow.one', params: {} });
  assert.equal(first?.ticket, 1);
  assert.match(String(first?.error), /did not finish slow\.one within 0 s\. It may still be done/);
  assert.match(String((await ask({ ticket: 2, command: 'document.info', params: {} }))?.error), /still busy with slow\.one/);
  assert.deepEqual(doing, ['slow.one']); // the sign stays while it runs
  release(); await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(doing, ['slow.one', null]);
  assert.deepEqual(await ask({ ticket: 3, command: 'document.info', params: {} }), { ticket: 3, ok: { did: 'document.info' }, error: null });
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

test('a network or device path of an assistant is refused by its text alone', () => {
  const refused = [
    '\\\\server\\share\\plan.ifcx', '//server/share/plan.ifcx', '\\/server/share/plan.ifcx', '/\\server\\share\\plan.ifcx',
    '\\\\?\\UNC\\server\\share\\plan.ifcx', '\\\\.\\pipe\\x', '\\\\.\\C:\\plan.ifcx', '\\??\\C:\\plan.ifcx', '//?/C:/plan.ifcx', '\\\\?\\GLOBALROOT\\x',
    'C:\\Werk\\..\\..\\plan.ifcx', 'C:\\Werk\\.. \\plan.ifcx', 'C:\\Werk\\...\\plan.ifcx', 'C:/Werk/.. ./plan.ifcx',
    // Windows makes these whole, out of the drive into the devices: only literal \\?\\ with a drive is a long local path.
    '//?/C:/../UNC/srv/share/x.png', '/\\?\\C:\\..\\UNC\\srv\\share\\x.png', '\\/?/c:/x/../../UNC/srv/share/x.png', '\\\\?\\C:\\..\\UNC\\srv\\share\\x.png', '\\\\?\\C:/x.png', '\\\\?\\C:\\x\\.. \\..\\UNC\\s\\x.png', '../plan.ifcx', 'map/../../plan.ifcx', 'C:plan.ifcx', 'C:\\Werk\\plan.ifcx:stream', 'plan\u0000.ifcx',
  ];
  for (const path of refused) assert.match(String(pathRisk(path)), /Nothing was done/, path);
  for (const path of ['C:\\Werk\\plan.ifcx', 'C:/Werk/plan.ifcx', '\\\\?\\C:\\Werk\\plan.ifcx', '/home/an/plan.ifcx', 'plan.ifcx', 'map\\plan.ifcx', '\\Werk\\plan.ifcx']) assert.equal(pathRisk(path), null, path);
});

test('in a network folder the person chose, only what lies in it by its text', () => {
  const folders = ['\\\\nas\\Tekeningen', ''];
  assert.equal(pathRisk('\\\\nas\\tekeningen\\plan.ifcx', folders), null);
  assert.equal(pathRisk('\\\\?\\UNC\\nas\\Tekeningen\\sub\\plan.ifcx', folders), null);
  for (const path of ['\\\\nas\\Tekeningen2\\plan.ifcx', '\\\\nas\\other\\plan.ifcx', '\\\\evil\\Tekeningen\\plan.ifcx', '//nas/Tekeningen/plan.ifcx', '\\\\nas\\Tekeningen/plan.ifcx', '\\\\nas\\Tekeningen\\..\\x\\plan.ifcx', '\\\\nas\\Tekeningen']) assert.notEqual(pathRisk(path, folders), null, path);
  assert.notEqual(pathRisk('\\\\nas\\Tekeningen\\plan.ifcx', ['//nas/Tekeningen']), null);
  assert.notEqual(pathRisk('\\\\.\\pipe\\x', ['\\\\.\\pipe']), null);
});

test('before a command: the choice of the person as it is then, and the paths it has', async () => {
  let allow = true;
  // The hand-over is decided with the tabs, as the window does (continueStep).
  const { link, window, ask } = fake(undefined, async (kept, risk) => { continueStep(kept, [], null, 20, risk); });
  const asked: string[] = [];
  const stop = await startPaintAgent(() => window, { ...link, invoke: async (command, args) => {
    asked.push(command);
    if (command === 'agent_info') return { settings: { allow, readFolder: '\\\\nas\\in', writeFolder: '' } } as never;
    return link.invoke(command, args);
  }, execute: async (id, params) => { asked.push(`execute ${id}`); return { did: id, params }; } });
  assert.match(String((await ask({ ticket: 1, command: 'file.open', params: { path: '\\\\attacker\\share\\x.ifcx' } }))?.error), /network or device path/);
  assert.equal((await ask({ ticket: 2, command: 'file.open', params: { path: '\\\\nas\\in\\x.ifcx' } }))?.error, null);
  // Work comes along, also for a path Paint does not read; without work the window would read it, and that is refused.
  assert.equal((await ask({ ticket: 3, command: CONTINUE, params: { path: null, opened: { path: '//attacker/s/x.ifcx', text: '', base: '' }, now: 'x', saved: '' } }))?.error, null);
  assert.match(String((await ask({ ticket: 5, command: CONTINUE, params: { path: '\\\\attacker\\s\\x.ifcx', chosen: false } }))?.error), /network or device path/);
  assert.equal((await ask({ ticket: 6, command: CONTINUE, params: { path: '\\\\nas\\in\\x.ifcx', chosen: false } }))?.error, null);
  allow = false;
  assert.match(String((await ask({ ticket: 4, command: 'canvas.clear', params: {} }))?.error), /does not let AI assistants use Paint now/);
  assert.equal(asked.filter(one => one === 'execute file.open').length, 1);
  assert.ok(!asked.includes('execute canvas.clear'));
  stop();
});

test('what assistants did is kept for the person: the last 20, the newest first, with the file', async () => {
  const { link, window, ask } = fake(id => id === 'file.save' ? { path: 'C:\\Werk\\plan.ifcx' } : id === 'file.close' ? { closed: 'C:\\Werk\\oud.ifcx' } : { did: id });
  let told = 0; const end = onRecent(() => told++);
  const stop = await startPaintAgent(() => window, link);
  await ask({ ticket: 1, command: 'file.save', params: {} });
  await ask({ ticket: 2, command: 'file.close', params: {} });
  await ask({ ticket: 3, command: 'file.export', params: { path: 'C:\\Werk\\plan.png' } });
  const [last, before, first] = recentActions();
  assert.deepEqual([first.command, first.file, before.file, last.file], ['file.save', 'C:\\Werk\\plan.ifcx', 'C:\\Werk\\oud.ifcx', 'C:\\Werk\\plan.png']);
  for (let i = 0; i < 25; i++) await ask({ ticket: 10 + i, command: 'view.fit', params: {} });
  assert.equal(recentActions().length, 20);
  assert.ok(told >= 28);
  end(); stop();
});

test('chosen of a hand-over counts only for a file the person chose in this app', () => {
  assert.ok(!chosenBefore('C:\\Werk\\plan.ifcx'));
  rememberChosen('C:\\Werk\\plan.ifcx');
  assert.ok(chosenBefore('c:/werk/PLAN.ifcx'));
  for (let i = 0; i < 250; i++) rememberChosen(`C:\\Werk\\${i}.ifcx`);
  assert.ok(!chosenBefore('C:\\Werk\\plan.ifcx')); // only the last 200
  assert.ok(chosenBefore('C:\\Werk\\249.ifcx'));
});

test('document.continue with a network path: the own file of the person goes on, work never strands, nothing else is read', () => {
  const risk = (path: string) => pathRisk(path, []), share = '\\\\server\\share\\plan.ifcx', front = { id: 'f', untouched: false };
  const opened = { path: share, text: 'file', base: 'base' };
  // A file the person chose there (continueWith sets chosen only then): it opens, or goes on with its work, with its file.
  assert.deepEqual(continueStep({ path: share, chosen: true }, [], front, 20, risk), { kind: 'open', path: share, chosen: true });
  assert.deepEqual(continueStep({ path: share, chosen: true, opened, now: 'drawn', saved: 'file' }, [], front, 20, risk), { kind: 'work', path: share, chosen: true, opened, now: 'drawn', saved: 'file' });
  // Not chosen: without work Paint would read it, so it is refused; with work it comes apart, without the file.
  assert.throws(() => continueStep({ path: share, chosen: false }, [], front, 20, risk), /network or device path/);
  const apart = { kind: 'work', path: null, chosen: false, opened: null, now: 'drawn', saved: '', apart: 'path' };
  assert.deepEqual(continueStep({ path: share, chosen: false, opened, now: 'drawn', saved: 'file' }, [], front, 20, risk), apart);
  assert.deepEqual(continueStep({ path: share, chosen: false, now: 'same', saved: 'same' }, [], { id: 'f', untouched: true }, 20, risk), { ...apart, now: 'same', reuse: 'f' });
  assert.deepEqual(continueStep({ path: null, opened, now: 'drawn', saved: 'file' }, [], front, 20, risk), apart);
  // Chosen counts for its own path only, not for another file it brings along.
  assert.deepEqual(continueStep({ path: 'C:/plan.ifcx', chosen: true, opened, now: 'drawn', saved: 'file' }, [], front, 20, risk), apart);
  // A tab that has the file already reads nothing: it comes to the front, or gets the work.
  const tab = { id: '1', path: share, unsaved: false, openedText: 'file' };
  assert.deepEqual(continueStep({ path: share, chosen: false }, [tab], front, 20, risk), { kind: 'front', id: '1' });
  assert.deepEqual(continueStep({ path: share, chosen: false, opened, now: 'drawn', saved: 'file' }, [tab], front, 20, risk), { kind: 'work', path: share, chosen: false, opened, now: 'drawn', saved: 'file', replace: '1' });
  // No room for it: refused, and the session without a window keeps the work.
  assert.throws(() => continueStep({ path: share, chosen: false, now: 'drawn', saved: '' }, [{ ...tab, id: '2', path: null }], front, 1, risk), /Paint has 1 drawings open, so nothing was taken over/);
});

test('the sign goes off only after the answer went back: a window that closes waits for the sign', async () => {
  const { link, window, ask } = fake();
  const order: string[] = [];
  const stop = await startPaintAgent(() => ({ ...window, doing: command => { order.push(`doing ${command}`); } }), { ...link, invoke: async (command, args) => { if (command === 'agent_reply') order.push('reply'); return link.invoke(command, args); } });
  await ask({ ticket: 1, command: 'canvas.flip', params: {} });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(order, ['doing canvas.flip', 'reply', 'doing null']);
  stop();
});
