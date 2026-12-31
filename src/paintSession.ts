// Paint behind the session of the OpenAEC kit (src/openaec-kit/session.ts, issue #22), as a bridge. Every button, menu and
// key gives a command to the session; it checks the parameters and does the commands of the module one at a time. Paint
// keeps its tabs, its undo, its drafts (storage.ts) and its saving: those commands go back to Paint with onCommand (App.tsx).
import { commands, moduleCommands, type Params } from './module/commands';
import { startSession, type About, type Command, type Module } from './openaec-kit/session';
import type { PaintDocument } from '../shared/document';
import type { Label } from './labels';

/** What the window gives the session. Read through a function: React makes new functions with every render. */
export interface Bridge {
  /** The drawing in front. */
  doc(): PaintDocument;
  name(): string;
  /** A command of the module on the drawing in front, as one step in the undo of Paint. */
  run(id: string, params: Params): Promise<unknown>;
  mayDrop(): Promise<boolean>;
  /** Before a command of an assistant (`id`): waits until Paint is ready for it, then puts in the text being typed and the
   * fills that are coming. Throws, in English, when the person is busy with something that cannot wait. */
  before(id: string): Promise<unknown>;
  say(message: string, wrong: boolean, about?: About): void;
}

const byId = new Map(commands.map(command => [command.id, command]));
/** A command of the module that changes the drawing: Paint shows that it is busy from the click on, as it always did. */
export const changesDrawing = (id: string) => moduleCommands.has(id) && byId.get(id)?.changes === true;
/** These went into the drawing at once, without waiting for the text being typed or a fill, and without showing that Paint
 * is busy. They still do. */
export const atOnce: ReadonlySet<string> = new Set(['canvas.background', 'canvas.clear']);

/** A command of the module found the drawing changed by the time it was done, so nothing was done. The person hears it from
 * Paint itself (changedMeanwhile), and for them it counts as done, as it always did; an assistant gets this message. */
export class ChangedMeanwhile extends Error {
  constructor() { super('The drawing changed while this was being done, so nothing was done. Look again and try again.'); }
}

/** What the session says in English, in the words of the app. */
export const aboutLabels: Record<About, Label> = { merged: 'savedMerged', clash: 'saveClash', tab: 'otherTabInFront', unsaved: 'unsavedFirst' };

// The session keeps a document as the text of an .ifcx, for its undo and to see whether it changed. The text of a drawing
// holds a PNG of all of it: a render and megabytes for every step. Paint has its own undo and saves itself, so the session
// gets a short name for each drawing instead, and never reads one back.
const names = new WeakMap<PaintDocument, string>();
let count = 0;
const nameOf = (doc: PaintDocument) => {
  let name = names.get(doc);
  if (!name) names.set(doc, name = `paint-drawing:${++count}`);
  return name;
};

// The session keeps an undo of its own too: one `paint-drawing:N` name for every change by a command of the module. It is
// never used. edit.undo and edit.redo go to the undo of Paint (onCommand in App.tsx): never give them to the session.

/** The window of the last mount. After a Fast Refresh React mounts again, with another ref: the session reads it here. */
let current: () => Bridge;
const bridge = () => current();
const module: Module = {
  // Paint has its tabs already, from the drafts.
  create: () => {},
  // To put a drawing back after a command that failed: the commands of the module change nothing then.
  open: (text, kind) => { if (!text.startsWith('paint-drawing:')) throw new Error(`.${kind} is opened by Paint itself (file.open).`); },
  write: () => nameOf(bridge().doc()),
  run: (id, params) => bridge().run(id, params),
};

let started: Promise<void> | undefined;
/** The session starts once (React mounts twice in development); every mount gives its own window. */
export function startPaintSession(window: () => Bridge): Promise<void> {
  current = window;
  return started ??= startSession({
    commands: commands as unknown as Command[],
    module,
    kinds: ['ifcx'],
    name: () => bridge().name(),
    tabs: false,
    mayDrop: () => bridge().mayDrop(),
    before: id => bridge().before(id),
    say: (message, wrong, about) => bridge().say(message, wrong, about),
  });
}
