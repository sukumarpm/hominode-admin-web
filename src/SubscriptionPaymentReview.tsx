import { useEffect, useState } from 'react';
import { call, firebase } from './firebase';
import { getBytes, ref } from 'firebase/storage';
import { SubscriptionPaymentHistory } from './SubscriptionPaymentHistory';
import { SubscriptionReceiptActions } from './SubscriptionReceiptActions';

type Submission = {
  submissionId: string; communityId: string; contractStartsAtMs?: number; installment: number; amountMinor: number;
  paidAtMs: number; method: 'upi' | 'bank_transfer'; reference?: string | null;
  proofStoragePath?: string | null; submittedBy: string; status: string;
  reviewReason?: string | null; createdAt?: unknown; receipt?: { receiptNumber: string };
};
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);

export function SubscriptionPaymentReview({ communityId, onReviewed }: { communityId: string; onReviewed?: () => void }) {
  const [items, setItems] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rejection, setRejection] = useState<Submission | null>(null);
  const [reason, setReason] = useState('');

  async function refresh() {
    setLoading(true); setError('');
    try {
      const rows = await call<Submission[]>('listCommercialSubscriptionPaymentSubmissions', { communityId });
      const sorted = rows.sort((a, b) => (b.paidAtMs || 0) - (a.paidAtMs || 0));
      setItems(sorted);
    } catch (e) { setError(e instanceof Error ? e.message : 'Payment submissions could not be loaded.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { setRejection(null); setReason(''); void refresh(); }, [communityId]);

  async function review(item: Submission, decision: 'approve' | 'reject') {
    if (decision === 'reject' && (!reason.trim() || reason.trim().length > 500)) { setError('Enter a rejection reason of 1–500 characters.'); return; }
    setBusy(item.submissionId); setError(''); setMessage('');
    try {
      await call('reviewCommercialSubscriptionPayment', { submissionId: item.submissionId, decision, ...(decision === 'reject' ? { reason: reason.trim() } : {}) });
      setRejection(null); setReason('');
      setMessage(decision === 'approve' ? 'Payment approved and receipt generated.' : 'Payment submission rejected.');
      onReviewed?.();
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Payment review failed.'); }
    finally { setBusy(''); }
  }

  return <section className="commercial-subscription-editor">
    <h4>Subscription payment verification</h4>
    <button type="button" disabled={loading || !!busy} onClick={() => void refresh()}>Refresh submissions</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {loading ? <p>Loading submissions…</p> : <SubscriptionPaymentHistory key={communityId} items={items} defaultStatus="pending" disabled={!!busy || !!rejection} renderDetails={item => <>
        {item.proofStoragePath && <SubscriptionProofPreview key={item.submissionId + ':' + item.proofStoragePath} path={item.proofStoragePath} disabled={!!busy} />}
        {item.status === 'pending' && <div className="button-row">
          <button className="primary" disabled={!!busy || !!rejection} onClick={() => void review(item, 'approve')}>Approve &amp; generate receipt</button>
          <button disabled={!!busy || !!rejection} onClick={() => { setRejection(item); setReason(''); setError(''); setMessage(''); }}>Reject</button>
        </div>}
        {rejection?.submissionId === item.submissionId && item.status === 'pending' && <div className="commercial-subscription-editor" role="group" aria-label="Reject subscription payment">
          <h4>Reject subscription payment</h4>
          <p>Reject {money(item.amountMinor)} for {item.communityId}?</p>
          <label>Rejection reason (required)<textarea rows={3} maxLength={500} value={reason} disabled={!!busy} onChange={e => setReason(e.target.value)} placeholder="Enter the reason for rejecting this payment." required /></label>
          <p>The reason will be visible to the Community Admin. ({reason.length}/500)</p>
          <div className="button-row"><button type="button" disabled={!!busy} onClick={() => { setRejection(null); setReason(''); setError(''); }}>Cancel</button><button type="button" className="primary" disabled={!!busy || !reason.trim()} onClick={() => void review(item, 'reject')}>Confirm rejection</button></div>
        </div>}
        {item.status === 'approved' && <SubscriptionReceiptActions key={item.submissionId} submissionId={item.submissionId} receiptNumber={item.receipt?.receiptNumber} disabled={!!busy} />}
      </>} />
    }
  </section>;
}

const maximumProofBytes = 10 * 1024 * 1024;

// getBlob(ref, limit) slices the returned Blob and drops its MIME type.
// Inspect the bounded bytes instead and construct an explicitly typed image.
function proofImageType(buffer: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buffer);
  const matches = (signature: number[], offset = 0) =>
    offset + signature.length <= bytes.length && signature.every((byte, i) => bytes[offset + i] === byte);
  if (matches([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (matches([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (matches([0x52, 0x49, 0x46, 0x46]) && matches([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

function SubscriptionProofPreview({ path, disabled }: { path: string; disabled: boolean }) {
  const [visible, setVisible] = useState(false);
  return <div>
    <div className="button-row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
      <span>Payment proof:</span>
      <button type="button" disabled={disabled} aria-expanded={visible}
        onClick={() => setVisible(current => !current)}>
        {visible ? 'Close proof preview' : 'View payment proof'}
      </button>
    </div>
    {visible && <UploadedProofImage path={path} />}
  </div>;
}

// Load only while the selected proof is open. The authenticated SDK enforces
// Storage rules without minting or exposing a reusable download-token URL.
function UploadedProofImage({ path }: { path: string }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl = '';
    const release = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = '';
    };
    async function load() {
      try {
        const { storage, auth } = firebase();
        const uid = auth.currentUser?.uid;
        if (!uid) throw Error('No authenticated session.');
        // Request one extra byte so an oversized response cannot be mistaken
        // for a valid image truncated to exactly the allowed limit.
        const bytes = await getBytes(ref(storage, path), maximumProofBytes + 1);
        if (!active) return;
        const type = proofImageType(bytes);
        if (auth.currentUser?.uid !== uid ||
            bytes.byteLength < 1 || bytes.byteLength > maximumProofBytes || !type) {
          throw Error('Invalid or unavailable payment proof.');
        }
        objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
        setUrl(objectUrl);
      } catch {
        release();
        if (active) setError('Payment proof could not be loaded. Close the preview and try again.');
      }
    }
    void load();
    return () => {
      active = false;
      release();
    };
  }, [path]);

  return <section className="commercial-subscription-editor" aria-label="Payment proof preview" style={{ marginTop: 12 }}>
    {error ? <p role="alert">{error}</p> : url ?
      <img src={url} alt="Uploaded payment proof" referrerPolicy="no-referrer"
        style={{ display: 'block', width: '100%', maxHeight: '70vh', objectFit: 'contain', margin: '0 auto' }}
        onError={() => setError('Payment proof could not be displayed. Close the preview and try again.')} /> :
      <p role="status">Loading payment proof…</p>}
  </section>;
}
