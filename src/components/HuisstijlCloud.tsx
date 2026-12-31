import { useEffect, useRef, useState } from 'react';
import { accountErrorLabel, cancelSignIn, firstEnvironment, loadAccount, signIn, signOut, SIGNED_OUT, type Account } from '../account';
import { fetchHouseStyle, firstTradeName, huisstijlErrorLabel, loadTradeNames, type HouseStyle, type TradeName } from '../huisstijl';
import type { Label } from '../labels';

type Phase = 'idle' | 'signingIn' | 'signingOut' | 'fetching';

/** The house style from the SuperCloud: sign in with the OpenAEC account, choose an environment and a trade name, and fetch it. */
export default function HuisstijlCloud({ open, style, onChange, language, t }: { open: boolean; style: HouseStyle; onChange: (style: HouseStyle) => void; language: string; t: (key: Label) => string }) {
  const [account, setAccount] = useState<Account>(SIGNED_OUT), [phase, setPhase] = useState<Phase>('idle'), [error, setError] = useState<Label | null>(null);
  const [host, setHost] = useState(''), [tradeName, setTradeName] = useState('');
  // The trade names of the environment: null while they load or when that failed; another attempt loads them again.
  const [names, setNames] = useState<TradeName[] | null>(null), [namesFailed, setNamesFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const chosen = useRef(style), turn = useRef(0);
  chosen.current = style;

  // Looked up when the window opens, not when Paint starts: macOS may ask whether Paint may read the credential store.
  // Another OpenAEC tool may have signed in or out meanwhile.
  useEffect(() => {
    if (!open) return;
    let here = true;
    setError(null);
    void loadAccount().then(next => { if (here) setAccount(next); });
    return () => { here = false; };
  }, [open]);
  // Closing the window while the browser is open stops the waiting.
  useEffect(() => { if (!open && phase === 'signingIn') void cancelSignIn(); }, [open, phase]);
  useEffect(() => { if (open) setHost(now => account.environments.some(e => e.host === now) ? now : firstEnvironment(account.environments, chosen.current.host)); }, [open, account]);
  useEffect(() => {
    const mine = ++turn.current;
    setNames(null); setNamesFailed(false); setTradeName('');
    if (!open || !host) return;
    setError(null);
    loadTradeNames(host).then(found => {
      if (mine !== turn.current) return;
      setNames(found); setTradeName(firstTradeName(found, chosen.current.tradeName));
      // Asking may have renewed the sign-in, and the new one may be in memory only.
      void loadAccount().then(next => { if (mine === turn.current) setAccount(next); });
    }, e => { if (mine === turn.current) { setNamesFailed(true); failed(e); } });
  }, [open, host, attempt]);

  /** Fetching failed. Signed out elsewhere, or the sign-in ran out: show the way to sign in again. */
  function failed(e: unknown) {
    setError(huisstijlErrorLabel(e));
    if (e === 'signed_out') setAccount(SIGNED_OUT);
  }
  async function run(now: Phase, action: () => Promise<void>, wrong: (e: unknown) => void) {
    setPhase(now); setError(null);
    try { await action(); } catch (e) { wrong(e); } finally { setPhase('idle'); }
  }
  const accountFailed = (e: unknown) => setError(accountErrorLabel(e));
  const enter = () => run('signingIn', async () => setAccount(await signIn(language)), accountFailed);
  const leave = () => run('signingOut', async () => setAccount(await signOut()), accountFailed);
  // Fetching may have renewed the sign-in too, also when it failed after that: look again where it is kept.
  const fetchStyle = () => run('fetching', async () => {
    try { onChange(await fetchHouseStyle(host, tradeName)); } finally { setAccount(await loadAccount()); }
  }, failed);

  /** The button below the choice: fetch, or load the trade names again when that failed. Never a fetch without a trade name. */
  function proceed() {
    if (namesFailed) setAttempt(n => n + 1);
    else if (tradeName) void fetchStyle();
  }

  const busy = phase !== 'idle';
  return <section className="huisstijl-cloud" aria-label={t('huisstijlCloud')}>
    <h3>{t('huisstijlCloud')}</h3>
    {phase === 'signingIn' ? <div className="huisstijl-row"><p role="status">{t('signInWaiting')}</p><button className="ribbon-small-button" onClick={() => void cancelSignIn()}>{t('cancel')}</button></div>
      : !account.signedIn ? <div className="huisstijl-row"><p>{t('huisstijlSignInText')}</p><button className="ribbon-small-button" disabled={busy} onClick={() => void enter()}>{t('signIn')}</button></div>
      : <>
        <div className="huisstijl-row"><p>{t('signedInAs').replace('{name}', () => account.name || account.email || 'OpenAEC')}</p><button className="ribbon-small-button" disabled={busy} title={t('signedInHint')} onClick={() => void leave()}>{t('signOut')}</button></div>
        {account.untilClosed && <p role="note">{t('signedInUntilClosed')}</p>}
        {account.environments.length === 0 ? <p>{t('huisstijlNoEnvironments')}</p> : <>
          <div className="form-row">
            <label>{t('huisstijlEnvironment')}<select value={host} disabled={busy} onChange={event => setHost(event.target.value)}>{account.environments.map(e => <option key={e.host} value={e.host}>{e.host}</option>)}</select></label>
            <label>{t('huisstijlTradeName')}<select value={tradeName} disabled={busy || !names?.length} onChange={event => setTradeName(event.target.value)}>{names?.map(n => <option key={n.naam} value={n.naam}>{n.naam}</option>)}</select></label>
          </div>
          {names?.length === 0 && <p>{t('huisstijlNoTradeNames')}</p>}
          <div className="question-actions"><button className="primary" disabled={busy || !(namesFailed || tradeName)} onClick={proceed}>{t(phase === 'fetching' ? 'huisstijlFetching' : namesFailed ? 'huisstijlRetry' : 'huisstijlFetch')}</button></div>
        </>}
      </>}
    {error && <p className="huisstijl-error" role="alert">{t(error)}</p>}
  </section>;
}
