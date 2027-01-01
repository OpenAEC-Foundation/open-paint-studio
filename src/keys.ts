// Every key of the app is a command (issue #22). The app still decides when a key counts (App.tsx): not in a window, and
// while typing only Ctrl+S and Ctrl+O. Delete only takes the selection away with the select tool, outside the document tabs.
import type { Params } from './module/commands';

/** `ctrl` and `shift`: true when the key has to be held with it, false when it may not be, left out when either is fine. */
export type Key = { key: string; ctrl?: boolean; shift?: boolean; command: string; params?: Params };

/** The tools and their letters, as on the buttons. */
export const toolKeys: [string, string][] = [['B', 'brush'], ['E', 'eraser'], ['F', 'fill'], ['I', 'picker'], ['L', 'line'], ['R', 'rectangle'], ['O', 'ellipse'], ['T', 'text'], ['C', 'crop'], ['V', 'select']];

export const keys: Key[] = [
  { key: 's', ctrl: true, shift: false, command: 'file.save' },
  { key: 's', ctrl: true, shift: true, command: 'file.saveAs' },
  { key: 'o', ctrl: true, command: 'file.open' },
  { key: 'z', ctrl: true, shift: false, command: 'edit.undo' },
  { key: 'z', ctrl: true, shift: true, command: 'edit.redo' },
  { key: 'y', ctrl: true, command: 'edit.redo' },
  { key: 'a', ctrl: true, command: 'selection.all' },
  { key: 'Delete', command: 'selection.delete' },
  { key: 'F11', command: 'view.focus' },
  { key: '[', ctrl: false, command: 'tool.smaller' },
  { key: ']', ctrl: false, command: 'tool.larger' },
  ...toolKeys.map(([key, tool]): Key => ({ key, ctrl: false, command: 'tool.select', params: { tool } })),
];

/** Ctrl and Cmd on a Mac are the same here. */
type Pressed = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

/** The key for what was pressed, if it is one. A letter counts with Shift or Caps Lock too. */
export function match(event: Pressed): Key | undefined {
  const pressed = event.key.toLowerCase(), ctrl = event.ctrlKey || event.metaKey;
  return keys.find(entry => entry.key.toLowerCase() === pressed && (entry.ctrl === undefined || entry.ctrl === ctrl) && (entry.shift === undefined || entry.shift === event.shiftKey));
}
