import { Minus, Square, X, Undo2, Redo2, Save, Settings } from 'lucide-react';
import { isDesktop } from '../storage';
import { releaseVersion } from '../version';
import { publicAsset } from '../supercloud/platform';
// What the buttons do is the App's: it gets them as onX, as check_buttons.py expects (openaec/GIDS.md).
export default function TitleBar({ name, save: onSave, undo: onUndo, redo: onRedo, settings: onSettings, canUndo, canRedo, words }: { name: string; save: () => void; undo: () => void; redo: () => void; settings: () => void; canUndo: boolean; canRedo: boolean; words: { save: string; undo: string; redo: string; settings: string } }) {
  async function windowAction(action: 'minimize' | 'toggleMaximize' | 'close') {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow()[action]();
  }
  return <header className="titlebar">
    <div className="brand"><img src={publicAsset('app-icon.svg')} alt="Open Paint Studio"/><span>Open<span className="brand-aec">AEC</span> <b>Paint Studio</b></span></div>
    <span className="titlebar-separator"/>
    <button onClick={onSave} title={`${words.save} (Ctrl+S)`} aria-label="Save"><Save size={16}/></button>
    <button onClick={onUndo} title={`${words.undo} (Ctrl+Z)`} aria-label="Undo" disabled={!canUndo}><Undo2 size={16}/></button>
    <button onClick={onRedo} title={`${words.redo} (Ctrl+Y)`} aria-label="Redo" disabled={!canRedo}><Redo2 size={16}/></button>
    <div className="titlebar-drag" data-tauri-drag-region>{name}</div>
    <span className="version">{releaseVersion}</span><button onClick={onSettings} title={words.settings} aria-label="Settings"><Settings size={16}/></button>
    {isDesktop() && <div className="window-controls"><button aria-label="Minimize" onClick={() => void windowAction('minimize')}><Minus size={14}/></button><button aria-label="Maximize" onClick={() => void windowAction('toggleMaximize')}><Square size={12}/></button><button aria-label="Close window" onClick={() => void windowAction('close')}><X size={16}/></button></div>}
  </header>;
}
