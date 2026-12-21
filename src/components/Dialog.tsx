import { useEffect, useRef, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
export default function Dialog({ title, open, close, children }: { title: string; open: boolean; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); if (!open) ref.current?.close(); }, [open]);
  return <dialog ref={ref} onCancel={close} aria-label={title}><header><h2>{title}</h2><button onClick={close} aria-label="Close">×</button></header><div className="dialog-body">{children}</div></dialog>;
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
