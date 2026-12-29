import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

const least = 1, most = 200, within = (value: number) => Math.max(least, Math.min(most, value));

/** A size in pixels: type it, or use the arrows next to it. They are always there, and go on while they are held. */
export default function SizeField({ label, smaller, larger, value, disabled, onChange }: { label: string; smaller: string; larger: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  // What is being typed; it may be empty for a moment, on the way from 8 to 25.
  const [typed, setTyped] = useState<string | null>(null);
  const now = useRef(value), timer = useRef(0);
  now.current = value;
  const step = (by: number) => { now.current = within(now.current + by); setTyped(null); onChange(now.current); };
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  const hold = (by: number) => {
    let count = 0;
    const again = () => { step(++count > 20 ? by * 5 : by); timer.current = window.setTimeout(again, count === 1 ? 400 : 60); };
    stop(); again();
  };
  const arrow = (by: number, name: string, Icon: typeof ChevronUp, end: number) => <button type="button" aria-label={name} title={name} disabled={disabled || value === end}
    onPointerDown={event => { if (event.button === 0) hold(by); }} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
    onClick={event => { if (event.detail === 0) step(by); /* from the keyboard; the mouse was handled above */ }}><Icon size={16}/></button>;
  return <div className="size-field"><label htmlFor="size">{label}</label>
    {arrow(-1, smaller, ChevronDown, least)}
    <input id="size" aria-label={label} type="number" min={least} max={most} disabled={disabled} value={typed ?? value} onBlur={() => setTyped(null)}
      onChange={event => { setTyped(event.target.value); const number = Math.round(Number(event.target.value)); if (event.target.value && number >= least) onChange(within(number)); }}/>
    {arrow(1, larger, ChevronUp, most)}<span>px</span></div>;
}
