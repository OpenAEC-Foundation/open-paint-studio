import { useEffect, useRef, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
/**
 * After a dialog closes nothing hidden may keep the focus: the browser gives it back only to what had it before, and
 * opened with a key that was the page itself, so a button of the closed dialog kept it and the next key went to it.
 * Back where it was when that can still have it, or else to the page.
 */
function giveFocusBack(dialog: HTMLDialogElement | null, was: Element | null) {
  const now = document.activeElement;
  if (!dialog || !(now instanceof HTMLElement) || !dialog.contains(now)) return;
  const able = was instanceof HTMLElement && was !== document.body && was.isConnected && !was.closest('dialog:not([open]), [inert]') && !was.matches(':disabled') && was.getClientRects().length > 0;
  if (able) was.focus(); else now.blur();
}

export default function Dialog({ title, open, close, children, describedBy }: { title: string; open: boolean; close: () => void; children: ReactNode; /** For a question: the id of its text, read out when it opens. */ describedBy?: string }) {
  const ref = useRef<HTMLDialogElement>(null), before = useRef<Element | null>(null);
  useEffect(() => {
    if (open && !ref.current?.open) {
      before.current = document.activeElement;
      ref.current?.showModal();
      // Not on the cross, where Enter would close the window.
      ref.current?.querySelector<HTMLElement>('.dialog-body :is([data-first], input, .primary):not(:disabled)')?.focus();
    }
    if (!open) { ref.current?.close(); giveFocusBack(ref.current, before.current); } }, [open]);
  return <dialog ref={ref} onCancel={close} aria-label={title} role={describedBy ? 'alertdialog' : undefined} aria-describedby={describedBy}><header><h2>{title}</h2><button onClick={close} aria-label="Close">×</button></header><div className="dialog-body">{children}</div></dialog>;
}

/**
 * A form that never submits: in the SuperCloud workplace the frame's sandbox has no allow-forms, so the browser blocks
 * every form submission and a submit button would do nothing. The button and Enter in a field run the action after
 * the form's own validation. Spread `form` on the <form> and `submit` on its button.
 */
export function formActions(action: () => void) {
  const run = (form: HTMLFormElement | null) => { if (form?.reportValidity()) action(); };
  return {
    form: {
      onSubmit: (event: FormEvent) => event.preventDefault(),
      onKeyDown: (event: KeyboardEvent<HTMLFormElement>) => {
        if (event.key !== 'Enter' || !(event.target as HTMLElement).matches('input')) return;
        event.preventDefault(); run(event.currentTarget);
      },
    },
    submit: { type: 'button' as const, onClick: (event: MouseEvent<HTMLButtonElement>) => run(event.currentTarget.form) },
  };
}
