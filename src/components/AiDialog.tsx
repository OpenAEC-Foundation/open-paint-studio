import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import Dialog from './Dialog';
import { agentInfo, agentSettings, type AgentInfo, type AgentSettings } from '../openaec-kit/agent';
import { inApp } from '../openaec-kit/file';
import { onRecent, recentActions } from '../paintAgent';
import type { Label } from '../labels';
import './AiDialog.css';

const whenClosed: [AgentSettings['whenAppClosed'], Label][] = [['launch', 'aiLaunch'], ['headless', 'aiHeadless'], ['error', 'aiRefuse']];
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** A path that may break after each slash, not inside a name. */
const breakable = (path: string) => path.split(/(?<=[\\/])/).flatMap((part, index) => index ? [<wbr key={index}/>, part] : [part]);

/** "Verbinden met AI" (issue #22): how an assistant connects, and what it may do. Only the desktop app has the link; when the
 * OpenAEC launcher decides, everything shows but nothing can be changed. Every change is saved at once. */
export default function AiDialog({ open, close, t, language }: { open: boolean; close: () => void; t: (key: Label) => string; language: 'nl' | 'en' }) {
  const [info, setInfo] = useState<AgentInfo | null>(null), [error, setError] = useState<{ label?: Label; text: string } | null>(null), [copied, setCopied] = useState('');
  const id = useId(), body = useRef<HTMLDivElement>(null), recent = useSyncExternalStore(onRecent, recentActions);
  /** What is saved, and the choices that came while saving: the last one wins. */
  const saved = useRef<AgentSettings | null>(null), waiting = useRef<Partial<AgentSettings> | null>(null), saving = useRef(false);
  const time = (at: number) => new Date(at).toLocaleTimeString(language === 'nl' ? 'nl-NL' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  useEffect(() => {
    if (!open || !inApp) return;
    let gone = false;
    setError(null); setCopied('');
    agentInfo().then(next => { if (!gone) { saved.current = next.settings; setInfo(next); } }, e => { if (!gone) setError({ label: 'aiLoadFailed', text: said(e) }); });
    return () => { gone = true; };
  }, [open]);

  // Dialog puts the focus on the first field when it opens, but the settings come a moment later.
  useEffect(() => {
    if (info && body.current && !body.current.contains(document.activeElement)) (body.current.querySelector<HTMLElement>('[data-first]:not(:disabled)') ?? body.current.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
  }, [info]);

  // Not disabled while saving: the field that has the focus would lose it.
  const locked = !info || info.launcher;
  // The choice shows at once; a click while saving is saved after it, and when saving fails what is saved shows again.
  async function change(next: Partial<AgentSettings>) {
    if (!info || !saved.current) return;
    setInfo(now => now && { ...now, settings: { ...now.settings, ...next } });
    waiting.current = { ...waiting.current, ...next };
    if (saving.current) return;
    saving.current = true; setError(null);
    try {
      for (let step: Partial<AgentSettings> | null; (step = waiting.current);) {
        waiting.current = null;
        const settings: AgentSettings = { ...saved.current, ...step };
        await agentSettings(settings); saved.current = settings;
      }
    } catch (e) {
      waiting.current = null;
      setInfo(now => now && saved.current && { ...now, settings: saved.current });
      setError({ label: 'aiSaveFailed', text: said(e) });
    } finally { saving.current = false; }
  }
  async function choose(which: 'readFolder' | 'writeFolder') {
    const { open: pick } = await import('@tauri-apps/plugin-dialog');
    const path = await pick({ directory: true, multiple: false, defaultPath: info?.settings[which] || undefined }).catch(() => null);
    if (typeof path === 'string' && path) await change({ [which]: path });
  }
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(what); }
    catch (e) { setError({ text: said(e) }); }
  }
  const copyButton = (text: string, what: string, label: string) =>
    <button className="ribbon-small-button" onClick={() => void copy(text, what)} aria-label={`${copied === what ? t('aiCopied') : t('aiCopy')}: ${label}`}>{copied === what ? t('aiCopied') : t('aiCopy')}</button>;

  if (!inApp) return <Dialog title={t('aiTitle')} open={open} close={close}><p>{t('aiBrowser')}</p></Dialog>;
  const connect = info ? t('aiConnect').replace('{connect}', info.connect) : '';
  const folder = (which: 'readFolder' | 'writeFolder', label: Label) => <>
    <dt id={`${id}-${which}`}>{t(label)}</dt>
    <dd className="ai-folder">
      <span>{info?.settings[which] ? breakable(info.settings[which]) : t('aiDocuments')}</span>
      <button className="ribbon-small-button" disabled={locked} aria-describedby={`${id}-${which}`} onClick={() => void choose(which)}>{t('aiChoose')}</button>
      {info?.settings[which] && <button className="ribbon-small-button" disabled={locked} aria-describedby={`${id}-${which}`} onClick={() => void change({ [which]: '' })}>{t('aiDocumentsBack')}</button>}
    </dd>
  </>;
  return <Dialog title={t('aiTitle')} open={open} close={close}>
    <div ref={body}>{info && <>
      <p className="ai-connect">{connect}</p>
      <div className="question-actions ai-copy">{copyButton(connect, 'connect', t('aiTitle'))}</div>
      <details className="ai-json">
        <summary>{t('aiJson')}</summary>
        <pre tabIndex={0} aria-label={t('aiJson')}>{info.json}</pre>
        <div className="question-actions ai-copy">{copyButton(info.json, 'json', t('aiJson'))}</div>
      </details>
      <fieldset className="ai-settings" disabled={locked} aria-describedby={info.launcher ? `${id}-launcher` : undefined}>
        {info.launcher && <p id={`${id}-launcher`} className="ai-launcher">{t('aiLauncher')}</p>}
        <label className="ai-allow"><input type="checkbox" data-first checked={info.settings.allow} onChange={e => void change({ allow: e.target.checked })}/> {t('aiAllow')}</label>
        <dl className="file-details ai-details">
          <dt id={`${id}-closed`}>{t('aiWhenClosed')}</dt>
          <dd><select aria-labelledby={`${id}-closed`} value={info.settings.whenAppClosed} onChange={e => void change({ whenAppClosed: e.target.value as AgentSettings['whenAppClosed'] })}>
            {whenClosed.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
          </select></dd>
          {folder('readFolder', 'aiReadFolder')}
          {folder('writeFolder', 'aiWriteFolder')}
        </dl>
      </fieldset>
      <section className="ai-recent" aria-labelledby={`${id}-recent`}>
        <h3 id={`${id}-recent`}>{t('aiRecent')}</h3>
        {recent.length ? <ol>{recent.map((action, index) => <li key={`${action.at}-${index}`} className={action.error ? 'ai-refused' : undefined}>
          <time dateTime={new Date(action.at).toISOString()}>{time(action.at)}</time> <code>{action.command}</code>{action.file && <> <span className="ai-file">{action.file}</span></>}{action.error && <> · {t('aiFailed')}</>}
        </li>)}</ol> : <p>{t('aiNoRecent')}</p>}
      </section>
    </>}</div>
    {error && <p className="ai-error" role="alert">{error.label ? `${t(error.label)} ${error.text}` : error.text}</p>}
  </Dialog>;
}
