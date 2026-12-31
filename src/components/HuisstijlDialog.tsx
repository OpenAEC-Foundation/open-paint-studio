import { useEffect, useState } from 'react';
import Dialog from './Dialog';
import HuisstijlCloud from './HuisstijlCloud';
import { chooseHouseStyleFolder, clearHouseStyle, huisstijlErrorLabel, type HouseStyle } from '../huisstijl';
import { isDesktop } from '../storage';
import { isPlatformBuild } from '../supercloud/platform';
import type { Label } from '../labels';

/** The house style of the company (issue #23): what is chosen, and in the desktop app a trade name of the SuperCloud or a folder to choose, or the way back to OpenAEC. */
export default function HuisstijlDialog({ open, close, style, onChange, language, t }: { open: boolean; close: () => void; style: HouseStyle; onChange: (style: HouseStyle) => void; language: string; t: (key: Label) => string }) {
  const [error, setError] = useState<Label | null>(null), [working, setWorking] = useState(false);
  // Only the desktop app knows the house style of this computer; the browser and the SuperCloud workplace stay OpenAEC.
  const canChoose = !isPlatformBuild && isDesktop();
  useEffect(() => { if (open) setError(null); }, [open]);
  async function run(action: () => Promise<HouseStyle | null>) {
    setWorking(true); setError(null);
    try { const next = await action(); if (next) onChange(next); }
    catch (e) { setError(huisstijlErrorLabel(e)); }
    finally { setWorking(false); }
  }
  // As OpenAEC-Blueprint words it: a folder, or a trade name of an environment of the SuperCloud.
  const fill = (label: Label, values: Record<string, string>) => t(label).replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');
  const origin = style.origin === 'map' ? style.dir ? fill('huisstijlFromFolder', { dir: style.dir }) : t('huisstijlFolder')
    : style.origin === 'cloud' ? fill('huisstijlFromCloud', { tradeName: style.tradeName ?? style.name, host: style.host ?? '' }).replace(' ()', '')
    : t('huisstijlBuiltIn');
  return <Dialog title={t('huisstijl')} open={open} close={close}>
    <dl className="file-details huisstijl-details">
      <dt>{t('name')}</dt><dd>{style.name}</dd>
      <dt>{t('huisstijlOrigin')}</dt><dd>{origin}</dd>
      <dt>{t('huisstijlLogo')}</dt><dd>{style.logo ? <img className="huisstijl-logo" src={style.logo} alt={`${t('huisstijlLogo')} ${style.name}`}/> : t('huisstijlNoLogo')}</dd>
      <dt>{t('colors')}</dt><dd>{style.colors.length ? <div className="huisstijl-swatches" role="list">{style.colors.map(hex => <span key={hex} role="listitem" style={{ background: hex }} title={hex} aria-label={hex}/>)}</div> : t('huisstijlNoColors')}</dd>
    </dl>
    {style.warnings.length > 0 && <><h3>{t('huisstijlWarnings')}</h3><ul className="help-notes">{style.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></>}
    {error && <p className="huisstijl-error" role="alert">{t(error)}</p>}
    {canChoose ? <><HuisstijlCloud open={open} style={style} onChange={onChange} language={language} t={t}/><h3>{t('huisstijlFolderTitle')}</h3><p>{t('huisstijlShared')}</p></> : <p>{t('huisstijlDesktopOnly')}</p>}
    {canChoose && <div className="question-actions">
      <button className="ribbon-small-button" disabled={working || style.origin === 'openaec'} onClick={() => void run(clearHouseStyle)}>{t('huisstijlReset')}</button>
      <button className="primary" disabled={working} onClick={() => void run(chooseHouseStyleFolder)}>{t('huisstijlChoose')}</button>
    </div>}
  </Dialog>;
}
