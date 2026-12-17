import { useEffect, useState } from 'react';
import { call } from './firebase';

export function SubscriptionReceiptActions({ submissionId, receiptNumber, disabled = false }: {
  submissionId: string; receiptNumber?: string; disabled?: boolean;
}) {
  const [preview, setPreview] = useState<{url: string; receiptNumber: string} | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    return () => { if (preview) URL.revokeObjectURL(preview.url); };
  }, [preview]);

  async function open(mode: 'view' | 'download') {
    setBusy(mode); setError('');
    try {
      const result = await call<{receiptNumber: string; contentBase64: string}>('getCommercialSubscriptionReceipt', {submissionId});
      const bytes = Uint8Array.from(atob(result.contentBase64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
      if (mode === 'view') {
        setPreview({url, receiptNumber: result.receiptNumber});
      } else {
        const anchor = document.createElement('a');
        anchor.href = url; anchor.download = result.receiptNumber + '.pdf'; anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Receipt could not be opened.');
    } finally { setBusy(''); }
  }

  return <div>
    <p>Receipt: {receiptNumber || 'Generated'}</p>
    <div className="button-row" style={{flexWrap:'wrap'}}>
      <button type="button" disabled={disabled || !!busy} onClick={() => void open('view')}>{busy === 'view' ? 'Opening…' : 'View receipt'}</button>
      <button type="button" disabled={disabled || !!busy} onClick={() => void open('download')}>{busy === 'download' ? 'Downloading…' : 'Download receipt'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && <section aria-label="Receipt preview" className="commercial-subscription-editor" style={{marginTop:12}}>
      <div className="commercial-subscription-heading">
        <h4>Receipt {preview.receiptNumber}</h4>
        <button type="button" onClick={() => setPreview(null)}>Close preview</button>
      </div>
      <iframe src={preview.url} title={'Receipt ' + preview.receiptNumber} style={{width:'100%',height:'min(70vh, 760px)',border:'1px solid #94a3b8'}} />
      <p><a href={preview.url} target="_blank" rel="noreferrer">Open PDF in a new tab</a> if the embedded preview is not supported by your browser.</p>
    </section>}
  </div>;
}
