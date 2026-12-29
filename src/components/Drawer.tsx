import { useEffect, useRef, useState, type ReactNode } from 'react';

/** A panel that slides in from the left, over the page. A click next to it closes it, and does nothing else. */
export default function Drawer({ label, open, close, children }: { label: string; open: boolean; close: () => void; children: ReactNode }) {
  // Stays for a moment after closing, to slide away.
  const [shown, setShown] = useState(open), panel = useRef<HTMLDivElement>(null), opener = useRef<Element | null>(null);
  useEffect(() => {
    if (open) { opener.current = document.activeElement; setShown(true); return; }
    const timer = setTimeout(() => setShown(false), 200);
    return () => clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    if (open && shown) panel.current?.focus({ preventScroll: true });
    // Back to where it was opened, unless something else has been chosen since.
    else if (!open && (panel.current?.contains(document.activeElement) || document.activeElement === document.body)) (opener.current as HTMLElement | null)?.focus?.({ preventScroll: true });
  }, [open, shown]);
  if (!open && !shown) return null;
  return <div className={`drawer ${open ? '' : 'closing'}`} inert={!open}>
    <div className="drawer-shade" onClick={close}/>
    <div ref={panel} className="backstage" role="region" aria-label={label} tabIndex={-1} onKeyDown={event => {
      if (event.key !== 'Tab') return;
      // Round and round in the panel, not on to the page behind it.
      const buttons = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')], at = buttons.indexOf(document.activeElement as HTMLElement), next = event.shiftKey ? at <= 0 ? buttons.length - 1 : -1 : at === buttons.length - 1 ? 0 : -1;
      if (next >= 0) { event.preventDefault(); buttons[next].focus(); }
    }}>{children}</div>
  </div>;
}
