import { AlertCircle, ArrowUpRight, Inbox, X } from 'lucide-react';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { type Resource } from './data';
export function Card({
  title,
  link,
  children,
  className = '',
}: {
  title?: string;
  link?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={'card ' + className}>
      {title && (
        <header className="card-heading">
          <h2>{title}</h2>
          {link && (
            <Link to={link}>
              View all <ArrowUpRight size={14} />
            </Link>
          )}
        </header>
      )}
      {children}
    </section>
  );
}
export function State({
  resource,
  children,
  empty = 'Nothing here yet.',
}: {
  resource: Resource;
  children: ReactNode;
  empty?: string;
}) {
  if (resource.loading)
    return (
      <div role="status" aria-label="Loading information" className="skeletons">
        <i />
        <i />
        <i />
      </div>
    );
  if (resource.error)
    return (
      <div role="alert" className="error-state">
        <AlertCircle size={22} />
        <p>{resource.error}</p>
      </div>
    );
  if (!resource.rows.length)
    return (
      <div className="empty-state">
        <Inbox size={30} />
        <p>{empty}</p>
      </div>
    );
  return <>{children}</>;
}
export function Pill({ value }: { value: string }) {
  return (
    <span className={'pill ' + value.replace(/[^a-z]/gi, '').toLowerCase()}>
      {value.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ') || 'Unspecified'}
    </span>
  );
}
export function trapDialogFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const targets = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]',
    ),
  ).filter((element) => element.offsetParent !== null);
  const first = targets[0],
    last = targets.at(-1);
  if (!first) {
    event.preventDefault();
    return;
  }
  if (
    (!event.shiftKey && document.activeElement === last) ||
    (event.shiftKey && document.activeElement === first)
  ) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

export function Modal({
  title,
  children,
  onClose,
  className,
  dismissible = true,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  dismissible?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dismissal = useRef({ dismissible, onClose });
  dismissal.current = { dismissible, onClose };
  const id = useId();
  useEffect(() => {
    ref.current?.showModal();
    const el = ref.current;
    const cancel = (event: Event) => {
      if (!dismissal.current.dismissible) event.preventDefault();
      else dismissal.current.onClose();
    };
    el?.addEventListener('cancel', cancel);
    return () => {
      el?.removeEventListener('cancel', cancel);
      el?.close();
    };
  }, []);
  return (
    <dialog ref={ref} onKeyDown={trapDialogFocus} aria-labelledby={id} className={className}>
      <header className="dialog-heading">
        <h2 id={id}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={onClose}
          disabled={!dismissible}
        >
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Boundary({
  title = 'Access unavailable',
  message,
  children,
}: {
  title?: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <main className="startup">
      <div className="startup-logo-wrap">
        <img src="/images/logo.png" alt="Hominode" />
      </div>
      <h1>{title}</h1>
      <p role="alert">{message}</p>
      {children}
    </main>
  );
}
