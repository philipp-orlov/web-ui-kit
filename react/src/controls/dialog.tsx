// Copyright (c) 2026 Philipp Orlov

import { ReactNode, useEffect, useRef } from 'react';

import { IconButton } from './basics';

/** A modal dialog over the page (the browser's own `<dialog>`: focus stays in it, Escape closes it). */
export function Dialog({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="wk-dialog"
      onCancel={e => {
        e.preventDefault();
        onClose();
      }}
      onClick={e => e.target === ref.current && onClose()}
    >
      <div className="box">
        <header>
          <h2>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  );
}
