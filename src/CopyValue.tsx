import { useState } from 'react';
export function CopyValue({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState('');
  return (
    <span className="copy-value">
      <code>{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={() => {
          if (!navigator.clipboard) {
            setMessage('Copy unavailable; select the full value above.');
            return;
          }
          void navigator.clipboard.writeText(value).then(
            () => setMessage('Copied'),
            () => setMessage('Copy unavailable; select the full value above.'),
          );
        }}
      >
        Copy
      </button>
      {message && <small role="status">{message}</small>}
    </span>
  );
}
